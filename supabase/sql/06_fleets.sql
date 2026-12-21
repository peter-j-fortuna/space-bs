-- Fleets: docking, launching, travel, missions and coming home.

create or replace function ship_stat(cls text, stat text) returns numeric language sql stable as $$
  select case when cls = 'corsair' then coalesce(rn('exile', 'corsair', stat), 0) else coalesce(rn('ships', cls, stat), 0) end $$;

create or replace function fleet_strength(ships jsonb) returns numeric language sql stable as $$
  select coalesce(sum(value::numeric * ship_stat(key, 'str')), 0) from jsonb_each_text(coalesce(ships, '{}'::jsonb)) $$;

create or replace function fleet_cargo(ships jsonb) returns numeric language sql stable as $$
  select coalesce(sum(value::numeric * ship_stat(key, 'cargo')), 0) from jsonb_each_text(coalesce(ships, '{}'::jsonb)) $$;

create or replace function fleet_speed(ships jsonb) returns numeric language sql stable as $$
  select rn('map', 'base_speed_units_per_hour') * coalesce(min(ship_stat(key, 'speed')), 1)
  from jsonb_each_text(coalesce(ships, '{}'::jsonb)) where value::numeric > 0 $$;

create or replace function size_class(s numeric) returns text language sql immutable as
$$ select case when s < 100 then 'S' when s < 500 then 'M' when s < 2000 then 'L' else 'XL' end $$;

-- Adds ships to the player's docked fleet at a place, creating it if needed. Fleets merge when they dock.
create or replace function dock_ships(g uuid, plid uuid, lk text, li uuid, s jsonb, stance text default null) returns uuid language plpgsql as $$
declare fid uuid;
begin
  s := jpos(s);
  select id into fid from fleets where galaxy_id = g and owner_player = plid and status = 'docked' and loc_kind = lk and loc_id is not distinct from li limit 1;
  if fid is null then
    if s = '{}'::jsonb then return null; end if;
    insert into fleets (galaxy_id, owner_player, ships, status, loc_kind, loc_id, options)
      values (g, plid, s, 'docked', lk, li, case when stance is null then '{}'::jsonb else jsonb_build_object('stance', stance) end) returning id into fid;
  else
    update fleets set ships = jadd(ships, s), options = case when stance is null then options else options || jsonb_build_object('stance', stance) end where id = fid;
  end if;
  return fid;
end $$;

create or replace function fleet_slots(plid uuid) returns int language sql stable as $$
  select (rn('fleets', 'base_slots')
    + coalesce((select sum(coalesce((stations ->> 'dock')::int, 0)) from planets where owner_player = plid), 0)
    + (case when exists (select 1 from planets p where p.owner_player = plid and p.wonders >= 3 and not is_off(p, 'w3')) then 1 else 0 end))::int $$;

create or replace function sheltered(p planets, d int, what text) returns boolean language sql stable as $$
  select not p.shelter_broken and d - p.founded_day < rn('newcomer', 'shelter', case what when 'raid' then 'raid_days' else 'invade_days' end) $$;

create or replace function has_pact(from_p uuid, to_p uuid, g uuid) returns boolean language sql stable as
$$ select exists (select 1 from pacts where from_player = from_p and to_player = to_p and until > tnow(g)) $$;

create or replace function launch_fleet(g uuid, from_ jsonb, ships jsonb, mission text, target jsonb, options jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); gx galaxies; src fleets; ts timestamptz; k text; n numeric; tk text := target ->> 'kind'; ti uuid := (target ->> 'id')::uuid;
  ox numeric; oy numeric; tx numeric; ty numeric; dd numeric; hrs numeric; fuel numeric; speed numeric; tp planets; tn nodes; op planets;
  only_small boolean; corsairs boolean; fid uuid; legs int; out_n int; smult numeric := 1; tmult numeric := 1; opts jsonb; owner uuid; str numeric;
