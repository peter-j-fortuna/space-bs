-- Shared helpers. None of these is callable by clients (see 99_grants.sql).

create or replace function rule(variadic path text[]) returns jsonb language sql stable as
$$ select data #> path from rules where id = 1 $$;

create or replace function rn(variadic path text[]) returns numeric language sql stable as
$$ select (data #>> path)::numeric from rules where id = 1 $$;

create or replace function game_now(g uuid) returns timestamptz language sql stable as
$$ select now() + time_offset from galaxies where id = g $$;

-- The present, as game logic sees it: the due time of the timeline row being handled, else game_now.
create or replace function tnow(g uuid) returns timestamptz language plpgsql stable as $$
declare s text := current_setting('sbs.now', true);
begin
  if s is not null and s <> '' then return s::timestamptz; end if;
  return game_now(g);
end $$;

create or replace function rnd(seed text, key text) returns double precision language sql immutable as
$$ select ('x' || substr(md5(seed || ':' || key), 1, 8))::bit(32)::bigint / 4294967296.0 $$;

create or replace function dist(x1 numeric, y1 numeric, x2 numeric, y2 numeric) returns numeric language sql immutable as
$$ select sqrt((x1 - x2) * (x1 - x2) + (y1 - y2) * (y1 - y2)) $$;

-- jsonb number maps ------------------------------------------------------------

create or replace function jadd(a jsonb, b jsonb, sign numeric default 1) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
    select k, sum(v) as v from (
      select key as k, value::numeric as v from jsonb_each_text(coalesce(a, '{}'::jsonb))
      union all
      select key, value::numeric * sign from jsonb_each_text(coalesce(b, '{}'::jsonb))) s
    group by k) t $$;

create or replace function jmul(a jsonb, m numeric) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, floor(value::numeric * m + 1e-9)), '{}'::jsonb) from jsonb_each_text(coalesce(a, '{}'::jsonb)) $$;

create or replace function jpos(a jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, value::numeric), '{}'::jsonb) from jsonb_each_text(coalesce(a, '{}'::jsonb)) where value::numeric > 0 $$;

create or replace function jsum(a jsonb) returns numeric language sql immutable as $$
  select coalesce(sum(value::numeric), 0) from jsonb_each_text(coalesce(a, '{}'::jsonb)) $$;

create or replace function vu(a jsonb) returns numeric language sql stable as $$
  select coalesce(sum(value::numeric * coalesce(rn('value_units', key), 0)), 0) from jsonb_each_text(coalesce(a, '{}'::jsonb)) $$;

create or replace function jarr_has(a jsonb, v text) returns boolean language sql immutable as
$$ select coalesce(a, '[]'::jsonb) ? v $$;

-- identity --------------------------------------------------------------------

create or replace function _profile() returns uuid language plpgsql stable as $$
declare pid uuid;
begin
  select profile_id into pid from identities where user_id = auth.uid();
  if pid is null then raise exception 'NOT_SIGNED_IN'; end if;
  return pid;
end $$;

create or replace function _rate(who uuid, k text, max_n int, win interval) returns void language plpgsql as $$
begin
  if (select count(*) from attempts where attempts.who = _rate.who and kind = k and at > clock_timestamp() - win) >= max_n then
    raise exception 'RATE_LIMITED';
  end if;
  insert into attempts (who, kind, at) values (who, k, clock_timestamp());
end $$;

-- Resolves the caller's player in a galaxy, advances the world, and returns the fresh row.
create or replace function _enter(g uuid, mutate boolean default true) returns players language plpgsql as $$
declare pl players; st text;
begin
  select * into pl from players where galaxy_id = g and profile_id = _profile();
  if pl.id is null then raise exception 'NOT_A_PLAYER'; end if;
  if tick(g) then raise exception 'CATCHING_UP'; end if;
  select status into st from galaxies where id = g;
  if mutate and st = 'ended' then raise exception 'GALAXY_ENDED'; end if;
  if mutate and st = 'lobby' then raise exception 'TOO_EARLY'; end if;
  update players set last_seen_at = game_now(g) where id = pl.id returning * into pl;
  return pl;
