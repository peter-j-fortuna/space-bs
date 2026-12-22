-- Identity, lobby, founding planets, starting a season, joining one in progress.

create or replace function ping() returns timestamptz language sql stable security definer set search_path = public as
$$ select now() $$;

create or replace function whoami() returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pid uuid; pr profiles;
begin
  if uid is null then raise exception 'NOT_SIGNED_IN'; end if;
  select profile_id into pid from identities where user_id = uid;
  if pid is null then
    insert into profiles (handle, commander_key)
      values ('Cmdr-' || upper(substr(md5(uid::text), 1, 4)), upper(substr(md5(gen_random_uuid()::text || uid::text), 1, 12)))
      returning id into pid;
    insert into identities (user_id, profile_id) values (uid, pid);
  end if;
  select * into pr from profiles where id = pid;
  return jsonb_build_object('profile', pr.id, 'handle', pr.handle, 'commander_key', pr.commander_key);
end $$;

create or replace function set_handle(h text) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile();
begin
  h := btrim(h);
  if h is null or length(h) < 2 or length(h) > 16 then raise exception 'BAD_INPUT'; end if;
  update profiles set handle = h where id = pid;
  -- The new name follows the commander into every lobby and every season still running; finished seasons keep the old one.
  update players set handle = h where profile_id = pid and galaxy_id in (select id from galaxies where status <> 'ended');
  return jsonb_build_object('handle', h);
end $$;

-- A wrong key returns ok=false instead of raising, so the attempt is recorded.
create or replace function link_device(key text) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pid uuid;
begin
  if uid is null then raise exception 'NOT_SIGNED_IN'; end if;
  if (select count(*) from attempts where who = uid and kind = 'key' and at > clock_timestamp() - interval '1 hour')
     >= rn('limits', 'key_attempts_per_hour') then raise exception 'RATE_LIMITED'; end if;
  select id into pid from profiles where commander_key = upper(replace(btrim(key), '-', ''));
  if pid is null then
    insert into attempts (who, kind, at) values (uid, 'key', clock_timestamp());
    return jsonb_build_object('ok', false);
  end if;
  insert into identities (user_id, profile_id) values (uid, pid)
    on conflict (user_id) do update set profile_id = excluded.profile_id;
  return jsonb_build_object('ok', true);
end $$;

-- map template -------------------------------------------------------------------

create or replace function map_xy(g uuid, bx numeric, by_ numeric, out x numeric, out y numeric) language plpgsql stable as $$
declare a double precision;
begin
  select rnd(seed, 'rotation') * 2 * pi() into a from galaxies where id = g;
  x := round((bx * cos(a) - by_ * sin(a))::numeric, 2);
  y := round((bx * sin(a) + by_ * cos(a))::numeric, 2);
end $$;

create or replace function militia_cap(p planets, d int) returns numeric language plpgsql stable as $$
declare c numeric; crates int := 0; lead uuid;
begin
  c := rn('defense', 'militia_base') + rn('defense', 'militia_per_day') * d + rn('defense', 'militia_per_day_sq') * d * d;
  if exists (select 1 from players where id = p.owner_player and home_planet = p.id) then
    select count(*) into crates from crates where player_id = p.owner_player and opened_at is null;
  end if;
  c := c * (1 + rn('defense', 'banked_crate_bonus') * crates);
  if (select edict ->> 'active' from galaxies where id = p.galaxy_id) = 'meteor_shower' then
    select id into lead from players where galaxy_id = p.galaxy_id and status = 'active' order by prestige desc, id limit 1;
    if lead = p.owner_player then c := c * rn('edicts', 'list', 'meteor_shower', 'leader_militia_mult'); end if;
  end if;
  return c;
end $$;

create or replace function garrison_cap(p planets, d int) returns numeric language plpgsql stable as $$
declare c numeric; crates int := 0;
begin
  c := rn('defense', 'garrison_base') + rn('defense', 'garrison_per_day') * d + rn('defense', 'garrison_per_day_sq') * d * d
     + rn('defense', 'garrison_per_barracks') * lvl(p, 'barracks');
  if p.type = 'bloom' then c := c * rn('perks', 'bloom', 'garrison_mult'); end if;
  if exists (select 1 from players where id = p.owner_player and home_planet = p.id) then
    select count(*) into crates from crates where player_id = p.owner_player and opened_at is null;
  end if;
  return c * (1 + rn('defense', 'banked_crate_bonus') * crates);
