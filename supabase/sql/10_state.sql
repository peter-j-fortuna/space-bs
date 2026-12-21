-- What a player may know: get_state builds a different document for each caller.

create or replace function has_intel(g uuid, viewer uuid, about uuid) returns boolean language sql stable as $$
  select viewer = about or exists (select 1 from effects where galaxy_id = g and target_id = viewer and key = 'intel'
    and value ->> 'on' = about::text and (expires_at is null or expires_at > tnow(g))) $$;

create or replace function fleet_view(v players, f fleets, ts timestamptz) returns jsonb language plpgsql stable as $$
declare frac double precision; fx numeric; fy numeric; see boolean := false; exact boolean := false; base jsonb; sens int;
begin
  if f.owner_player = v.id or has_intel(f.galaxy_id, v.id, f.owner_player) then
    return to_jsonb(f) || jsonb_build_object('mine', f.owner_player = v.id, 'strength', fleet_strength(f.ships), 'size', size_class(fleet_strength(f.ships)));
  end if;
  if f.status = 'docked' then
    if f.loc_kind = 'planet' and exists (select 1 from planets where id = f.loc_id and owner_player = v.id) then
      return jsonb_build_object('id', f.id, 'owner_player', f.owner_player, 'status', 'docked', 'loc_kind', f.loc_kind, 'loc_id', f.loc_id, 'ships', f.ships,
        'size', size_class(fleet_strength(f.ships)));
    end if;
    return null;
  end if;
  frac := least(1, greatest(0, extract(epoch from (ts - f.depart_at)) / greatest(extract(epoch from (f.arrive_at - f.depart_at)), 1)));
  fx := (f.origin ->> 'x')::numeric + ((f.target ->> 'x')::numeric - (f.origin ->> 'x')::numeric) * frac;
  fy := (f.origin ->> 'y')::numeric + ((f.target ->> 'y')::numeric - (f.origin ->> 'y')::numeric) * frac;
  select coalesce(max((structures ->> 'sensor')::int), 0) into sens from planets where owner_player = v.id;
  if v.status = 'exile' then see := true; end if;
  if not see and f.status = 'outbound' and (
       exists (select 1 from planets where id = (f.target ->> 'id')::uuid and owner_player = v.id)
    or exists (select 1 from nodes where id = (f.target ->> 'id')::uuid and outpost_owner = v.id)) then see := true; end if;
  if not see and exists (select 1 from planets p where p.owner_player = v.id
       and dist(p.x, p.y, fx, fy) <= rn('sensor', 'radius_base') + rn('sensor', 'radius_per_level') * coalesce((p.structures ->> 'sensor')::int, 0)) then see := true; end if;
  if not see and exists (select 1 from nodes n where n.outpost_owner = v.id and dist(n.x, n.y, fx, fy) <= rn('outposts', 'sensor_radius')) then see := true; end if;
  if not see then return null; end if;
  exact := sens >= rn('sensor', 'composition_level') and v.status <> 'exile';
  base := jsonb_build_object('id', f.id, 'owner_player', f.owner_player, 'status', f.status, 'origin', f.origin - 'id' - 'kind', 'target', f.target,
    'depart_at', f.depart_at, 'arrive_at', f.arrive_at, 'size', size_class(fleet_strength(f.ships)));
  if exact then base := base || jsonb_build_object('ships', f.ships); end if;
  return base;
end $$;