end $$;

-- money -----------------------------------------------------------------------

create or replace function can_pay(pid uuid, cost jsonb) returns boolean language sql stable as $$
  select not exists (select 1 from jsonb_each_text(coalesce(cost, '{}'::jsonb)) c
                     where coalesce((p.stock ->> c.key)::numeric, 0) < c.value::numeric)
  from players p where p.id = pid $$;

create or replace function spend(pid uuid, cost jsonb) returns void language plpgsql as $$
begin
  if not can_pay(pid, cost) then raise exception 'INSUFFICIENT'; end if;
  update players set stock = jadd(stock, cost, -1) where id = pid;
end $$;

create or replace function earn(pid uuid, gain jsonb) returns void language plpgsql as $$
declare k text;
begin
  if gain is null or gain = '{}'::jsonb then return; end if;
  update players set stock = jadd(stock, gain) where id = pid;
  for k in select jsonb_object_keys(gain) loop
    update players set stats = jsonb_set(stats, array['held_' || k],
      to_jsonb(greatest(coalesce((stats ->> ('held_' || k))::numeric, 0), (stock ->> k)::numeric))) where id = pid;
  end loop;
end $$;

create or replace function stat_add(pid uuid, k text, n numeric default 1) returns void language sql as $$
  update players set stats = jsonb_set(stats, array[k], to_jsonb(coalesce((stats ->> k)::numeric, 0) + n)) where id = pid $$;

create or replace function stat_max(pid uuid, k text, v numeric) returns void language sql as $$
  update players set stats = jsonb_set(stats, array[k], to_jsonb(greatest(coalesce((stats ->> k)::numeric, 0), v))) where id = pid $$;

-- Resolves own/left/right through a planet type, applies a discount (never to Relics) and the galaxy's core multipliers.
create or replace function price(cost jsonb, g uuid, ptype text, discount numeric default 1) returns jsonb language plpgsql stable as $$
declare res jsonb := '{}'; k text; v numeric; cm jsonb; t jsonb; kk text; n numeric;
begin
  select core_mult into cm from galaxies where id = g;
  t := rule('types', ptype);
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(cost, '{}'::jsonb)) loop
    kk := case k when 'own' then t ->> 'core' when 'left' then t ->> 'left' when 'right' then t ->> 'right' else k end;
    n := v;
    if kk <> 'relic' then n := n * discount; end if;
    if kk in ('ember', 'brine', 'spore') then n := ceil(n * (cm ->> kk)::numeric - 1e-9); else n := ceil(n - 1e-9); end if;
    if n > 0 then res := jsonb_set(res, array[kk], to_jsonb(coalesce((res ->> kk)::numeric, 0) + n)); end if;
  end loop;
  return res;
end $$;

create or replace function round5(x numeric) returns numeric language sql immutable as
$$ select case when x >= 10 then 5 * round(x / 5.0) else ceil(x - 1e-9) end $$;

-- Raw cost of a structure level, still in own/left/right terms.
create or replace function level_cost(skey text, lv int) returns jsonb language sql stable as $$
  select coalesce(jsonb_object_agg(c.key, round5(c.value::numeric * power(rn('structures', skey, 'growth'), lv - 1))), '{}'::jsonb)
  from jsonb_each_text(rule('structures', skey, 'cost')) c
  where lv >= coalesce(rn('structures', skey, 'from', c.key), 1) $$;

create or replace function level_hours(skey text, lv int) returns numeric language sql stable as
$$ select rn('structures', skey, 'hours') * power(rn('queues', 'hours_growth'), lv - 1) $$;

create or replace function yield_at(skey text, lv numeric) returns numeric language sql stable as
$$ select case when lv <= 0 then 0 else rn('structures', skey, 'yield', 'a') * lv + rn('structures', skey, 'yield', 'b') * lv * lv end $$;

-- news and effects ---------------------------------------------------------------

create or replace function news_add(g uuid, k text, aud uuid, head text, d jsonb default null) returns void language sql as $$
  insert into news (galaxy_id, at, day, kind, audience, headline, data)
  select g, tnow(g), day, k, aud, head, d from galaxies where id = g $$;

