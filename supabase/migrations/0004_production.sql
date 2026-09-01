-- Production: charge-then-insert, object storage, rate limits, hide PII from anon.
--
-- Depends on 0003_hold_lifecycle.sql. place_bid and close_auction are dropped and
-- recreated because their argument lists and return shapes both change.

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
alter table sponsors
  add column if not exists stripe_customer_id text;

create unique index if not exists bids_hold_id_uidx
  on bids (hold_id) where hold_id is not null;

create table if not exists pending_payments (
  id                 uuid primary key default gen_random_uuid(),
  payment_intent_id  text        not null unique,
  kind               text        not null check (kind in ('bid','supporter')),
  payload            jsonb       not null,
  status             text        not null default 'pending'
                       check (status in ('pending','consumed','refunded')),
  created_at         timestamptz not null default now()
);

create index if not exists pending_payments_created_idx
  on pending_payments (created_at desc);

create table if not exists rate_limits (
  key          text        primary key,
  count        int         not null default 0,
  window_start timestamptz not null default now()
);

alter table pending_payments enable row level security;
alter table rate_limits      enable row level security;
-- No public policies: both are service-role only.

-- Hide contact emails and charge ids from the anon key, in case Realtime is enabled later.
revoke select on sponsors from anon, authenticated;
grant select (id, name, url, logo_url, print_name, hidden, created_at)
  on sponsors to anon, authenticated;

revoke select on bids from anon, authenticated;
grant select (id, spot_id, sponsor_id, amount_pence, status, created_at)
  on bids to anon, authenticated;

revoke select on supporters from anon, authenticated;
grant select (id, tier_id, name, logo_url, amount_pence, hidden, created_at)
  on supporters to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Logo bucket. Writes go through the service role; the public URL is what the kit draws.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'logos',
  'logos',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "public read logos" on storage.objects;
create policy "public read logos"
  on storage.objects for select
  using (bucket_id = 'logos');