create or replace function planet_quotes(p planets, pl players) returns jsonb language plpgsql stable as $$
declare res jsonb := '{}'; k text; q record; part jsonb; b record; lvn jsonb;
begin
  part := '{}';
  for k in select jsonb_object_keys(rule('structures')) loop
    select * into q from quote_build(p, 'structure', k, 1);
    part := part || jsonb_build_object(k, jsonb_build_object('cost', q.cost, 'hours', round(q.hours, 2), 'why', q.why, 'unlocked', pl.unlocked ? k));
  end loop;
  res := res || jsonb_build_object('structures', part);
  part := '{}';
  for k in select jsonb_object_keys(rule('stations')) loop
    select * into q from quote_build(p, 'station', k, 1);
    part := part || jsonb_build_object(k, jsonb_build_object('cost', q.cost, 'hours', round(q.hours, 2), 'why', q.why, 'unlocked', pl.unlocked ? k));
  end loop;
  res := res || jsonb_build_object('stations', part);
  part := '{}';
  for k in select jsonb_object_keys(rule('ships')) loop
    select * into q from quote_build(p, 'ship', k, 1);
    part := part || jsonb_build_object(k, jsonb_build_object('cost', q.cost, 'hours', round(q.hours, 2), 'why', q.why, 'unlocked', pl.unlocked ? k));
  end loop;
  res := res || jsonb_build_object('ships', part);
  select * into q from quote_build(p, 'kit', 'kit', 1);
  res := res || jsonb_build_object('kit', jsonb_build_object('cost', q.cost, 'hours', q.hours, 'why', q.why, 'unlocked', pl.unlocked ? 'outpost_kit'));
  if p.wonders < 5 then
    select * into q from quote_build(p, 'wonder', '', 1);
    res := res || jsonb_build_object('wonder', jsonb_build_object('key', 'w' || (p.wonders + 1), 'cost', q.cost, 'hours', round(q.hours, 2), 'why', q.why,
      'unlocked', pl.unlocked ? ('w' || (p.wonders + 1)), 'needs_biodome', rule('wonders') -> p.wonders -> 'needs_biodome'));
  end if;
  part := '{}';
  for k in select unnest(array['ember', 'brine', 'spore']) loop
    select * into b from quote_burner(p, k);
    lvn := rule('burners', 'levels') -> (b.lv - 1);
    part := part || jsonb_build_object(k, jsonb_build_object('cost', b.cost, 'level', b.lv, 'unlocked', pl.unlocked ? ('burner_' || b.lv),
      'needs_capitol', lvn -> 'capitol', 'needs_drops', lvn -> 'lit_drops_needed'));
  end loop;
  res := res || jsonb_build_object('burners', part);
  return res;
end $$;

create or replace function planet_view(v players, p planets, d int, ts timestamptz) returns jsonb language plpgsql stable as $$
declare pub jsonb; full_ boolean;
begin
  pub := jsonb_build_object('id', p.id, 'name', p.name, 'type', p.type, 'seat', p.seat, 'x', p.x, 'y', p.y, 'owner', p.owner_player, 'founder', p.founder_player,
    'wonders', p.wonders, 'wonders_online', wonders_online(p), 'stations', p.stations, 'harmony', harmony(p.id), 'founded_day', p.founded_day,
    'occupied', p.owner_player <> p.founder_player, 'unrest', p.unrest,
    'no_raid', sheltered(p, d, 'raid'), 'no_invade', sheltered(p, d, 'invade'),
    'billboard', (select billboard from players where id = p.owner_player),
    'capitol', coalesce((p.structures ->> 'capitol')::int, 0),
    'lit', (select coalesce(jsonb_agg(key), '[]'::jsonb) from jsonb_each(p.burners) where (value ->> 'lit')::boolean),
    'fx', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value, 'until', expires_at)), '[]'::jsonb) from effects
           where galaxy_id = p.galaxy_id and target_id = p.id and key in ('fireworks', 'prank') and expires_at > ts),
    'glitter', eff_has(p.galaxy_id, p.owner_player, 'glitter'),
    'wonder_build', (select jsonb_build_object('key', key, 'done_at', done_at, 'start_at', start_at) from builds where planet_id = p.id and kind = 'wonder' limit 1));
  full_ := has_intel(p.galaxy_id, v.id, p.owner_player);
  if not full_ then return pub; end if;
  pub := pub || jsonb_build_object('full', true, 'structures', p.structures, 'burners', p.burners, 'militia', floor(p.militia), 'garrison', floor(p.garrison),
    'militia_cap', floor(militia_cap(p, d)), 'garrison_cap', floor(garrison_cap(p, d)), 'combos', p.combos, 'offline', p.offline,
    'queue', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'key', key, 'qty', qty, 'start_at', start_at, 'done_at', done_at, 'paid', paid) order by done_at), '[]'::jsonb)
              from builds where planet_id = p.id));
  if p.owner_player = v.id then
    pub := pub || jsonb_build_object('mine', true, 'quotes', planet_quotes(p, v), 'pacified', eff_has(p.galaxy_id, p.id, 'pacified'));
  end if;
  return pub;
end $$;

