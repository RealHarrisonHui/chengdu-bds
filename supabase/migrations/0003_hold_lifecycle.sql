-- Report the displaced hold from place_bid, and add close_auction().
--
-- The gap this closes: place_bid demoted the incumbent to 'outbid' and updateSettings
-- promoted the leader to 'won', but neither told anyone. The deposit lifecycle documented
-- in src/lib/payments/index.ts (hold on bid, release on outbid, capture on win) only ever
-- performed the hold, because the two transitions that move money back or in were
-- invisible to the caller that owns the payment provider.
--
-- Why the database reports it rather than the route working it out: the demotion happens
-- inside the same transaction as the insert, behind the row lock. A route that read the
-- previous leader before calling place_bid could read a bid that a concurrent bidder
-- displaces first, and would then release a hold belonging to the wrong person. The
-- displaced row is only unambiguous inside the lock, so that is where it is captured.

-- ---------------------------------------------------------------------------
-- place_bid, now returning `displaced`.
--
-- Dropped explicitly rather than replaced: the argument list is unchanged, so `create or
-- replace` would suffice here, but 0002's comment explains the overload hazard and being
-- consistent about it costs nothing.
-- ---------------------------------------------------------------------------
drop function if exists place_bid(text, bigint, text, text, text, text, bigint, boolean);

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
  v_displaced   jsonb := null;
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
  --
  -- `returning` reports whose deposit is now owed a release. bids_one_leader_per_spot
  -- guarantees at most one row here, so the strict `into` cannot be ambiguous.
  update bids set status = 'outbid'
    where spot_id = p_spot_id and status = 'leading'
    returning jsonb_build_object('bidId', id, 'holdId', hold_id, 'amount', deposit_pence)
    into v_displaced;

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
    'extendedTo', v_extended_to,
    'displaced', v_displaced
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- close_auction: flip the flag and report the winners in one statement.
--
-- Two reasons this is a function rather than the two-step update the store used to do.
--
-- It is atomic: the flag and the promotion happen together, so a poll landing between them
-- cannot see a closed auction whose leaders are still 'leading'.
--
-- And it only reports on the actual transition. `update bids set status='won' where
-- status='leading'` is idempotent on the rows but not on the *answer* — called twice it
-- returns nothing the second time, which is right, whereas a route that re-derived the
-- winner list from `status='won'` would capture every deposit again on a second click.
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
      returning id, hold_id, deposit_pence
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'bidId', id, 'holdId', hold_id, 'amount', deposit_pence)),
    '[]'::jsonb)
  into v_won
  from promoted;

  return jsonb_build_object('won', v_won);
end;
$$;

-- ---------------------------------------------------------------------------
-- payment_events gets used.
--
-- The table has existed since 0001 and nothing ever wrote to it: the log lived in a
-- process-global array, so it was empty after every redeploy and disagreed between
-- instances. For a mock provider that was merely useless; for real money the audit trail
-- of what was held, released and captured is the thing you need most when a sponsor
-- queries a charge, so it belongs in Postgres.
-- ---------------------------------------------------------------------------
create index if not exists payment_events_created_idx on payment_events (created_at desc);
create index if not exists payment_events_hold_idx    on payment_events (hold_id);

-- No public read policy: payment_events carries deposit amounts against bid ids, which is
-- admin-only. Reads go through the service role, same as the rest of /admin.
