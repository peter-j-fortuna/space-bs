-- The Exchange: offers with escrow, bonded core, embargoes, pacts, bounties, friends.

create or replace function basket_ok(b jsonb) returns boolean language plpgsql stable as $$
declare k text; v jsonb; n int := 0; q numeric;
begin
  if b is null or jsonb_typeof(b) <> 'object' then return false; end if;
  for k, v in select key, value from jsonb_each(b) loop
    if k in ('ore', 'fuel', 'bux', 'relic', 'ember', 'brine', 'spore', 'kits', 'tokens', 'pact_days') then
      if jsonb_typeof(v) <> 'number' then return false; end if;
      q := (v #>> '{}')::numeric;
      if q < 1 or q <> floor(q) or q > 1000000 or (k = 'pact_days' and q > rn('pact', 'max_days')) then return false; end if;
      n := n + 1;
    elsif k = 'ships' then
      if jsonb_typeof(v) <> 'object' then return false; end if;
      if exists (select 1 from jsonb_each_text(v) s where rule('ships', s.key) is null or s.value !~ '^[0-9]+$' or s.value::int < 1) then return false; end if;
      n := n + (select count(*) from jsonb_object_keys(v));
    else return false; end if;
  end loop;
  return n <= rn('limits', 'basket_lines');
end $$;

create or replace function produces(plid uuid, core text) returns boolean language sql stable as $$
  select exists (select 1 from planets where owner_player = plid and rule('types', type) ->> 'core' = core) $$;

-- May this player hand over what is in this basket? Core is bonded to its producers; Exiles may fence what they hold.
create or replace function may_give(plid uuid, b jsonb) returns boolean language sql stable as $$
  select (select status from players where id = plid) = 'exile'
      or not exists (select 1 from jsonb_object_keys(b) k where k in ('ember', 'brine', 'spore') and not produces(plid, k)) $$;

create or replace function has_core(b jsonb) returns boolean language sql immutable as $$ select b ? 'ember' or b ? 'brine' or b ? 'spore' $$;

create or replace function home_dock(plid uuid, out lk text, out li uuid) language plpgsql stable as $$
begin
  select id into li from planets where owner_player = plid order by (id = (select home_planet from players where id = plid)) desc, founded_day limit 1;
  lk := case when li is null then 'exchange' else 'planet' end;
end $$;

-- Takes a basket (times lots) out of a player's hands. Raises INSUFFICIENT.
create or replace function take_basket(g uuid, plid uuid, b jsonb, lots int) returns void language plpgsql as $$
declare res jsonb; hd record; f fleets; k text; v numeric; inv jsonb;
begin
  res := jmul(b - 'ships' - 'kits' - 'tokens' - 'pact_days', lots);
  perform spend(plid, res);
  if b ? 'ships' then
    select * into hd from home_dock(plid);
    select * into f from fleets where galaxy_id = g and owner_player = plid and status = 'docked' and loc_kind = hd.lk and loc_id is not distinct from hd.li;
    for k, v in select key, value::numeric * lots from jsonb_each_text(b -> 'ships') loop
      if f.id is null or coalesce((f.ships ->> k)::numeric, 0) < v then raise exception 'INSUFFICIENT'; end if;
    end loop;
    update fleets set ships = jpos(jadd(ships, jmul(b -> 'ships', lots), -1)) where id = f.id returning * into f;
    if f.ships = '{}'::jsonb then delete from fleets where id = f.id; end if;
  end if;
  foreach k in array array['kits', 'tokens'] loop
    if b ? k then
      select inventory into inv from players where id = plid;
      if coalesce((inv ->> k)::numeric, 0) < (b ->> k)::numeric * lots then raise exception 'INSUFFICIENT'; end if;
      update players set inventory = jsonb_set(inventory, array[k], to_jsonb((inv ->> k)::numeric - (b ->> k)::numeric * lots)) where id = plid;
    end if;
  end loop;
end $$;

create or replace function give_basket(g uuid, plid uuid, b jsonb, lots int) returns void language plpgsql as $$
declare hd record; k text;
begin
  perform earn(plid, jmul(b - 'ships' - 'kits' - 'tokens' - 'pact_days', lots));
  if b ? 'ships' then
    select * into hd from home_dock(plid);
    perform dock_ships(g, plid, hd.lk, hd.li, jmul(b -> 'ships', lots));
  end if;
  foreach k in array array['kits', 'tokens'] loop
    if b ? k then
      update players set inventory = jsonb_set(inventory, array[k],
        to_jsonb(least(case when k = 'tokens' then rn('rush', 'max_tokens') else 99 end, coalesce((inventory ->> k)::numeric, 0) + (b ->> k)::numeric * lots))) where id = plid;
    end if;
  end loop;
end $$;

-- A one-way, public, binding promise not to raid or invade. Fleets already on their way are recalled.
create or replace function grant_pact(g uuid, from_p uuid, to_p uuid, days int) returns void language plpgsql as $$
declare ts timestamptz := tnow(g); f record;
begin
  insert into pacts (galaxy_id, from_player, to_player, until) values (g, from_p, to_p, ts + make_interval(days => days));
  for f in select fl.id, fl.depart_at from fleets fl where fl.owner_player = from_p and fl.status = 'outbound' and fl.mission in ('raid', 'invade')
      and (exists (select 1 from planets p where p.id = (fl.target ->> 'id')::uuid and p.owner_player = to_p)
        or exists (select 1 from nodes n where n.id = (fl.target ->> 'id')::uuid and n.outpost_owner = to_p)) loop
    perform send_home(f.id, extract(epoch from (ts - f.depart_at)));
  end loop;
  perform news_add(g, 'pact', null, 'DIPLOMACY: ' || pname(from_p) || ' promises not to attack ' || pname(to_p) || ' for ' || days || ' days. In writing.', null);
end $$;

create or replace function offer_slots(plid uuid) returns int language sql stable as $$
  select (rn('market', 'base_slots')
    + coalesce((select sum(floor(coalesce((structures ->> 'hub')::int, 0) / 2.0) * rn('market', 'slots_per_2_hub')
                         + coalesce((stations ->> 'bazaar')::int, 0) * rn('stations', 'bazaar', 'offer_slots')) from planets where owner_player = plid), 0))::int $$;

create or replace function post_offer(g uuid, give jsonb, want jsonb, lots int default 1, note text default null, private_to uuid default null, hours int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); ts timestamptz := tnow(g); oid uuid; exp timestamptz;
begin
  give := coalesce(give, '{}'::jsonb); want := coalesce(want, '{}'::jsonb); lots := coalesce(lots, 1);
  if not basket_ok(give) or not basket_ok(want) or (give = '{}'::jsonb and want = '{}'::jsonb) or lots < 1 or lots > rn('market', 'max_lots')
     or length(coalesce(note, '')) > rn('limits', 'offer_note_chars') or private_to = pl.id then raise exception 'BAD_INPUT'; end if;
  if private_to is not null and not exists (select 1 from players where id = private_to and galaxy_id = g) then raise exception 'BAD_TARGET'; end if;
  if not may_give(pl.id, give) then raise exception 'BONDED_CORE'; end if;
  if pl.status = 'exile' and has_core(want) then raise exception 'BONDED_CORE'; end if;
  if (select count(*) from offers where maker_player = pl.id and status = 'open' and not steward) >= offer_slots(pl.id) then raise exception 'NO_SLOT'; end if;
  hours := least(coalesce(hours, rn('market', 'default_hours')::int), rn('market', 'max_hours')::int);
  if hours < 1 then raise exception 'BAD_INPUT'; end if;
  perform spend(pl.id, jsonb_build_object('bux', rn('market', 'listing_fee')));
  perform take_basket(g, pl.id, give, lots);
  exp := ts + make_interval(hours => hours);
  insert into offers (galaxy_id, maker_player, give, want, lots_left, note, private_to, created_at, expires_at)
    values (g, pl.id, give, want, lots, nullif(btrim(note), ''), private_to, ts, exp) returning id into oid;
  perform schedule(g, exp, 'offer_expire', oid);
  perform stat_add(pl.id, 'offers_posted');
  perform refresh_progress(pl.id);
  return jsonb_build_object('offer', oid);
end $$;

-- Closes an offer and returns what is left of the escrow.
create or replace function close_offer(oid uuid, how text) returns void language plpgsql as $$
declare o offers;
begin
  select * into o from offers where id = oid and status = 'open';
  if o.id is null then return; end if;
  update offers set status = how where id = oid;
  if o.lots_left > 0 then perform give_basket(o.galaxy_id, o.maker_player, o.give, o.lots_left); end if;
end $$;

create or replace function on_offer_expire(oid uuid, due timestamptz) returns void language plpgsql as $$
begin
  if exists (select 1 from offers where id = oid and status = 'open' and expires_at <= due) then perform close_offer(oid, 'expired'); end if;
end $$;

create or replace function cancel_offer(offer uuid) returns void language plpgsql security definer set search_path = public as $$
declare o offers; pl players;
begin
  select * into o from offers where id = offer;
  if o.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(o.galaxy_id);
  if o.maker_player <> pl.id then raise exception 'BAD_TARGET'; end if;
  perform close_offer(o.id, 'cancelled');
end $$;

create or replace function take_offer(offer uuid, lots int default 1) returns jsonb language plpgsql security definer set search_path = public as $$
declare o offers; pl players; g uuid; mk players;
begin
  select * into o from offers where id = offer;
  if o.id is null then raise exception 'BAD_TARGET'; end if;
  g := o.galaxy_id;
  pl := _enter(g);
  select * into o from offers where id = offer for update;
  lots := coalesce(lots, 1);
  if o.status <> 'open' or lots < 1 or lots > o.lots_left or o.maker_player = pl.id then raise exception 'BAD_TARGET'; end if;
  if o.private_to is not null and o.private_to <> pl.id then raise exception 'BAD_TARGET'; end if;
  if exists (select 1 from embargoes where (from_player = pl.id and to_player = o.maker_player) or (from_player = o.maker_player and to_player = pl.id)) then
    raise exception 'EMBARGOED'; end if;
  select * into mk from players where id = o.maker_player;
  if not may_give(pl.id, o.want) then raise exception 'BONDED_CORE'; end if;
  if pl.status = 'exile' and has_core(o.give) then raise exception 'BONDED_CORE'; end if;
  if mk.status = 'exile' and has_core(o.want) then raise exception 'BONDED_CORE'; end if;
  perform take_basket(g, pl.id, o.want, lots);
  perform give_basket(g, o.maker_player, o.want, lots);
  perform give_basket(g, pl.id, o.give, lots);
  if o.want ? 'pact_days' then perform grant_pact(g, pl.id, o.maker_player, (o.want ->> 'pact_days')::int); end if;
  if o.give ? 'pact_days' then perform grant_pact(g, o.maker_player, pl.id, (o.give ->> 'pact_days')::int); end if;
  update offers set lots_left = lots_left - lots, status = case when lots_left - lots = 0 then 'filled' else status end where id = o.id;
  insert into fills (galaxy_id, offer_id, maker, taker, give, want, lots, private, at)
    values (g, o.id, o.maker_player, pl.id, o.give, o.want, lots, o.private_to is not null, tnow(g));
  perform stat_add(pl.id, 'trades_filled'); perform stat_add(o.maker_player, 'trades_filled');
  perform stat_add(pl.id, 'lots_traded', lots); perform stat_add(o.maker_player, 'lots_traded', lots);
  if o.private_to is not null then
    perform news_add(g, 'trade', null, 'MARKETS: ' || mk.handle || ' and ' || pl.handle || ' closed a private deal.', null);
  else
    perform news_add(g, 'trade', null, 'MARKETS: ' || pl.handle || ' takes ' || lots || ' lot' || case when lots > 1 then 's' else '' end || ' from ' || mk.handle || '. Analysts baffled.',
      jsonb_build_object('give', o.give, 'want', o.want, 'lots', lots, 'maker', o.maker_player, 'taker', pl.id));
  end if;
  perform news_add(g, 'trade', o.maker_player, 'FILLED: ' || pl.handle || ' took ' || lots || ' lot' || case when lots > 1 then 's' else '' end || ' of your offer.', jsonb_build_object('offer', o.id));
  perform refresh_progress(pl.id); perform refresh_progress(o.maker_player);
  return jsonb_build_object('ok', true, 'lots', lots);
end $$;

create or replace function declare_embargo(g uuid, target uuid) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); n int;
begin
  if target = pl.id or not exists (select 1 from players where id = target and galaxy_id = g and status in ('active', 'exile')) then raise exception 'BAD_TARGET'; end if;
  if exists (select 1 from embargoes where from_player = pl.id and to_player = target) then raise exception 'BAD_INPUT'; end if;
  select count(*) into n from players where galaxy_id = g and status in ('active', 'exile');
  if (select count(*) from embargoes where from_player = pl.id) >= ceil((n - 1) / 2.0) then raise exception 'CAPPED'; end if;
  insert into embargoes (galaxy_id, from_player, to_player, since) values (g, pl.id, target, tnow(g));
  perform news_add(g, 'embargo', null, 'EMBARGO: ' || pl.handle || ' stops all trade with ' || pname(target) || '. Lawyers circle.', jsonb_build_object('from', pl.id, 'to', target));
  perform refresh_progress(pl.id); perform refresh_progress(target);