begin
  select * into gx from galaxies where id = g;
  ts := tnow(g);
  ships := jpos(ships);
  options := coalesce(options, '{}'::jsonb);
  if ships = '{}'::jsonb or mission not in ('gather', 'scout', 'deploy', 'defend', 'raid', 'invade') then raise exception 'BAD_INPUT'; end if;
  select * into src from fleets where galaxy_id = g and owner_player = pl.id and status = 'docked'
    and loc_kind = from_ ->> 'kind' and loc_id is not distinct from (from_ ->> 'id')::uuid;
  if src.id is null then raise exception 'BAD_TARGET'; end if;
  for k, n in select key, value::numeric from jsonb_each_text(ships) loop
    if n <> floor(n) or coalesce((src.ships ->> k)::numeric, 0) < n then raise exception 'INSUFFICIENT'; end if;
  end loop;
  select count(*) into out_n from fleets where owner_player = pl.id and status <> 'docked';
  if out_n >= fleet_slots(pl.id) then raise exception 'NO_SLOT'; end if;
  corsairs := ships ? 'corsair';
  str := fleet_strength(ships);
  if corsairs and mission not in ('gather', 'raid') then raise exception 'BAD_INPUT'; end if;

  if tk = 'planet' then
    select * into tp from planets where id = ti and galaxy_id = g;
    if tp.id is null then raise exception 'BAD_TARGET'; end if;
    tx := tp.x; ty := tp.y; owner := tp.owner_player;
  elsif tk = 'node' then
    select * into tn from nodes where id = ti and galaxy_id = g;
    if tn.id is null or not tn.active then raise exception 'BAD_TARGET'; end if;
    tx := tn.x; ty := tn.y; owner := tn.outpost_owner;
  else raise exception 'BAD_TARGET'; end if;

  if mission = 'gather' then
    if tk <> 'node' or fleet_cargo(ships) <= 0 then raise exception 'BAD_INPUT'; end if;
  elsif mission = 'scout' then
    if tk <> 'planet' or owner = pl.id or (ships - 'probe') <> '{}'::jsonb then raise exception 'BAD_INPUT'; end if;
  elsif mission = 'deploy' then
    if tk <> 'node' or tn.kind = 'belt' or tn.outpost_owner is not null or not (ships ? 'hauler') then raise exception 'BAD_INPUT'; end if;
    if coalesce((pl.inventory ->> 'kits')::int, 0) < 1 then raise exception 'INSUFFICIENT'; end if;
  elsif mission = 'defend' then
    if tk = 'planet' and not (owner = pl.id or (select friends ? pl.id::text from players where id = owner)) then raise exception 'BAD_TARGET'; end if;
    if tk = 'node' and owner is distinct from pl.id then raise exception 'BAD_TARGET'; end if;
  else
    if str <= 0 or owner = pl.id then raise exception 'BAD_INPUT'; end if;
    if mission = 'invade' and (tk <> 'planet' or coalesce((ships ->> 'dropship')::int, 0) < 1) then raise exception 'BAD_INPUT'; end if;
    if tk = 'planet' and sheltered(tp, gx.day, mission) then raise exception 'TOO_EARLY'; end if;
    if owner is not null and has_pact(pl.id, owner, g) then raise exception 'PACT'; end if;
    if tk = 'node' and owner is null and not exists (select 1 from fleets where status = 'docked' and loc_kind = 'node' and loc_id = ti and owner_player <> pl.id) then
      raise exception 'BAD_TARGET'; end if;
    update planets set shelter_broken = true where owner_player = pl.id and not shelter_broken;
  end if;

  select x, y into ox, oy from loc_xy(src.loc_kind, src.loc_id);
  dd := round(dist(ox, oy, tx, ty), 1);
  speed := fleet_speed(ships);
  only_small := (ships - 'corvette' - 'probe') = '{}'::jsonb;
  if only_small and coalesce((ships ->> 'corvette')::int, 0) >= rn('fleet_combos', 'wolfpack', 'req', 'corvette') then
    smult := smult * rn('fleet_combos', 'wolfpack', 'effect', 'speed'); end if;
  if eff_has(g, pl.id, 'warp_coupon') then
    smult := smult * rn('gifts', 'genuine', 'warp_coupon', 'effect', 'next_fleet_speed_mult');
    delete from effects where id = (select min(id) from effects where galaxy_id = g and target_id = pl.id and key = 'warp_coupon');
  end if;
  if gx.edict ->> 'active' in ('solar_flare', 'trade_winds') then tmult := rn('edicts', 'list', gx.edict ->> 'active', 'travel_time_mult'); end if;
  hrs := dd / (speed * smult) * tmult;
  legs := case when mission in ('gather', 'raid', 'scout') then 2 else 1 end;
  select coalesce(sum(value::numeric * ship_stat(key, 'fuel100')), 0) * dd / 100.0 * legs into fuel from jsonb_each_text(ships);
  if src.loc_kind = 'planet' then
    select * into op from planets where id = src.loc_id;
    if op.combos ? 'war_economy' then fuel := fuel * rn('combos', 'war_economy', 'effect', 'fleet_fuel'); end if;
  end if;
  fuel := ceil(fuel - 1e-9);
  perform spend(pl.id, jsonb_build_object('fuel', fuel));
  opts := options || jsonb_build_object('trip_hours', hrs, 'fuel', fuel,
    'troop_mult', case when op.combos ? 'shock_troops' then rn('combos', 'shock_troops', 'effect', 'troops') else 1 end);
  if mission = 'deploy' then
    update players set inventory = jsonb_set(inventory, '{kits}', to_jsonb((inventory ->> 'kits')::int - 1)) where id = pl.id;
    opts := opts || '{"kit":1}';
  end if;
  if src.ships = ships or jpos(jadd(src.ships, ships, -1)) = '{}'::jsonb then delete from fleets where id = src.id;
  else update fleets set ships = jpos(jadd(fleets.ships, launch_fleet.ships, -1)) where id = src.id; end if;
  insert into fleets (galaxy_id, owner_player, ships, status, origin, target, mission, options, depart_at, arrive_at)
    values (g, pl.id, ships, 'outbound', jsonb_build_object('kind', src.loc_kind, 'id', src.loc_id, 'x', ox, 'y', oy),
            jsonb_build_object('kind', tk, 'id', ti, 'x', tx, 'y', ty), mission, opts, ts, ts + make_interval(secs => (hrs * 3600)::double precision))
    returning id into fid;
  perform schedule(g, ts + make_interval(secs => (hrs * 3600)::double precision), 'fleet_arrive', fid);
  perform stat_add(pl.id, 'fleets_launched');
  perform stat_max(pl.id, 'max_fleets_out', out_n + 1);
  if mission in ('raid', 'invade') and owner is not null then
    perform stat_add(owner, 'hostiles_sighted');
    perform news_add(g, 'warning', owner, 'WAR: a hostile fleet from ' || pl.handle || ' is heading for ' || coalesce(tp.name, 'your outpost') || '.',
      jsonb_build_object('fleet', fid));
    perform refresh_progress(owner);
  end if;
  perform refresh_progress(pl.id);
  return jsonb_build_object('fleet', fid, 'arrive_at', ts + make_interval(secs => (hrs * 3600)::double precision), 'fuel', fuel, 'hours', hrs);