-- ---------------------------------------------------------------------------
-- Rate limit counter. One row per key, reset when the window elapses.
-- ---------------------------------------------------------------------------
create or replace function consume_rate_limit(
  p_key text,
  p_max int,
  p_window_seconds int
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row rate_limits;
begin
  insert into rate_limits (key, count, window_start)
    values (p_key, 0, now())
    on conflict (key) do nothing;

  select * into v_row from rate_limits where key = p_key for update;

  if now() - v_row.window_start >= make_interval(secs => p_window_seconds) then
    update rate_limits set count = 1, window_start = now() where key = p_key;
    return true;
  end if;

  if v_row.count >= p_max then
    return false;
  end if;

  update rate_limits set count = count + 1 where key = p_key;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- place_bid, now taking the charge id so a refund cannot miss the window between
-- insert and attachHold.
-- ---------------------------------------------------------------------------
drop function if exists place_bid(text, bigint, text, text, text, text, bigint, boolean);

create or replace function place_bid(
  p_spot_id             text,
  p_amount_pence        bigint,
  p_sponsor_name        text,
  p_sponsor_url         text,
  p_logo_url            text,
  p_email               text,
  p_deposit_pence       bigint,
  p_print_name          boolean default true,
  p_hold_id             text default null,
  p_stripe_customer_id  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spot        spots;
  v_settings    settings;
  v_closes_at   timestamptz;
  v_high        bigint;
  v_min_next    bigint;
  v_sponsor_id  uuid;
  v_bid         bids;
  v_extended_to timestamptz := null;
  v_window      interval;
  v_displaced   jsonb := null;
  v_prev        record;
begin
  -- Same charge fulfilled twice (browser POST + webhook). Return the existing row.
  if p_hold_id is not null then
    select * into v_bid from bids where hold_id = p_hold_id;
    if found then
      return jsonb_build_object(
        'ok', true,
        'bid', jsonb_build_object(
          'id', v_bid.id, 'spotId', v_bid.spot_id, 'sponsorId', v_bid.sponsor_id,
          'amount', v_bid.amount_pence, 'depositAmount', v_bid.deposit_pence,
          'holdId', v_bid.hold_id, 'status', v_bid.status, 'createdAt', v_bid.created_at),
        'displaced', null
      );
    end if;
  end if;

  select * into v_settings from settings where id = 1;
  select * into v_spot from spots where zone_id = p_spot_id for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found',
      'message', 'That spot does not exist.');
  end if;

  if not v_spot.sellable then
    return jsonb_build_object('ok', false, 'code', 'not_sellable',
      'message', 'That spot is not for sale.');
  end if;

  if v_settings.auction_closed then
    return jsonb_build_object('ok', false, 'code', 'closed',
      'message', 'The auction has closed.');
  end if;

  v_closes_at := coalesce(v_spot.closes_at, v_settings.closes_at);

  if now() >= v_closes_at then
    return jsonb_build_object('ok', false, 'code', 'closed',
      'message', 'Bidding on this spot has closed.');
  end if;

  if p_amount_pence is null or p_amount_pence <= 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid',
      'message', 'Enter a bid amount.');
  end if;

  select max(amount_pence) into v_high from bids
    where spot_id = p_spot_id and status in ('leading','won');

  v_min_next := case when v_high is null
                     then v_spot.floor_pence
                     else v_high + 200 end;

  if p_amount_pence < v_min_next then
    return jsonb_build_object('ok', false, 'code', 'too_low',
      'message', 'Someone has already bid at or above that.',
      'minNextBid', v_min_next);
  end if;

  insert into sponsors (name, url, logo_url, contact_email, print_name, stripe_customer_id)
    values (btrim(p_sponsor_name), nullif(btrim(coalesce(p_sponsor_url,'')), ''),
            nullif(btrim(coalesce(p_logo_url,'')), ''), lower(btrim(p_email)),
            coalesce(p_print_name, true), nullif(p_stripe_customer_id, ''))
    returning id into v_sponsor_id;

  update bids set status = 'outbid'
    where spot_id = p_spot_id and status = 'leading'
    returning id, hold_id, deposit_pence, amount_pence, sponsor_id
    into v_prev;

  if found then
    select jsonb_build_object(
      'bidId', v_prev.id,
      'holdId', v_prev.hold_id,
      'amount', v_prev.deposit_pence,
      'totalAmount', v_prev.amount_pence,
      'email', s.contact_email,
      'name', s.name
    )
    into v_displaced
    from sponsors s where s.id = v_prev.sponsor_id;
  end if;

  insert into bids (spot_id, sponsor_id, amount_pence, deposit_pence, hold_id, status)
    values (p_spot_id, v_sponsor_id, p_amount_pence, coalesce(p_deposit_pence,0),
            p_hold_id, 'leading')
    returning * into v_bid;

  v_window := make_interval(mins => v_settings.anti_snipe_minutes);
  if v_closes_at - now() < v_window then
    v_extended_to := now() + v_window;
    update spots set closes_at = v_extended_to where zone_id = p_spot_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'bid', jsonb_build_object(
      'id', v_bid.id, 'spotId', v_bid.spot_id, 'sponsorId', v_bid.sponsor_id,
      'amount', v_bid.amount_pence, 'depositAmount', v_bid.deposit_pence,
      'holdId', v_bid.hold_id, 'status', v_bid.status, 'createdAt', v_bid.created_at),
    'extendedTo', v_extended_to,
    'displaced', v_displaced
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- close_auction: include what the invoice path needs.
-- ---------------------------------------------------------------------------
create or replace function close_auction()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_was_closed boolean;
  v_won        jsonb;
begin
  select auction_closed into v_was_closed from settings where id = 1 for update;

  update settings set auction_closed = true where id = 1;

  if v_was_closed then
    return jsonb_build_object('won', '[]'::jsonb);
  end if;

  with promoted as (
    update bids set status = 'won'
      where status = 'leading'
      returning id, hold_id, deposit_pence, amount_pence, spot_id, sponsor_id
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'bidId', p.id,
      'holdId', p.hold_id,
      'amount', p.deposit_pence,
      'totalAmount', p.amount_pence,
      'spotId', p.spot_id,
      'email', s.contact_email,
      'name', s.name,
      'customerId', s.stripe_customer_id
    )),
    '[]'::jsonb)
  into v_won
  from promoted p
  join sponsors s on s.id = p.sponsor_id;

  return jsonb_build_object('won', v_won);
end;
$$;
