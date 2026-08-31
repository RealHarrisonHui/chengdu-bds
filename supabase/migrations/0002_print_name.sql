-- Whether a sponsor's name is printed under their logo.
--
-- The bid form now requires artwork and asks one question about it: does the logo already
-- contain the brand name? If it does, the artwork prints on its own at full size; if not,
-- the name is printed beneath it and the logo gives up a band of the zone to make room.
--
-- This has to be stored rather than left in the browser. The shirt a winner actually gets
-- is printed from these rows, and the site promises the print matches the preview, so a
-- choice that lived only in component state would be lost the moment the bid was placed.
--
-- No separate text column: the name printed is `sponsors.name`, the same value shown in the
-- auction list. One field means the shirt can never disagree with the site about what a
-- sponsor is called.

alter table sponsors
  add column if not exists print_name boolean not null default true;

comment on column sponsors.print_name is
  'Print sponsors.name beneath the logo. False when the artwork already includes the name.';

-- ---------------------------------------------------------------------------
-- place_bid gains p_print_name.
--
-- The old function is dropped explicitly rather than replaced. `create or replace function`
-- matches on the argument list, so adding a parameter would create a second *overload*
-- alongside the 7-argument original — both would exist, and a call that PostgREST resolves
-- by name could hit either. Dropping the exact old signature first is what makes this a
-- replacement instead of an ambiguity.
-- ---------------------------------------------------------------------------
drop function if exists place_bid(text, bigint, text, text, text, text, bigint);

create or replace function place_bid(
  p_spot_id      text,
  p_amount_pence bigint,
  p_sponsor_name text,
  p_sponsor_url  text,
  p_logo_url     text,
  p_email        text,
  p_deposit_pence bigint,
  p_print_name   boolean default true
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

  insert into sponsors (name, url, logo_url, contact_email, print_name)
    values (btrim(p_sponsor_name), nullif(btrim(coalesce(p_sponsor_url,'')), ''),
            nullif(btrim(coalesce(p_logo_url,'')), ''), lower(btrim(p_email)),
            coalesce(p_print_name, true))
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