create or replace function get_state(g uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v players; gx galaxies; ts timestamptz; audit boolean; res jsonb;
begin
  select * into gx from galaxies where id = g;
  if gx.id is null then raise exception 'BAD_TARGET'; end if;
  v := _enter(g, false);
  select * into gx from galaxies where id = g;
  ts := game_now(g);
  audit := gx.edict ->> 'active' = 'audit';
  res := jsonb_build_object(
    'now', ts,
    'galaxy', jsonb_build_object('id', gx.id, 'name', gx.name, 'code', gx.join_code, 'status', gx.status, 'sandbox', gx.sandbox, 'day', gx.day,
      'started_at', gx.started_at, 'next_drop', gx.started_at + make_interval(days => gx.day), 'core_mult', gx.core_mult, 'edict', gx.edict,
      'winner', gx.winner_player, 'ended_reason', gx.ended_reason, 'host', gx.host_profile = v.profile_id,
      'settled', (select count(*) from planets where galaxy_id = g)),
    'me', jsonb_build_object('id', v.id, 'handle', v.handle, 'color', v.color, 'status', v.status, 'stock', v.stock, 'inventory', v.inventory,
      'tier', tier(v.id), 'stats', v.stats, 'unlocked', v.unlocked, 'combos_seen', v.combos_seen, 'tutorial', v.tutorial, 'spite', v.spite,
      'steward_on', v.steward_on, 'friends', v.friends, 'home_planet', v.home_planet, 'billboard', v.billboard, 'pick', v.pick,
      'hints', (select coalesce(jsonb_object_agg(key, value -> 'hint'), '{}'::jsonb) from jsonb_each(rule('unlocks', 'hidden')) where not (v.unlocked ? key)),
      'fleet_slots', fleet_slots(v.id), 'fleets_out', (select count(*) from fleets where owner_player = v.id and status <> 'docked'),
      'offer_slots', offer_slots(v.id),
      'crates', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'day', day, 'contents', contents, 'breakdown', breakdown) order by day, id), '[]'::jsonb)
                 from crates where player_id = v.id and opened_at is null),
      'embargoes', (select coalesce(jsonb_agg(jsonb_build_object('from', from_player, 'to', to_player, 'since', since)), '[]'::jsonb) from embargoes where galaxy_id = g),
      'pacts', (select coalesce(jsonb_agg(jsonb_build_object('from', from_player, 'to', to_player, 'until', until)), '[]'::jsonb) from pacts where galaxy_id = g and until > ts),
      'effects', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'until', expires_at, 'drops', drops_left)), '[]'::jsonb) from effects
                  where galaxy_id = g and target_id = v.id and key not in ('snapshot', 'intel') and (expires_at is null or expires_at > ts)),
      'intel', (select coalesce(jsonb_agg(jsonb_build_object('on', value -> 'on', 'until', expires_at)), '[]'::jsonb) from effects
                where galaxy_id = g and target_id = v.id and key = 'intel' and expires_at > ts),
      'snapshots', (select coalesce(jsonb_agg(value || jsonb_build_object('until', expires_at)), '[]'::jsonb) from effects
                    where galaxy_id = g and target_id = v.id and key = 'snapshot' and expires_at > ts),
      'vote', (select choice from votes where galaxy_id = g and player_id = v.id and round = (gx.edict ->> 'round')::int)),
    'players', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'handle', p.handle, 'color', p.color, 'status', p.status, 'prestige', p.prestige,
        'utopia', p.utopia_count, 'hegemony', p.hegemony_count, 'hegemony_need', p.hegemony_need, 'tier', case when p.status = 'lobby' then 1 else tier(p.id) end,
        'billboard', p.billboard, 'is_bot', p.is_bot, 'home_planet', p.home_planet, 'pick', p.pick, 'stats', case when gx.status = 'ended' then p.stats else null end,
        'seen', case when p.last_seen_at is null then 'never' when p.last_seen_at > ts - interval '15 minutes' then 'now'
                     when p.last_seen_at > ts - interval '24 hours' then 'today' when p.last_seen_at > ts - interval '72 hours' then 'days' else 'away' end,
        'stock', case when audit or has_intel(g, v.id, p.id) then p.stock else null end) order by p.prestige desc, p.handle), '[]'::jsonb)
      from players p where p.galaxy_id = g),
    'planets', (select coalesce(jsonb_agg(planet_view(v, p, gx.day, ts) order by p.seat), '[]'::jsonb) from planets p where p.galaxy_id = g),
    'nodes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'x', x, 'y', y, 'active', active, 'rate', rate, 'pool', pool, 'planet', planet_id,
        'outpost_owner', outpost_owner, 'outpost_level', outpost_level,
        'upgrade', (select jsonb_build_object('id', b.id, 'done_at', b.done_at) from builds b where b.node_id = nodes.id and b.player_id = v.id limit 1))), '[]'::jsonb)
      from nodes where galaxy_id = g and (active or kind <> 'belt')),
    'vacant', (select coalesce(jsonb_agg(jsonb_build_object('seat', i, 'x', (m).x, 'y', (m).y)), '[]'::jsonb)
      from (select i, map_xy(g, (rule('map', 'seats') -> i ->> 0)::numeric, (rule('map', 'seats') -> i ->> 1)::numeric) as m from generate_series(0, 11) i
            where gx.status <> 'lobby' and not exists (select 1 from planets where galaxy_id = g and seat = i)) s),
    'fleets', (select coalesce(jsonb_agg(fv), '[]'::jsonb) from (select fleet_view(v, f, ts) as fv from fleets f where f.galaxy_id = g) x where fv is not null),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'maker', o.maker_player, 'give', o.give, 'want', o.want, 'lots', o.lots_left, 'note', o.note,
        'private_to', o.private_to, 'steward', o.steward, 'expires_at', o.expires_at,
        'blocked', exists (select 1 from embargoes e where (e.from_player = v.id and e.to_player = o.maker_player) or (e.from_player = o.maker_player and e.to_player = v.id)))
        order by o.created_at desc), '[]'::jsonb)
      from offers o where o.galaxy_id = g and o.status = 'open' and (o.private_to is null or o.private_to = v.id or o.maker_player = v.id)),
    'fills', (select coalesce(jsonb_agg(jsonb_build_object('maker', maker, 'taker', taker, 'give', case when private then null else give end,
        'want', case when private then null else want end, 'lots', lots, 'at', at) order by id desc), '[]'::jsonb)
      from (select * from fills where galaxy_id = g order by id desc limit 30) x),
    'bounties', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'poster', poster, 'target', target, 'pot', pot)), '[]'::jsonb) from bounties where galaxy_id = g),
    'gifts', jsonb_build_object(
      'inbox', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'from', shown_from, 'claims', disguise, 'wrapper', wrapper, 'note', note, 'status', status,
          'auto_open_at', auto_open_at, 'scan', scan_result, 'item', case when status = 'opened' then item else null end) order by arrive_at), '[]'::jsonb)
        from gifts where to_player = v.id and (status = 'inbox' or (status = 'opened' and item = 'cursed_idol'
          and exists (select 1 from effects where key = 'idol' and target_id = v.id and value ->> 'gift' = gifts.id::text)))),
      'flying', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'mine', from_player = v.id, 'to', to_player, 'item', case when from_player = v.id then item else null end,
          'origin', origin, 'target', target, 'sent_at', sent_at, 'arrive_at', arrive_at, 'wrapper', wrapper)), '[]'::jsonb)
        from gifts where galaxy_id = g and status in ('flying', 'returning') and (from_player = v.id or to_player = v.id))),
    'news', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'day', day, 'kind', kind, 'headline', headline, 'data', data) order by id desc), '[]'::jsonb)
      from (select * from news where galaxy_id = g and audience is null order by id desc limit 60) x),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'day', day, 'kind', kind, 'headline', headline, 'data', data) order by id desc), '[]'::jsonb)
      from (select * from news where galaxy_id = g and audience = v.id order by id desc limit 60) x),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'channel', channel, 'from', from_player, 'to', to_player, 'body', body, 'at', at) order by id desc), '[]'::jsonb)
      from (select m.*, row_number() over (partition by case when m.channel = 'direct' then least(m.from_player, m.to_player)::text || greatest(m.from_player, m.to_player)::text else m.channel end order by m.id desc) rn_
            from messages m where m.galaxy_id = g and can_read(v, m.channel) and (m.channel <> 'direct' or m.from_player = v.id or m.to_player = v.id)) x where rn_ <= 30));
  return res;
end $$;

create or replace function get_rules() returns jsonb language sql stable security definer set search_path = public as
$$ select data from rules where id = 1 $$;