end $$;

-- Creates a planet on a seat for a player, with the starting kit.
create or replace function _found(g uuid, plid uuid, seat_no int, ptype text, pname_ text) returns uuid language plpgsql as $$
declare pid uuid; sx numeric; sy numeric; bx numeric; by_ numeric; s jsonb; d int; core text; kit jsonb; len numeric; p planets;
begin
  s := rule('map', 'seats') -> seat_no;
  if s is null or exists (select 1 from planets where galaxy_id = g and seat = seat_no) then raise exception 'BAD_INPUT'; end if;
  select day into d from galaxies where id = g;
  d := greatest(d, 1);
  select x, y into sx, sy from map_xy(g, (s ->> 0)::numeric, (s ->> 1)::numeric);
  core := rule('types', ptype) ->> 'core';
  insert into planets (galaxy_id, name, type, founder_player, owner_player, seat, founded_day, x, y, structures, burners)
    values (g, pname_, ptype, plid, plid, seat_no, d, sx, sy, rule('start', 'structures'),
      '{"ember":{"level":0,"lit":false,"drops":0},"brine":{"level":0,"lit":false,"drops":0},"spore":{"level":0,"lit":false,"drops":0}}')
    returning id into pid;
  select * into p from planets where id = pid;
  update planets set militia = militia_cap(p, d), garrison = garrison_cap(p, d) where id = pid;
  len := greatest(sqrt(sx * sx + sy * sy), 1);
  bx := round(sx + sx / len * rn('map', 'belt_offset'), 2);
  by_ := round(sy + sy / len * rn('map', 'belt_offset'), 2);
  insert into nodes (galaxy_id, kind, planet_id, x, y, active) values (g, 'belt', pid, bx, by_, true);
  kit := (rule('start', 'resources') - 'core') || jsonb_build_object(core, rn('start', 'resources', 'core'));
  update players set status = 'active', home_planet = pid, joined_day = d, pick = null,
    unlocked = rule('unlocks', 'starter') where id = plid;
  perform earn(plid, kit);
  insert into fleets (galaxy_id, owner_player, ships, status, loc_kind, loc_id)
    values (g, plid, rule('start', 'ships'), 'docked', 'planet', pid);
  perform recompute_map(g);
  return pid;
end $$;

create or replace function _name_ok(g uuid, n text, me uuid) returns boolean language sql stable as $$
  select length(btrim(n)) between rn('limits', 'planet_name_chars', '0') and rn('limits', 'planet_name_chars', '1')
    and not exists (select 1 from planets where galaxy_id = g and lower(name) = lower(btrim(n)))
    and not exists (select 1 from players where galaxy_id = g and id is distinct from me and lower(pick ->> 'name') = lower(btrim(n))) $$;

create or replace function _catchup(g uuid, d int) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'crate', (select jsonb_object_agg(b.key, floor(b.value::numeric * s.f * rn('newcomer', 'catchup_share_of_missed_base')))
              from jsonb_each_text(rule('drop', 'base')) b),
    'tokens', least(rn('rush', 'max_tokens'), floor((d - 1) / rn('newcomer', 'days_missed_per_rush_token'))))
  from (select coalesce(sum(1 + rn('drop', 'growth_per_day') * (i - 1)), 0) as f from generate_series(1, d - 1) i) s $$;

create or replace function create_galaxy(name text, sandbox boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); g uuid; code text; h text;
begin
  name := btrim(name);
  if name is null or length(name) < 2 or length(name) > 24 then raise exception 'BAD_INPUT'; end if;
  if (select count(*) from galaxies where host_profile = pid and status <> 'ended') >= rn('limits', 'open_galaxies_per_profile') then
    raise exception 'RATE_LIMITED'; end if;
  loop
    code := upper(substr(translate(md5(gen_random_uuid()::text), '01', 'XY'), 1, 6));
    exit when not exists (select 1 from galaxies where join_code = code);
  end loop;
  insert into galaxies (name, join_code, host_profile, sandbox, seed)
    values (name, code, pid, coalesce(sandbox, false), md5(gen_random_uuid()::text)) returning id into g;
  select handle into h from profiles where id = pid;
  insert into players (galaxy_id, profile_id, handle) values (g, pid, h);
  return jsonb_build_object('galaxy', g, 'code', code);
