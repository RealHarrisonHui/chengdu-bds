-- Jersey sponsor auction — schema and bid logic.
--
-- The important design decision: bid validation lives in place_bid() rather than in
-- application code. Two people bidding on the same spot in the same second is exactly
-- the case that breaks read-then-write, so the read, the checks and the insert all
-- happen in one transaction behind a row lock.

create extension if not exists "pgcrypto";

-- Single-row table for campaign-wide state.
create table if not exists settings (
  id            int primary key default 1 check (id = 1),
  goal_pence    bigint      not null default 150000,
  closes_at     timestamptz not null default '2026-10-04T19:00:00Z',
  anti_snipe_minutes int    not null default 5,
  auction_closed boolean    not null default false,
  constraint settings_singleton check (id = 1)
);

insert into settings (id) values (1) on conflict (id) do nothing;

create table if not exists sponsors (
  id         uuid primary key default gen_random_uuid(),
  name       text        not null check (length(btrim(name)) between 1 and 80),
  url        text,
  logo_url   text,
  -- Admin takedown. The row stays; it just stops rendering anywhere public.
  hidden     boolean     not null default false,
  contact_email text     not null,
  created_at timestamptz not null default now()
);

-- One row per auction zone, mirroring src/lib/zones.ts. Seeded by scripts/seed.ts so
-- the zone list has exactly one source of truth in the TypeScript.
create table if not exists spots (
  zone_id     text primary key,
  floor_pence bigint      not null check (floor_pence >= 0),
  sellable    boolean     not null default true,
  closes_at   timestamptz,          -- null = inherit settings.closes_at
  created_at  timestamptz not null default now()
);

create table if not exists bids (
  id             uuid primary key default gen_random_uuid(),
  spot_id        text        not null references spots(zone_id) on delete cascade,
  sponsor_id     uuid        not null references sponsors(id) on delete cascade,
  amount_pence   bigint      not null check (amount_pence > 0),
  deposit_pence  bigint      not null default 0,
  hold_id        text,
  status         text        not null default 'leading'
                   check (status in ('leading','outbid','won','void')),
  created_at     timestamptz not null default now()
);

create index if not exists bids_spot_amount_idx on bids (spot_id, amount_pence desc);
create index if not exists bids_created_idx      on bids (created_at desc);

-- At most one leading bid per spot. Makes the invariant structural rather than
-- something the application has to remember to maintain.
create unique index if not exists bids_one_leader_per_spot
  on bids (spot_id) where status = 'leading';

create table if not exists supporters (
  id         uuid primary key default gen_random_uuid(),
  tier_id    text        not null,
  name       text        not null check (length(btrim(name)) between 1 and 80),
  logo_url   text,
  amount_pence bigint    not null check (amount_pence > 0),
  hidden     boolean     not null default false,
  contact_email text     not null,
  created_at timestamptz not null default now()
);

create table if not exists payment_events (
  id         uuid primary key default gen_random_uuid(),
  bid_id     uuid references bids(id) on delete set null,
  kind       text        not null,   -- hold | capture | release
  amount_pence bigint    not null,
  provider   text        not null default 'mock',
  hold_id    text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- place_bid: the whole auction rulebook, atomically.
-- ---------------------------------------------------------------------------
create or replace function place_bid(
  p_spot_id      text,
  p_amount_pence bigint,
  p_sponsor_name text,
  p_sponsor_url  text,
  p_logo_url     text,
  p_email        text,
  p_deposit_pence bigint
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
begin
  select * into v_settings from settings where id = 1;

  -- FOR UPDATE is the point of this function: it serialises concurrent bids on the
  -- same spot, so the high-bid read below cannot go stale before the insert.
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

  -- First bid must clear the floor; after that, beat the leader by the increment.
  v_min_next := case when v_high is null
                     then v_spot.floor_pence
                     else v_high + 200 end;

  if p_amount_pence < v_min_next then
    return jsonb_build_object('ok', false, 'code', 'too_low',
      'message', 'Someone has already bid at or above that.',
      'minNextBid', v_min_next);
  end if;

  insert into sponsors (name, url, logo_url, contact_email)
    values (btrim(p_sponsor_name), nullif(btrim(coalesce(p_sponsor_url,'')), ''),
            nullif(btrim(coalesce(p_logo_url,'')), ''), lower(btrim(p_email)))
    returning id into v_sponsor_id;

  -- Demote the incumbent before inserting, or the one-leader index rejects us.
  update bids set status = 'outbid'
    where spot_id = p_spot_id and status = 'leading';

  insert into bids (spot_id, sponsor_id, amount_pence, deposit_pence, status)
    values (p_spot_id, v_sponsor_id, p_amount_pence, coalesce(p_deposit_pence,0), 'leading')
    returning * into v_bid;

  -- Anti-snipe: a late bid extends this spot only, so the last few minutes stay
  -- winnable and sniping at the buzzer gains nothing.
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
      'status', v_bid.status, 'createdAt', v_bid.created_at),
    'extendedTo', v_extended_to
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table settings       enable row level security;
alter table sponsors       enable row level security;
alter table spots          enable row level security;
alter table bids           enable row level security;
alter table supporters     enable row level security;
alter table payment_events enable row level security;

-- Public reads. Hidden rows are filtered here rather than in the client, so a
-- takedown holds even against someone querying the API directly.
create policy settings_read   on settings   for select using (true);
create policy spots_read      on spots      for select using (true);
create policy bids_read       on bids       for select using (true);
create policy sponsors_read   on sponsors   for select using (hidden = false);
create policy supporters_read on supporters for select using (hidden = false);

-- No public write policies: inserts go through place_bid() (security definer) or the
-- service role. Admin mutations use the service key server-side.

-- Realtime: clients subscribe to bids to get live leaderboard and 3D updates.
alter publication supabase_realtime add table bids;
alter publication supabase_realtime add table spots;
alter publication supabase_realtime add table supporters;
