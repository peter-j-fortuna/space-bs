-- Crates, building, rushing, burners, the Steward switch, occupation controls and planets changing hands.

create or replace function open_crates(g uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); c record; total jsonb := '{}'; n int := 0;
begin
  for c in select id, contents from crates where player_id = pl.id and opened_at is null order by day, id loop
    perform open_crate(c.id);
    total := jadd(total, jpos(c.contents)); n := n + 1;
  end loop;
  perform refresh_progress(pl.id);
  return jsonb_build_object('opened', n, 'gain', total);
end $$;

create or replace function build_mult(p planets) returns numeric language sql stable as $$
  select (case when p.combos ? 'think_tank' then rn('combos', 'think_tank', 'effect', 'build_hours') else 1 end)
       * (case when p.wonders >= 2 and not is_off(p, 'w2') then rn('wonder_perks', 'w2', 'build_hours_mult') else 1 end) $$;

create or replace function wonder_discount(p planets) returns numeric language sql stable as $$
  select coalesce(exp(sum(ln((rule('combos', c, 'effect') ->> 'wonder_cost')::numeric))), 1)
  from jsonb_array_elements_text(p.combos) c where rule('combos', c, 'effect') ? 'wonder_cost' $$;

-- The price and hours of anything a planet can build. Used by build() and by get_rules().
create or replace function quote_build(p planets, kind text, key text, qty int, out cost jsonb, out hours numeric, out why text)
language plpgsql stable as $$
declare lv int; cap int := coalesce((p.structures ->> 'capitol')::int, 0); w jsonb; s jsonb; unit jsonb; sy int := lvl(p, 'shipyard'); nd nodes;
begin
  if kind = 'structure' then
    if rule('structures', key) is null then why := 'BAD_INPUT'; return; end if;
    lv := coalesce((p.structures ->> key)::int, 0) + 1;
    if lv > rn('season', 'structure_max') or (key <> 'capitol' and lv > cap) then why := 'CAPPED'; end if;
    cost := price(level_cost(key, lv), p.galaxy_id, p.type);
    hours := level_hours(key, lv) * build_mult(p);
  elsif kind = 'station' then
    s := rule('stations', key);
    if s is null then why := 'BAD_INPUT'; return; end if;
    lv := coalesce((p.stations ->> key)::int, 0) + 1;
    if lv > (s ->> 'max')::int then why := 'CAPPED'; end if;
    cost := price(jmul(s -> 'cost_per_level', lv), p.galaxy_id, p.type);
    hours := (s ->> 'hours_per_level')::numeric * lv * build_mult(p);
  elsif kind = 'wonder' then
    if p.wonders >= 5 then why := 'CAPPED'; return; end if;
    w := rule('wonders') -> p.wonders;
    if lvl(p, 'biodome') < (w ->> 'needs_biodome')::int then why := 'LOCKED'; end if;
    cost := price(w -> 'cost', p.galaxy_id, p.type, wonder_discount(p));
    hours := (w ->> 'hours')::numeric * build_mult(p);
  elsif kind = 'ship' then
    s := rule('ships', key);
    if s is null or qty < 1 or qty > 99 then why := 'BAD_INPUT'; return; end if;
    if sy < (s ->> 'shipyard')::int then why := 'LOCKED'; end if;
    unit := price(s -> 'cost', p.galaxy_id, p.type, case when p.combos ? 'arsenal' then rn('combos', 'arsenal', 'effect', 'ship_cost') else 1 end);
    cost := jmul(unit, qty);
    hours := (s ->> 'hours')::numeric * qty / (1 + rn('queues', 'shipyard_speed_per_level') * sy)
           * (case when p.type = 'forge' then rn('perks', 'forge', 'ship_hours_mult') else 1 end);
  elsif kind = 'kit' then
    if qty < 1 or qty > 9 then why := 'BAD_INPUT'; return; end if;
    if sy < rn('outposts', 'kit_shipyard') then why := 'LOCKED'; end if;
    cost := jmul(price(rule('outposts', 'kit_cost'), p.galaxy_id, p.type), qty);
    hours := rn('outposts', 'kit_hours') * qty;
  elsif kind = 'outpost' then
    select * into nd from nodes where id = key::uuid;
    if nd.id is null or nd.outpost_owner is distinct from p.owner_player then why := 'BAD_TARGET'; return; end if;
    if nd.outpost_level >= 3 then why := 'CAPPED'; return; end if;
    cost := jmul(price(rule('outposts', 'kit_cost'), p.galaxy_id, p.type), (rule('outposts', 'upgrade_cost_mult') ->> nd.outpost_level)::numeric);
    hours := (rule('outposts', 'upgrade_hours') ->> nd.outpost_level)::numeric;
  else
    why := 'BAD_INPUT';
  end if;