end $$;

create or replace function join_galaxy(code text) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies; h text; mine boolean;
begin
  select * into gx from galaxies where join_code = upper(btrim(code));
  if gx.id is null then raise exception 'BAD_TARGET'; end if;
  mine := exists (select 1 from players where galaxy_id = gx.id and profile_id = pid);
  if gx.status = 'lobby' and not mine then
    if (select count(*) from players where galaxy_id = gx.id) >= rn('limits', 'players', '1') then raise exception 'CAPPED'; end if;
    select handle into h from profiles where id = pid;
    insert into players (galaxy_id, profile_id, handle) values (gx.id, pid, h);
    mine := true;
  end if;
  return jsonb_build_object('galaxy', gx.id, 'status', gx.status, 'member', mine);
end $$;

-- The host closes a galaxy. A lobby is removed outright; a running season ends at once, on today's Prestige.
create or replace function end_galaxy(g uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies;
begin
  select * into gx from galaxies where id = g for update;
  if gx.id is null or gx.host_profile <> pid then raise exception 'BAD_TARGET'; end if;
  if gx.status = 'lobby' then
    delete from players where galaxy_id = g;
    delete from galaxies where id = g;
    return jsonb_build_object('removed', true);
  elsif gx.status = 'active' then
    perform tick(g);
    perform end_season(g, null, 'host');
    return jsonb_build_object('ended', true);
  end if;
  raise exception 'GALAXY_ENDED';
end $$;

create or replace function leave_lobby(g uuid) returns void language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile();
begin
  delete from players where galaxy_id = g and profile_id = pid and status = 'lobby'
    and exists (select 1 from galaxies where id = g and status = 'lobby' and host_profile <> pid);
end $$;

-- In a lobby this records a choice. In a running galaxy it founds the planet at once, with the catch-up crate.
create or replace function pick_planet(g uuid, seat int, ptype text, pname_ text, color int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies; pl players; cu jsonb; core text; planet uuid; h text;
begin
  select * into gx from galaxies where id = g;
  if gx.id is null then raise exception 'BAD_TARGET'; end if;
  if gx.status = 'ended' then raise exception 'GALAXY_ENDED'; end if;
  if rule('types', ptype) is null or color is null or color < 0 or color > 11 then raise exception 'BAD_INPUT'; end if;
  select * into pl from players where galaxy_id = g and profile_id = pid;
  if not _name_ok(g, pname_, pl.id) then raise exception 'BAD_INPUT'; end if;
  if exists (select 1 from players where galaxy_id = g and players.color = pick_planet.color and id is distinct from pl.id) then
    raise exception 'BAD_INPUT'; end if;
  if gx.status = 'lobby' then
    if pl.id is null then raise exception 'NOT_A_PLAYER'; end if;
    update players set pick = jsonb_build_object('type', ptype, 'name', btrim(pname_)), color = pick_planet.color where id = pl.id;
    return jsonb_build_object('ok', true);
  end if;
  if pl.id is not null and pl.status <> 'lobby' then raise exception 'BAD_INPUT'; end if;
  if tick(g) then raise exception 'CATCHING_UP'; end if;
  select * into gx from galaxies where id = g;
  if gx.status <> 'active' then raise exception 'GALAXY_ENDED'; end if;
  if pl.id is null then
    select handle into h from profiles where id = pid;
    insert into players (galaxy_id, profile_id, handle, color) values (g, pid, h, color) returning * into pl;
  else
    update players set color = pick_planet.color where id = pl.id;
  end if;
  planet := _found(g, pl.id, seat, ptype, btrim(pname_));
  cu := _catchup(g, gx.day);
  core := rule('types', ptype) ->> 'core';
  insert into crates (galaxy_id, player_id, day, contents, breakdown)
    values (g, pl.id, gx.day, ((cu -> 'crate') - 'core') || jsonb_build_object(core, cu -> 'crate' -> 'core'), '{"catchup":true}');
  update players set inventory = jsonb_set(inventory, '{tokens}', cu -> 'tokens'), last_seen_at = game_now(g) where id = pl.id;
  perform news_add(g, 'founding', null, 'ARRIVALS: ' || pl.handle || ' founds ' || btrim(pname_) || '. The neighbours pretend to be pleased.',
    jsonb_build_object('planet', planet, 'player', pl.id));
  perform refresh_progress(pl.id);
  return jsonb_build_object('ok', true, 'planet', planet, 'player', pl.id);
end $$;

create or replace function start_galaxy(g uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies; r record; i int := 0; s jsonb; sx numeric; sy numeric; t0 timestamptz; idx int := 0; c int;
begin
  select * into gx from galaxies where id = g for update;
  if gx.id is null or gx.host_profile <> pid then raise exception 'NOT_A_PLAYER'; end if;
  if gx.status <> 'lobby' then raise exception 'BAD_INPUT'; end if;
  delete from players where galaxy_id = g and pick is null and profile_id <> pid;
  if (select count(*) from players where galaxy_id = g and pick is not null) < rn('limits', 'players', '0')
     or (select count(distinct pick ->> 'type') from players where galaxy_id = g and pick is not null) < 3
     or exists (select 1 from players where galaxy_id = g and pick is null) then
    raise exception 'TOO_EARLY'; end if;
  t0 := game_now(g);
  update galaxies set status = 'active', started_at = t0, day = 0 where id = g;
  update players set last_seen_at = t0 where galaxy_id = g and not is_bot;
  for s in select jsonb_array_elements(rule('map', 'sites')) loop
    select x, y into sx, sy from map_xy(g, (s ->> 'x')::numeric, (s ->> 'y')::numeric);
    insert into nodes (galaxy_id, kind, site, x, y) values (g, s ->> 'kind', idx, sx, sy);
    idx := idx + 1;
  end loop;
  for r in select * from players where galaxy_id = g order by rnd(gx.seed, id::text) loop
    if r.color is null then
      select min(n) into c from generate_series(0, 11) n where not exists (select 1 from players where galaxy_id = g and color = n);
      update players set color = c where id = r.id;
    end if;
    perform _found(g, r.id, i, r.pick ->> 'type', r.pick ->> 'name');
    i := i + 1;
  end loop;
  perform set_config('sbs.now', t0::text, true);
  perform run_drop(g);
  perform set_config('sbs.now', '', true);
  perform news_add(g, 'season', null, 'OPENING BELL: the ' || gx.name || ' season is open. Play nice. Or do not.', null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function my_galaxies() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'code', g.join_code, 'status', g.status,
      'day', g.day, 'sandbox', g.sandbox, 'host', g.host_profile = _profile(), 'me', p.status) order by g.created_at desc), '[]'::jsonb)
  from players p join galaxies g on g.id = p.galaxy_id where p.profile_id = _profile() $$;

-- The public preview a newcomer sees before committing to anything.
create or replace function peek_galaxy(code text) returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies; n int; mult jsonb := '{}'; t text; k text; nt int;
begin
  select * into gx from galaxies where join_code = upper(btrim(code));
  if gx.id is null then raise exception 'BAD_TARGET'; end if;
  if gx.status = 'active' then perform tick(gx.id); select * into gx from galaxies where id = gx.id; end if;
  select count(*) into n from planets where galaxy_id = gx.id;
  for t in select jsonb_object_keys(rule('types')) loop
    mult := mult || jsonb_build_object(t, (
      select jsonb_object_agg(rule('types', k2) ->> 'core',
        round(3.0 * ((select count(*) from planets where galaxy_id = gx.id and type = k2) + (k2 = t)::int) / (n + 1), 2))
      from jsonb_object_keys(rule('types')) k2));
  end loop;
  return jsonb_build_object(
    'galaxy', gx.id, 'name', gx.name, 'status', gx.status, 'day', gx.day, 'sandbox', gx.sandbox,
    'member', exists (select 1 from players where galaxy_id = gx.id and profile_id = pid),
    'host', gx.host_profile = pid,
    'core_mult', gx.core_mult, 'core_mult_if', mult,
    'players', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'handle', p.handle, 'color', p.color, 'status', p.status,
        'pick', p.pick, 'prestige', p.prestige, 'utopia', p.utopia_count, 'hegemony', p.hegemony_count, 'is_bot', p.is_bot,
        'type', (select type from planets where id = p.home_planet)) order by p.prestige desc, p.handle), '[]'::jsonb)
      from players p where p.galaxy_id = gx.id and (gx.status <> 'lobby' or p.pick is not null)),   -- in the lobby the roster lists only those who have locked in
    'planets', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'type', type, 'seat', seat, 'x', x, 'y', y,
        'owner', owner_player, 'founder', founder_player, 'wonders', wonders)), '[]'::jsonb) from planets where galaxy_id = gx.id),
    'vacant', (select coalesce(jsonb_agg(jsonb_build_object('seat', i, 'x', (m).x, 'y', (m).y)), '[]'::jsonb)
      from (select i, map_xy(gx.id, (rule('map', 'seats') -> i ->> 0)::numeric, (rule('map', 'seats') -> i ->> 1)::numeric) as m
            from generate_series(0, 11) i
            where not exists (select 1 from planets where galaxy_id = gx.id and seat = i)) v),
    'free_colors', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from generate_series(0, 11) c
      where not exists (select 1 from players where galaxy_id = gx.id and color = c)),
    'headlines', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'headline', headline) order by id desc), '[]'::jsonb)
      from (select * from news where galaxy_id = gx.id and audience is null order by id desc limit 10) h),
    'catchup', case when gx.status = 'active' then _catchup(gx.id, gx.day) else null end);