end $$;

-- Turns a fleet for home. It lands at its origin if that still welcomes it, else at any planet it owns, else at the Exchange.
create or replace function send_home(fid uuid, secs double precision default null) returns void language plpgsql as $$
declare f fleets; ts timestamptz; t timestamptz; o jsonb; ok boolean; alt planets;
begin
  select * into f from fleets where id = fid;
  if f.id is null then return; end if;
  if jpos(f.ships) = '{}'::jsonb then delete from fleets where id = fid; return; end if;
  ts := tnow(f.galaxy_id);
  o := f.origin;
  ok := case o ->> 'kind'
    when 'planet' then exists (select 1 from planets where id = (o ->> 'id')::uuid and owner_player = f.owner_player)
    when 'node' then exists (select 1 from nodes where id = (o ->> 'id')::uuid and outpost_owner = f.owner_player)
    else true end;
  if not ok then
    select * into alt from planets where owner_player = f.owner_player order by founded_day limit 1;
    if alt.id is null then o := '{"kind":"exchange","id":null,"x":0,"y":0}';
    else o := jsonb_build_object('kind', 'planet', 'id', alt.id, 'x', alt.x, 'y', alt.y); end if;
  end if;
  t := ts + make_interval(secs => coalesce(secs, (f.options ->> 'trip_hours')::double precision * 3600));
  update fleets set status = 'returning', origin = f.target, target = o, depart_at = ts, arrive_at = t where id = fid;
  perform schedule(f.galaxy_id, t, 'fleet_home', fid);
end $$;