create or replace function add_effect(g uuid, tkind text, tid uuid, k text, v jsonb, src uuid, exp timestamptz, drops int default null)
returns void language sql as $$
  insert into effects (galaxy_id, target_kind, target_id, key, value, source_player, expires_at, drops_left)
  values (g, tkind, tid, k, v, src, exp, drops) $$;

create or replace function eff_sum(g uuid, tid uuid, k text) returns numeric language sql stable as $$
  select coalesce(sum((value #>> '{}')::numeric), 0) from effects
  where galaxy_id = g and target_id = tid and key = k and (expires_at is null or expires_at > tnow(g)) $$;

create or replace function eff_has(g uuid, tid uuid, k text) returns boolean language sql stable as $$
  select exists (select 1 from effects where galaxy_id = g and target_id = tid and key = k
                 and (expires_at is null or expires_at > tnow(g))) $$;

create or replace function pname(pid uuid) returns text language sql stable as $$ select handle from players where id = pid $$;
create or replace function plname(pid uuid) returns text language sql stable as $$ select name from planets where id = pid $$;

-- planets ------------------------------------------------------------------------

create or replace function is_off(p planets, k text) returns boolean language sql stable as
$$ select (p.offline ->> k) is not null and (p.offline ->> k)::timestamptz > tnow(p.galaxy_id) $$;

-- Effective structure level: 0 while the structure is knocked offline.
create or replace function lvl(p planets, k text) returns int language sql stable as
$$ select case when is_off(p, k) then 0 else coalesce((p.structures ->> k)::int, 0) end $$;

create or replace function st_lvl(p planets, k text) returns int language sql stable as
$$ select case when is_off(p, k) then 0 else coalesce((p.stations ->> k)::int, 0) end $$;

create or replace function wonders_online(p planets) returns int language sql stable as
$$ select count(*)::int from generate_series(1, p.wonders) i where not is_off(p, 'w' || i) $$;

create or replace function has_combo(pid uuid, k text) returns boolean language sql stable as
$$ select coalesce((select combos ? k from planets where id = pid), false) $$;

create or replace function tier(pid uuid) returns int language plpgsql stable as $$
declare pl players; c int;
begin
  select * into pl from players where id = pid;
  if pl.status = 'exile' then return 1; end if;
  select (structures ->> 'capitol')::int into c from planets where id = pl.home_planet and owner_player = pid;
  if c is null then select max((structures ->> 'capitol')::int) into c from planets where owner_player = pid; end if;
  return greatest(1, ceil(coalesce(c, 1) / rn('tier', 'capitol_levels_per_tier'))::int);
end $$;

create or replace function world_peace(pid uuid) returns boolean language plpgsql stable as $$
declare g uuid; ts timestamptz; others int; ok int;
begin
  select galaxy_id into g from players where id = pid;
  ts := tnow(g);
  if exists (select 1 from embargoes where from_player = pid or to_player = pid) then return false; end if;
  select count(*) into others from players o where o.galaxy_id = g and o.id <> pid
    and exists (select 1 from planets where owner_player = o.id);
  if others = 0 then return false; end if;
  select count(*) into ok from players o where o.galaxy_id = g and o.id <> pid
    and exists (select 1 from planets where owner_player = o.id)
    and exists (select 1 from pacts where from_player = pid and to_player = o.id and until > ts)
    and exists (select 1 from pacts where from_player = o.id and to_player = pid and until > ts);
  return ok = others;
end $$;

-- One evaluator for unlocks, combos and the tutorial. With a planet it reads that planet; without, the player's best.
create or replace function req_met(req jsonb, plid uuid, pid uuid) returns boolean language plpgsql stable as $$
declare k text; v jsonb; pl players; p planets; n numeric; have numeric;
begin
  if req is null then return false; end if;
  select * into pl from players where id = plid;
  if pid is not null then select * into p from planets where id = pid; end if;
  for k, v in select key, value from jsonb_each(req) loop
    if k in ('pacts_with_all', 'no_embargo') then
      if not world_peace(plid) then return false; end if;
      continue;
    end if;
    n := (v #>> '{}')::numeric;
    if k like 'stat\_%' then have := coalesce((pl.stats ->> substr(k, 6))::numeric, 0);
    elsif k like 'held\_%' then have := coalesce((pl.stats ->> k)::numeric, 0);
    elsif k like 'station\_%' then
      if pid is not null then have := st_lvl(p, substr(k, 9));
      else select coalesce(max((stations ->> substr(k, 9))::numeric), 0) into have from planets where owner_player = plid; end if;
    elsif k = 'stock_each_core' then
      have := least((pl.stock ->> 'ember')::numeric, (pl.stock ->> 'brine')::numeric, (pl.stock ->> 'spore')::numeric);
    elsif k = 'harmony' then have := case when pid is null then 0 else harmony(pid) end;
    elsif k = 'wonders_built' then
      if pid is not null then have := p.wonders; else select coalesce(max(wonders), 0) into have from planets where owner_player = plid; end if;
    elsif k = 'types_owned' then select count(distinct type) into have from planets where owner_player = plid;
    elsif k = 'burners_min' then
      if pid is null then have := 0;
      else select coalesce(min(case when (b.value ->> 'lit')::boolean then (b.value ->> 'level')::numeric else 0 end), 0) into have
           from jsonb_each(p.burners) b;
      end if;
    else
      if pid is not null then have := lvl(p, k);
      else select coalesce(max((structures ->> k)::numeric), 0) into have from planets where owner_player = plid; end if;
    end if;
    if have < n then return false; end if;
  end loop;
  return true;
end $$;

create or replace function harmony(pid uuid) returns int language plpgsql stable as $$
declare p planets; h numeric; g uuid; raids numeric;
begin
  select * into p from planets where id = pid;
  g := p.galaxy_id;
  h := rn('harmony', 'base') + rn('harmony', 'per_biodome_level') * lvl(p, 'biodome') + rn('harmony', 'per_wonder') * wonders_online(p);
  if p.type = 'bloom' then h := h + rn('perks', 'bloom', 'harmony'); end if;
  if req_met(rule('combos', 'soft_power', 'req'), p.owner_player, pid) then h := h + rn('combos', 'soft_power', 'effect', 'harmony'); end if;
  if world_peace(p.owner_player) then h := h + rn('combos', 'world_peace', 'effect', 'harmony'); end if;
  h := h + rn('embargo', 'harmony') * (select count(*) from embargoes where from_player = p.owner_player);
  h := h + rn('occupation', 'harmony_per_occupied') * (select count(*) from planets where owner_player = p.owner_player and founder_player <> owner_player);
  if eff_has(g, p.owner_player, 'invader') then h := h + rn('occupation', 'invade_harmony'); end if;
  select least(count(*), rn('raid', 'max_stack')) into raids from effects
    where galaxy_id = g and target_id = pid and key = 'raided' and expires_at > tnow(g);
  h := h - raids * rn('raid', 'harmony_penalty') * (case when p.wonders >= 4 and not is_off(p, 'w4') then rn('wonder_perks', 'w4', 'raid_harmony_penalty_mult') else 1 end);
  if p.founder_player <> p.owner_player then h := h - p.unrest / rn('occupation', 'occupied_harmony_unrest_div'); end if;
  h := h + eff_sum(g, pid, 'harmony') + eff_sum(g, p.owner_player, 'harmony');
  return greatest(0, least(100, floor(h)))::int;
end $$;

create or replace function planet_combos(pid uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(c.key), '[]'::jsonb)
  from planets p, jsonb_each(rule('combos')) c
  where p.id = pid and req_met(c.value -> 'req', p.owner_player, pid) $$;

-- Updates combos, discoveries, unlocks and the tutorial for one player.
create or replace function refresh_progress(plid uuid) returns void language plpgsql as $$
declare pl players; p record; c text; k text; v jsonb; ok boolean; cmb jsonb; t record;
begin
  select * into pl from players where id = plid;
  if pl.id is null or pl.status = 'lobby' then return; end if;
  for p in select id, name from planets where owner_player = plid loop
    cmb := planet_combos(p.id);
    update planets set combos = cmb where id = p.id and combos <> cmb;
    for c in select jsonb_array_elements_text(cmb) loop
      if not (pl.combos_seen ? c) then
        pl.combos_seen := pl.combos_seen || to_jsonb(c);
        perform news_add(pl.galaxy_id, 'combo', plid, 'COMBO DISCOVERED on ' || p.name, jsonb_build_object('combo', c, 'planet', p.id));
      end if;
    end loop;
  end loop;
  for k, v in select key, value from jsonb_each(rule('unlocks', 'hidden')) loop
    if pl.unlocked ? k then continue; end if;
    if v ? 'req_any' then
      select coalesce(bool_or(req_met(a.value, plid, null)), false) into ok from jsonb_array_elements(v -> 'req_any') a;
    else
      ok := req_met(v -> 'req', plid, null);
    end if;
    if ok then
      pl.unlocked := pl.unlocked || to_jsonb(k);
      perform news_add(pl.galaxy_id, 'unlock', plid, 'CATALOG: something new is available.', jsonb_build_object('item', k));
    end if;
  end loop;
  update players set combos_seen = pl.combos_seen, unlocked = pl.unlocked where id = plid;
  -- the first-session checklist: 20 Bux an item
  for t in select * from (values
      ('crate', 'stat_crates_opened', 1), ('capitol', 'capitol', 2), ('hauler', 'stat_fleets_launched', 1),
      ('offer', 'stat_offers_posted', 1), ('gift', 'stat_gifts_sent', 1)) x(name, key, need) loop
    if not (pl.tutorial ? t.name) and req_met(jsonb_build_object(t.key, t.need), plid, null) then
      update players set tutorial = tutorial || jsonb_build_object(t.name, true) where id = plid;
      perform earn(plid, '{"bux":20}');
    end if;
  end loop;
end $$;

-- map ----------------------------------------------------------------------------

create or replace function loc_xy(k text, i uuid, out x numeric, out y numeric) language plpgsql stable as $$
begin
  if k = 'planet' then select p.x, p.y into x, y from planets p where p.id = i;
  elsif k = 'node' then select n.x, n.y into x, y from nodes n where n.id = i;
  else x := 0; y := 0; end if;
end $$;

-- Recomputes which sites are active, every node's rate, and the core multipliers. Called at start and at each founding.
create or replace function recompute_map(g uuid) returns void language plpgsql as $$
declare n int; nt int; k text; r jsonb; cnt int; cm jsonb := '{}';
begin
  select count(*) into n from planets where galaxy_id = g;
  update nodes nd set active = exists (
      select 1 from planets p, jsonb_array_elements_text(rule('map', 'sites') -> nd.site -> 'seats') s
      where p.galaxy_id = g and p.seat = s::int)
    where nd.galaxy_id = g and nd.kind <> 'belt';
  update nodes set active = true, rate = jsonb_build_object('ore', rn('map', 'per_player_rates', 'belt', 'rate'))
    where galaxy_id = g and kind = 'belt';
  for k in select unnest(array['frontier_ore', 'frontier_gas', 'derelict']) loop
    select count(*) into cnt from nodes where galaxy_id = g and kind = k and active;
    r := rule('map', 'per_player_rates', k);
    if cnt > 0 then
      update nodes set rate = jsonb_build_object(r ->> 'res', (r ->> 'rate')::numeric * n / cnt)
          || case when r ? 'bux' then jsonb_build_object('bux', (r ->> 'bux')::numeric * n / cnt) else '{}'::jsonb end
        where galaxy_id = g and kind = k and active;
    end if;
    update nodes set rate = '{}' where galaxy_id = g and kind = k and not active;
  end loop;
  for k in select jsonb_object_keys(rule('types')) loop
    select count(*) into nt from planets where galaxy_id = g and type = k;
    cm := cm || jsonb_build_object(rule('types', k) ->> 'core', round(3.0 * nt / greatest(n, 1), 4));
  end loop;
  update galaxies set core_mult = cm where id = g;
end $$;