end $$;

create or replace function build(planet uuid, kind text, key text, qty int default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p planets; pl players; q record; ts timestamptz; start_ timestamptz; done_ timestamptz; bid uuid; slots int; ukey text; nid uuid;
begin
  select * into p from planets where id = planet;
  if p.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(p.galaxy_id);
  select * into p from planets where id = planet;
  if p.owner_player <> pl.id then raise exception 'BAD_TARGET'; end if;
  qty := coalesce(qty, 1);
  ts := tnow(p.galaxy_id);
  select * into q from quote_build(p, kind, key, qty);
  if q.why is not null then raise exception '%', q.why; end if;
  ukey := case kind when 'wonder' then 'w' || (p.wonders + 1) when 'kit' then 'outpost_kit' when 'outpost' then 'outpost_kit' else key end;
  if not (pl.unlocked ? ukey) then raise exception 'LOCKED'; end if;
  start_ := ts;
  if kind = 'structure' then
    slots := rn('queues', 'structure_slots') + case when coalesce((p.structures ->> 'capitol')::int, 0) >= rn('queues', 'extra_slot_at_capitol') then 1 else 0 end;
    if exists (select 1 from builds b where b.planet_id = planet and b.kind = 'structure' and b.key = build.key) then raise exception 'NO_SLOT'; end if;
    if (select count(*) from builds b where b.planet_id = planet and b.kind = 'structure') >= slots then raise exception 'NO_SLOT'; end if;
  elsif kind in ('station', 'wonder') then
    if exists (select 1 from builds b where b.planet_id = planet and b.kind = build.kind) then raise exception 'NO_SLOT'; end if;
  elsif kind in ('ship', 'kit') then
    select greatest(ts, coalesce(max(b.done_at), ts)) into start_ from builds b where b.planet_id = planet and b.kind in ('ship', 'kit');
  elsif kind = 'outpost' then
    nid := key::uuid;
    if exists (select 1 from builds b where b.node_id = nid) then raise exception 'NO_SLOT'; end if;
  end if;
  perform spend(pl.id, q.cost);
  done_ := start_ + make_interval(secs => (q.hours * 3600)::double precision);
  insert into builds (galaxy_id, planet_id, node_id, player_id, kind, key, qty, paid, start_at, done_at)
    values (p.galaxy_id, case when kind = 'outpost' then null else planet end, nid, pl.id, kind,
            case when kind = 'wonder' then ukey else key end, qty, q.cost, start_, done_)
    returning id into bid;
  perform schedule(p.galaxy_id, done_, 'build_done', bid);
  perform refresh_progress(pl.id);
  return jsonb_build_object('build', bid, 'done_at', done_, 'cost', q.cost);
end $$;

create or replace function on_build_done(bid uuid, due timestamptz) returns void language plpgsql as $$
declare b builds; p planets; label text;
begin
  select * into b from builds where id = bid;
  if b.id is null or b.done_at <> due then return; end if;
  delete from builds where id = bid;
  if b.kind = 'structure' then
    update planets set structures = jsonb_set(structures, array[b.key], to_jsonb(coalesce((structures ->> b.key)::int, 0) + 1)) where id = b.planet_id;
    label := initcap(b.key) || ' upgraded';
  elsif b.kind = 'station' then
    update planets set stations = jsonb_set(stations, array[b.key], to_jsonb(coalesce((stations ->> b.key)::int, 0) + 1)) where id = b.planet_id;
    label := initcap(b.key) || ' expanded';
  elsif b.kind = 'wonder' then
    update planets set wonders = wonders + 1 where id = b.planet_id returning * into p;
    label := 'Wonder ' || p.wonders || ' completed';
    perform news_add(b.galaxy_id, 'wonder', null, 'SOCIETY: ' || p.name || ' unveils Wonder number ' || p.wonders || ' of 5. Neighbours express concern.',
      jsonb_build_object('planet', p.id, 'wonder', p.wonders));
  elsif b.kind = 'ship' then
    select * into p from planets where id = b.planet_id;
    perform dock_ships(b.galaxy_id, b.player_id, 'planet', b.planet_id, jsonb_build_object(b.key, b.qty));
    label := b.qty || ' ' || b.key || ' built';
  elsif b.kind = 'kit' then
    update players set inventory = jsonb_set(inventory, '{kits}', to_jsonb(coalesce((inventory ->> 'kits')::int, 0) + b.qty)) where id = b.player_id;
    label := 'Outpost kit ready';
  elsif b.kind = 'outpost' then
    update nodes set outpost_level = least(3, outpost_level + 1) where id = b.node_id and outpost_owner = b.player_id;
    label := 'Outpost upgraded';
  end if;
  perform news_add(b.galaxy_id, 'build', b.player_id, 'DONE: ' || label || coalesce(' on ' || plname(b.planet_id), '') || '.',
    jsonb_build_object('planet', b.planet_id, 'kind', b.kind, 'key', b.key));
  perform refresh_progress(b.player_id);
end $$;

create or replace function cancel_build(build uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare b builds; pl players; back jsonb;
begin
  select * into b from builds where id = build;
  if b.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(b.galaxy_id);
  select * into b from builds where id = build;
  if b.id is null or b.player_id <> pl.id then raise exception 'BAD_TARGET'; end if;
  back := jmul(b.paid, rn('queues', 'cancel_refund'));
  delete from builds where id = b.id;
  perform earn(pl.id, back);
  return jsonb_build_object('refund', back);
end $$;

create or replace function rush_build(build uuid, use_token boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b builds; pl players; ts timestamptz; hrs int; cost jsonb;
begin
  select * into b from builds where id = build;
  if b.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(b.galaxy_id);
  select * into b from builds where id = build;
  if b.id is null or b.player_id <> pl.id then raise exception 'BAD_TARGET'; end if;
  ts := tnow(b.galaxy_id);
  hrs := greatest(1, ceil(extract(epoch from (b.done_at - ts)) / 3600.0 - 1e-9))::int;
  if use_token then
    if b.kind = 'wonder' or hrs > rn('rush', 'token_max_hours') then raise exception 'LOCKED'; end if;
    if coalesce((pl.inventory ->> 'tokens')::int, 0) < 1 then raise exception 'INSUFFICIENT'; end if;
    update players set inventory = jsonb_set(inventory, '{tokens}', to_jsonb((inventory ->> 'tokens')::int - 1)) where id = pl.id;
    cost := '{"token":1}';
  else
    cost := jsonb_build_object('bux', hrs * rn('rush', 'bux_per_hour_per_tier') * tier(pl.id));
    perform spend(pl.id, cost);
  end if;
  update builds set done_at = ts where id = b.id;
  perform stat_add(pl.id, 'rushes');
  perform on_build_done(b.id, ts);
  return jsonb_build_object('cost', cost);
end $$;

create or replace function quote_burner(p planets, core text, out cost jsonb, out lv int) language plpgsql stable as $$
declare c jsonb;
begin
  lv := coalesce((p.burners -> core ->> 'level')::int, 0) + 1;
  if lv > 3 then cost := null; return; end if;
  c := rule('burners', 'levels') -> (lv - 1) -> 'cost';
  cost := price((c - 'core') || jsonb_build_object(core, c -> 'core'), p.galaxy_id, p.type);
end $$;

create or replace function buy_burner(planet uuid, core text) returns jsonb language plpgsql security definer set search_path = public as $$
declare p planets; pl players; q record; b jsonb; lvn jsonb;
begin
  select * into p from planets where id = planet;
  if p.id is null or core not in ('ember', 'brine', 'spore') then raise exception 'BAD_TARGET'; end if;
  pl := _enter(p.galaxy_id);
  select * into p from planets where id = planet;
  if p.owner_player <> pl.id then raise exception 'BAD_TARGET'; end if;
  select * into q from quote_burner(p, core);
  if q.cost is null then raise exception 'CAPPED'; end if;
  b := p.burners -> core;
  lvn := rule('burners', 'levels') -> (q.lv - 1);
  if not (pl.unlocked ? ('burner_' || q.lv)) or coalesce((p.structures ->> 'capitol')::int, 0) < (lvn ->> 'capitol')::int then raise exception 'LOCKED'; end if;
  if q.lv = 1 and coalesce((pl.stats ->> ('held_' || core))::numeric, 0) < rn('unlocks', 'hidden', 'burner_1', 'per_core', 'held') then raise exception 'LOCKED'; end if;
  if q.lv > 1 and (b ->> 'drops')::int < (lvn ->> 'lit_drops_needed')::int then raise exception 'TOO_EARLY'; end if;
  perform spend(pl.id, q.cost);
  update planets set burners = jsonb_set(burners, array[core], jsonb_build_object('level', q.lv, 'lit', true, 'drops', 0)) where id = planet;
  perform refresh_progress(pl.id);
  return jsonb_build_object('level', q.lv, 'cost', q.cost);
end $$;

create or replace function set_burner(planet uuid, core text, lit boolean) returns void language plpgsql security definer set search_path = public as $$
declare p planets; pl players;
begin
  select * into p from planets where id = planet;
  if p.id is null or core not in ('ember', 'brine', 'spore') then raise exception 'BAD_TARGET'; end if;
  pl := _enter(p.galaxy_id);
  select * into p from planets where id = planet;
  if p.owner_player <> pl.id or coalesce((p.burners -> core ->> 'level')::int, 0) < 1 then raise exception 'BAD_TARGET'; end if;
  update planets set burners = jsonb_set(burners, array[core, 'lit'], to_jsonb(coalesce(lit, false))) where id = planet;
  perform refresh_progress(pl.id);
end $$;

create or replace function set_steward(g uuid, on_ boolean) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g);
begin
  update players set steward_on = coalesce(on_, true) where id = pl.id;
end $$;

-- planets changing hands -----------------------------------------------------------

create or replace function make_exile(plid uuid) returns void language plpgsql as $$
declare pl players; o record; f record; g uuid;
begin
  select * into pl from players where id = plid;
  g := pl.galaxy_id;
  update players set status = 'exile', spite = rn('exile', 'spite_per_day')::int, utopia_count = 0, hegemony_count = 0, hegemony_need = null where id = plid;
  for o in select id from offers where maker_player = plid and status = 'open' loop
    perform close_offer(o.id, 'cancelled');
  end loop;
  for f in select * from fleets where owner_player = plid and status = 'docked' and loc_kind = 'planet' loop
    perform dock_ships(g, plid, 'exchange', null, f.ships);
    delete from fleets where id = f.id;
  end loop;
  perform dock_ships(g, plid, 'exchange', null, jsonb_build_object('corsair', rn('exile', 'corsair', 'base_cap')));
  perform news_add(g, 'exile', null, 'EXILE: ' || pl.handle || ' has no planet left. They have opinions, pirates and time.', jsonb_build_object('player', plid));
end $$;

create or replace function transfer_planet(pid uuid, new_owner uuid, reason text) returns void language plpgsql as $$
declare p planets; old uuid; ts timestamptz; off jsonb := '{}'; i int; f record; home uuid;
begin
  select * into p from planets where id = pid;
  old := p.owner_player; ts := tnow(p.galaxy_id);
  if old = new_owner then return; end if;
  if reason = 'conquest' then
    for i in 1 .. p.wonders loop off := off || jsonb_build_object('w' || i, ts + interval '48 hours'); end loop;
  end if;
  update planets set owner_player = new_owner, combos = '[]', offline = offline || off,
    unrest = case when new_owner <> founder_player then rn('occupation', 'unrest_start')::int else 0 end,
    burners = (select jsonb_object_agg(key, jsonb_set(value, '{lit}', 'false')) from jsonb_each(burners))
    where id = pid;
  delete from builds where planet_id = pid;
  delete from effects where target_id = pid and key in ('pacified');
  -- the old owner's ships still docked here go home, or to the Exchange
  for f in select * from fleets where owner_player = old and status = 'docked' and loc_kind = 'planet' and loc_id = pid loop
    select id into home from planets where owner_player = old and id <> pid order by founded_day limit 1;
    perform dock_ships(p.galaxy_id, old, case when home is null then 'exchange' else 'planet' end, home, f.ships);
    delete from fleets where id = f.id;
  end loop;
  if not exists (select 1 from planets where owner_player = old) then perform make_exile(old); end if;
  update players set status = 'active' where id = new_owner and status = 'exile';
  perform refresh_progress(new_owner);
end $$;

create or replace function pacify(planet uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p planets; pl players; cost jsonb;
begin
  select * into p from planets where id = planet;
  if p.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(p.galaxy_id);
  select * into p from planets where id = planet;
  if p.owner_player <> pl.id or p.founder_player = pl.id then raise exception 'BAD_TARGET'; end if;
  if eff_has(p.galaxy_id, p.id, 'pacified') then raise exception 'TOO_EARLY'; end if;
  cost := price(jmul(rule('occupation', 'pacify_cost_per_tier'), tier(pl.id)), p.galaxy_id, p.type);
  perform spend(pl.id, cost);
  update planets set unrest = greatest(0, unrest - rn('occupation', 'pacify_unrest')::int) where id = planet;
  perform add_effect(p.galaxy_id, 'planet', p.id, 'pacified', 'true', pl.id, tnow(p.galaxy_id) + interval '24 hours');
  return jsonb_build_object('cost', cost);
end $$;

create or replace function release_planet(planet uuid) returns void language plpgsql security definer set search_path = public as $$
declare p planets; pl players;
begin
  select * into p from planets where id = planet;
  if p.id is null then raise exception 'BAD_TARGET'; end if;
  pl := _enter(p.galaxy_id);
  select * into p from planets where id = planet;
  if p.owner_player <> pl.id or p.founder_player = pl.id then raise exception 'BAD_TARGET'; end if;
  perform news_add(p.galaxy_id, 'release', null, 'DIPLOMACY: ' || pl.handle || ' hands ' || p.name || ' back to ' || pname(p.founder_player) || '. Motives unclear.',
    jsonb_build_object('planet', p.id));
  perform transfer_planet(p.id, p.founder_player, 'release');
end $$;