create or replace function recall_fleet(fleet uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare f fleets; pl players; ts timestamptz; back jsonb; x0 numeric; y0 numeric; frac double precision;
begin
  select * into f from fleets where id = fleet;
  if f.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(f.galaxy_id);
  select * into f from fleets where id = fleet;
  if f.id is null or f.owner_player <> pl.id or f.status <> 'outbound' then raise exception 'BAD_TARGET'; end if;
  ts := tnow(f.galaxy_id);
  frac := extract(epoch from (ts - f.depart_at)) / greatest(extract(epoch from (f.arrive_at - f.depart_at)), 1);
  x0 := (f.origin ->> 'x')::numeric + ((f.target ->> 'x')::numeric - (f.origin ->> 'x')::numeric) * frac;
  y0 := (f.origin ->> 'y')::numeric + ((f.target ->> 'y')::numeric - (f.origin ->> 'y')::numeric) * frac;
  update fleets set target = jsonb_build_object('kind', 'space', 'id', null, 'x', round(x0, 2), 'y', round(y0, 2)),
    options = options - 'loop' where id = f.id;
  perform send_home(f.id, extract(epoch from (ts - f.depart_at)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function set_fleet_options(fleet uuid, options jsonb) returns void language plpgsql security definer set search_path = public as $$
declare f fleets; pl players; keep jsonb := '{}'; k text;
begin
  select * into f from fleets where id = fleet;
  if f.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(f.galaxy_id);
  if f.owner_player <> pl.id then raise exception 'BAD_TARGET'; end if;
  for k in select unnest(array['loop', 'stance']) loop
    if options ? k then keep := keep || jsonb_build_object(k, options -> k); end if;
  end loop;
  update fleets set options = fleets.options || keep where id = f.id;
end $$;

create or replace function planet_snapshot(p planets) returns jsonb language sql stable as $$
  select jsonb_build_object('planet', p.id, 'name', p.name, 'structures', p.structures, 'stations', p.stations, 'burners', p.burners,
    'militia', floor(p.militia), 'garrison', floor(p.garrison), 'unrest', p.unrest,
    'stock', (select stock from players where id = p.owner_player),
    'docked', (select coalesce(jsonb_agg(jsonb_build_object('owner', owner_player, 'ships', ships)), '[]'::jsonb)
               from fleets where status = 'docked' and loc_kind = 'planet' and loc_id = p.id),
    'queue', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'key', key, 'qty', qty, 'done_at', done_at)), '[]'::jsonb)
              from builds where planet_id = p.id)) $$;