end $$;

create or replace function lift_embargo(g uuid, target uuid) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); e embargoes;
begin
  select * into e from embargoes where from_player = pl.id and to_player = target;
  if e.from_player is null then raise exception 'BAD_TARGET'; end if;
  if tnow(g) < e.since + make_interval(hours => rn('embargo', 'min_hours')::int) then raise exception 'TOO_EARLY'; end if;
  delete from embargoes where from_player = pl.id and to_player = target;
  perform news_add(g, 'embargo', null, 'MARKETS: ' || pl.handle || ' lifts the embargo on ' || pname(target) || '. Hugs are not reported.', null);
  perform refresh_progress(pl.id); perform refresh_progress(target);
end $$;

create or replace function post_bounty(g uuid, target uuid, bux int) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g);
begin
  if target = pl.id or not exists (select 1 from players where id = target and galaxy_id = g and status in ('active', 'exile')) then raise exception 'BAD_TARGET'; end if;
  if bux is null or bux < rn('bounty', 'min') then raise exception 'BAD_INPUT'; end if;
  perform spend(pl.id, jsonb_build_object('bux', bux));
  insert into bounties (galaxy_id, poster, target, pot) values (g, pl.id, target, bux);
  perform news_add(g, 'bounty', null, 'WANTED: ' || pl.handle || ' puts ' || bux || ' Bux on the head of ' || pname(target) || '.', jsonb_build_object('target', target));
end $$;

create or replace function set_friend(g uuid, target uuid, on_ boolean) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g);
begin
  if target = pl.id or not exists (select 1 from players where id = target and galaxy_id = g) then raise exception 'BAD_TARGET'; end if;
  update players set friends = case when coalesce(on_, false) then (friends - target::text) || to_jsonb(target::text) else friends - target::text end where id = pl.id;
end $$;