end $$;

-- sandbox tools --------------------------------------------------------------------

create or replace function dev_add_bot(g uuid, ptype text, pname_ text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid uuid := _profile(); gx galaxies; b uuid; c int; s int; cu jsonb; core text;
begin
  select * into gx from galaxies where id = g;
  if gx.id is null or not gx.sandbox or gx.host_profile <> pid then raise exception 'LOCKED'; end if;
  if rule('types', ptype) is null or not _name_ok(g, pname_, null) then raise exception 'BAD_INPUT'; end if;
  select min(n) into c from generate_series(0, 11) n where not exists (select 1 from players where galaxy_id = g and color = n);
  if c is null then raise exception 'CAPPED'; end if;
  insert into players (galaxy_id, handle, color, is_bot, pick)
    values (g, 'Bot ' || btrim(pname_), c, true, jsonb_build_object('type', ptype, 'name', btrim(pname_))) returning id into b;
  if gx.status = 'active' then
    if tick(g) then raise exception 'CATCHING_UP'; end if;
    select day into gx.day from galaxies where id = g;
    select min(n) into s from generate_series(0, 11) n where not exists (select 1 from planets where galaxy_id = g and seat = n);
    perform _found(g, b, s, ptype, btrim(pname_));
    cu := _catchup(g, gx.day);
    core := rule('types', ptype) ->> 'core';
    insert into crates (galaxy_id, player_id, day, contents, breakdown)
      values (g, b, gx.day, ((cu -> 'crate') - 'core') || jsonb_build_object(core, cu -> 'crate' -> 'core'), '{"catchup":true}');
  end if;
  return jsonb_build_object('player', b);
end $$;

create or replace function dev_warp(g uuid, hours numeric) returns jsonb language plpgsql security definer set search_path = public as $$
declare gx galaxies; n int := 0;
begin
  select * into gx from galaxies where id = g;
  if gx.id is null or not gx.sandbox then raise exception 'LOCKED'; end if;
  if not exists (select 1 from players where galaxy_id = g and profile_id = _profile()) then raise exception 'NOT_A_PLAYER'; end if;
  if hours is null or hours <= 0 or hours > 24 * 100 then raise exception 'BAD_INPUT'; end if;
  update galaxies set time_offset = time_offset + make_interval(secs => (hours * 3600)::double precision) where id = g;
  while tick(g) and n < 2000 loop n := n + 1; end loop;
  return jsonb_build_object('day', (select day from galaxies where id = g));
end $$;

create or replace function dev_grant(g uuid, stock jsonb) returns void language plpgsql security definer set search_path = public as $$
declare pl players;
begin
  if not (select sandbox from galaxies where id = g) then raise exception 'LOCKED'; end if;
  select * into pl from players where galaxy_id = g and profile_id = _profile();
  if pl.id is null then raise exception 'NOT_A_PLAYER'; end if;
  perform earn(pl.id, stock);
end $$;