create or replace function on_fleet_arrive(fid uuid, due timestamptz, seq bigint) returns void language plpgsql as $$
declare f fleets; g uuid; tk text; ti uuid; tn nodes; tp planets; cap numeric; r record; take numeric; left_ numeric; ts timestamptz;
begin
  select * into f from fleets where id = fid;
  if f.id is null or f.status <> 'outbound' or f.arrive_at <> due then return; end if;
  g := f.galaxy_id; ts := due; tk := f.target ->> 'kind'; ti := (f.target ->> 'id')::uuid;
  if tk = 'node' then select * into tn from nodes where id = ti; else select * into tp from planets where id = ti; end if;

  if f.mission = 'gather' then
    if exists (select 1 from fleets h join players o on o.id = h.owner_player
               where h.status = 'docked' and h.loc_kind = 'node' and h.loc_id = ti and h.owner_player <> f.owner_player
                 and h.options ->> 'stance' = 'hostile' and not (o.friends ? f.owner_player::text)) then
      if not (battle(g, f.id, 'node', ti, seq, 'ambush') ->> 'win')::boolean then return; end if;
      select * into f from fleets where id = fid;
      select * into tn from nodes where id = ti;
    end if;
    left_ := fleet_cargo(f.ships);
    for r in select key, value::numeric as v from jsonb_each_text(tn.pool) order by coalesce(rn('value_units', key), 0) desc loop
      take := least(floor(r.v + 1e-9), left_);
      if take >= 1 then
        f.cargo := jadd(f.cargo, jsonb_build_object(r.key, take));
        tn.pool := jsonb_set(tn.pool, array[r.key], to_jsonb(r.v - take));
        left_ := left_ - take;
      end if;
    end loop;
    update nodes set pool = tn.pool where id = ti;
    update fleets set cargo = f.cargo where id = fid;
    if tn.kind <> 'belt' then perform stat_add(f.owner_player, 'far_gathers'); end if;
    perform send_home(fid);

  elsif f.mission = 'scout' then
    perform add_effect(g, 'player', f.owner_player, 'snapshot', planet_snapshot(tp), f.owner_player, ts + make_interval(hours => rn('sensor', 'probe_intel_hours')::int));
    perform stat_add(f.owner_player, 'probes_scouted');
    perform news_add(g, 'scout', f.owner_player, 'INTEL: your probe reports from ' || tp.name || '. The snapshot lasts a day.', jsonb_build_object('planet', tp.id));
    if lvl(tp, 'sensor') >= rn('sensor', 'probe_detect_level') then
      perform news_add(g, 'scout', tp.owner_player, 'SENSORS: a probe from ' || pname(f.owner_player) || ' took a long look at ' || tp.name || '.', null);
    end if;
    delete from fleets where id = fid;
    perform refresh_progress(f.owner_player);

  elsif f.mission = 'deploy' then
    if tn.outpost_owner is null and tn.active then
      update nodes set outpost_owner = f.owner_player, outpost_level = 1, owed = '{}' where id = ti;
      update fleets set options = options - 'kit' where id = fid;
      perform news_add(g, 'outpost', null, 'FRONTIER: ' || pname(f.owner_player) || ' plants an outpost. Property values wobble.', jsonb_build_object('node', ti));
    end if;
    perform send_home(fid);

  elsif f.mission = 'defend' then
    if (tk = 'planet' and (tp.owner_player = f.owner_player or (select friends ? f.owner_player::text from players where id = tp.owner_player)))
       or (tk = 'node' and tn.outpost_owner = f.owner_player) then
      perform dock_ships(g, f.owner_player, tk, ti, f.ships, coalesce(f.options ->> 'stance', 'peaceful'));
      delete from fleets where id = fid;
    else
      perform send_home(fid);
    end if;

  else
    perform resolve_attack(fid, seq);
  end if;
end $$;

create or replace function on_fleet_home(fid uuid, due timestamptz) returns void language plpgsql as $$
declare f fleets; g uuid; ts timestamptz; relics numeric; back jsonb; nd nodes; fuel numeric; hrs numeric; t timestamptz;
begin
  select * into f from fleets where id = fid;
  if f.id is null or f.status <> 'returning' or f.arrive_at <> due then return; end if;
  g := f.galaxy_id; ts := due;
  if f.cargo <> '{}'::jsonb then
    perform earn(f.owner_player, jpos(f.cargo));
    relics := coalesce((f.cargo ->> 'relic')::numeric, 0);
    if relics > 0 then perform stat_add(f.owner_player, 'relics_found', relics); end if;
  end if;
  if (f.options ->> 'kit') is not null then
    update players set inventory = jsonb_set(inventory, '{kits}', to_jsonb(coalesce((inventory ->> 'kits')::int, 0) + 1)) where id = f.owner_player;
  end if;
  perform stat_add(f.owner_player, 'fleets_returned');
  back := f.target;   -- where it just landed
  if f.mission = 'gather' and coalesce((f.options ->> 'loop')::boolean, false) and back ->> 'kind' in ('planet', 'node', 'exchange') then
    select * into nd from nodes where id = (f.origin ->> 'id')::uuid;
    fuel := coalesce((f.options ->> 'fuel')::numeric, 0);
    if nd.id is not null and nd.active and can_pay(f.owner_player, jsonb_build_object('fuel', fuel)) then
      perform spend(f.owner_player, jsonb_build_object('fuel', fuel));
      hrs := (f.options ->> 'trip_hours')::numeric;
      t := ts + make_interval(secs => (hrs * 3600)::double precision);
      update fleets set status = 'outbound', cargo = '{}', origin = back, target = f.origin, depart_at = ts, arrive_at = t where id = fid;
      perform schedule(g, t, 'fleet_arrive', fid);
      perform refresh_progress(f.owner_player);
      return;
    end if;
  end if;
  perform dock_ships(g, f.owner_player, back ->> 'kind', (back ->> 'id')::uuid, f.ships);
  delete from fleets where id = fid;
  perform refresh_progress(f.owner_player);
end $$;
