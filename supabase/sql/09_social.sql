-- Messages, the gift shop, traps, billboards, Exile tricks and edict votes.

create or replace function can_read(pl players, ch text) returns boolean language sql stable as $$
  select ch = 'open' or ch = 'direct' or (ch = 'fallen' and pl.status = 'exile')
      or (ch like 'cartel:%' and produces(pl.id, substr(ch, 8))) $$;

create or replace function send_message(g uuid, channel text, to_ uuid, body text) returns void
language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g, false);
begin
  body := btrim(coalesce(body, ''));
  if length(body) < 1 or length(body) > rn('limits', 'message_chars') or not can_read(pl, channel) then raise exception 'BAD_INPUT'; end if;
  if channel = 'direct' and (to_ is null or to_ = pl.id or not exists (select 1 from players where id = to_ and galaxy_id = g)) then raise exception 'BAD_TARGET'; end if;
  perform _rate(pl.id, 'msg', rn('limits', 'messages_per_minute')::int, interval '1 minute');
  insert into messages (galaxy_id, channel, from_player, to_player, body, at)
    values (g, channel, pl.id, case when channel = 'direct' then to_ else null end, body, tnow(g));
end $$;

create or replace function get_messages(g uuid, channel text, before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl players;
begin
  select * into pl from players where galaxy_id = g and profile_id = _profile();
  if pl.id is null then raise exception 'NOT_A_PLAYER'; end if;
  if not can_read(pl, channel) then raise exception 'BAD_INPUT'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'from', from_player, 'to', to_player, 'body', body, 'at', at) order by id desc), '[]'::jsonb)
    from (select * from messages m where m.galaxy_id = g and m.channel = get_messages.channel and (before is null or m.id < before)
            and (m.channel <> 'direct' or m.from_player = pl.id or m.to_player = pl.id) order by m.id desc limit 30) x);
end $$;

create or replace function get_news(g uuid, before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl players;
begin
  select * into pl from players where galaxy_id = g and profile_id = _profile();
  if pl.id is null then raise exception 'NOT_A_PLAYER'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'day', day, 'kind', kind, 'headline', headline, 'data', data, 'private', audience is not null) order by id desc), '[]'::jsonb)
    from (select * from news n where n.galaxy_id = g and (n.audience is null or n.audience = pl.id) and (before is null or n.id < before) order by n.id desc limit 60) x);
end $$;

create or replace function set_billboard(g uuid, text_ text) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g);
begin
  if length(coalesce(text_, '')) > rn('limits', 'billboard_chars') then raise exception 'BAD_INPUT'; end if;
  update players set billboard = nullif(btrim(text_), '') where id = pl.id;
end $$;

-- gifts ------------------------------------------------------------------------------

create or replace function gift_def(item text) returns jsonb language sql stable as
$$ select coalesce(rule('gifts', 'genuine', item), rule('gifts', 'traps', item)) $$;

create or replace function delay_builds(g uuid, plid uuid, hrs numeric) returns void language plpgsql as $$
declare b record;
begin
  for b in update builds set done_at = done_at + make_interval(secs => (hrs * 3600)::double precision) where player_id = plid and galaxy_id = g returning id, done_at loop
    perform schedule(g, b.done_at, 'build_done', b.id);
  end loop;
end $$;

-- Applies what is in the box to whoever opened it. `giver` is null when a trap bounces back on its sender.
create or replace function apply_gift(gf gifts, victim uuid, giver uuid) returns text language plpgsql as $$
declare g uuid := gf.galaxy_id; ts timestamptz := tnow(g); e jsonb := gift_def(gf.item) -> 'effect'; trap boolean := rule('gifts', 'traps', gf.item) is not null;
  home uuid; amt numeric; vp players; msg text;
begin
  select * into vp from players where id = victim;
  select li into home from home_dock(victim);
  case gf.item
    when 'care_package' then perform earn(victim, jpos(gf.payload)); msg := 'A care package. How thoughtful.';
    when 'muffins' then perform add_effect(g, 'player', victim, 'harmony', e -> 'harmony', giver, ts + make_interval(days => (e ->> 'days')::int)); msg := 'Morale Muffins. Harmony rises.';
    when 'fireworks' then
      perform add_effect(g, 'player', victim, 'harmony', e -> 'harmony', giver, ts + make_interval(days => (e ->> 'days')::int));
      if home is not null then perform add_effect(g, 'planet', home, 'fireworks', 'true', giver, ts + interval '24 hours'); end if;
      msg := 'Fireworks! Everyone can see them.';
    when 'gnome' then
      update players set inventory = jsonb_set(inventory, '{trophies}', coalesce(inventory -> 'trophies', '[]'::jsonb) || jsonb_build_object('from', gf.shown_from, 'note', gf.note, 'shown', true)) where id = victim;
      msg := 'A Garden Gnome. It is yours forever.';
    when 'warp_coupon' then perform add_effect(g, 'player', victim, 'warp_coupon', 'true', giver, null); msg := 'A Warp Coupon. Your next fleet flies faster.';
    when 'daisies' then perform add_effect(g, 'player', victim, 'defense', 'true', giver, ts + make_interval(hours => (e ->> 'hours')::int)); msg := 'Deflector Daisies. Defenses up for two days.';
    when 'pizza' then
      update players set inventory = jsonb_set(inventory, '{tokens}', to_jsonb(least(rn('rush', 'max_tokens'), coalesce((inventory ->> 'tokens')::numeric, 0) + 1))) where id = victim;
      msg := 'Overtime Pizza. One Rush token.';
    when 'glitter_bomb' then
      perform add_effect(g, 'player', victim, 'harmony', e -> 'harmony', giver, ts + make_interval(days => (e ->> 'days')::int));
      perform add_effect(g, 'player', victim, 'glitter', 'true', giver, ts + interval '24 hours');
      msg := 'A GLITTER BOMB. It is everywhere. It will always be everywhere.';
    when 'weevils' then
      perform add_effect(g, 'player', victim, 'weevils', jsonb_build_object('share', e -> 'eat_share'), giver, null, (e ->> 'drops')::int);
      msg := 'SPACE WEEVILS. They are in the Ore. They are in the Fuel.';
    when 'bug' then
      if giver is not null then perform add_effect(g, 'player', giver, 'intel', jsonb_build_object('on', victim), giver, ts + make_interval(days => (e ->> 'intel_days')::int)); end if;
      msg := 'A lovely lily. It seems to be listening.';
    when 'trojan_crate' then
      perform delay_builds(g, victim, (e ->> 'freeze_queues_hours')::numeric);
      update planets set garrison = garrison * (e ->> 'garrison_mult')::numeric where owner_player = victim;
      msg := 'A TROJAN CRATE. Tiny soldiers jam every queue for a day.';
    when 'emp_cake' then
      perform add_effect(g, 'player', victim, 'shield_off', 'true', giver, ts + make_interval(hours => (e ->> 'shield_off_hours')::int));
      perform add_effect(g, 'player', victim, 'platforms_off', 'true', giver, ts + make_interval(hours => (e ->> 'platforms_off_hours')::int));
      msg := 'AN EMP CAKE. Shields and platforms are down for twelve hours.';
    when 'mimic' then
      amt := least(floor((vp.stock ->> 'bux')::numeric * (e ->> 'steal_bux_share')::numeric), (e ->> 'cap_per_tier')::numeric * tier(victim));
      if amt > 0 then perform spend(victim, jsonb_build_object('bux', amt)); if giver is not null then perform earn(giver, jsonb_build_object('bux', amt)); end if; end if;
      msg := 'A MIMIC. It ate ' || amt || ' Bux and left.';
    when 'cursed_idol' then
      perform add_effect(g, 'player', victim, 'idol', jsonb_build_object('share', e -> 'bux_loss_per_drop', 'gift', gf.id), giver, null);
      msg := 'A CURSED IDOL. It hums. Your Bux are leaving. Regift it.';
    else msg := 'An empty box.';
  end case;
  perform stat_add(victim, 'gifts_received');
  if trap then perform stat_add(victim, 'traps_suffered'); if giver is not null then perform stat_add(giver, 'traps_sprung'); end if; end if;
  perform news_add(g, 'gift', victim, 'GIFT: ' || msg, jsonb_build_object('item', gf.item, 'trap', trap, 'from', gf.shown_from));
  if trap then
    perform news_add(g, 'gift', null, 'SOCIETY: ' || vp.handle || ' opens a suspicious parcel. Regrets it.', jsonb_build_object('item', gf.item, 'player', victim));
  end if;
  perform refresh_progress(victim);
  return msg;
end $$;

create or replace function open_gift(gid uuid) returns text language plpgsql as $$
declare gf gifts; msg text;
begin
  select * into gf from gifts where id = gid and status = 'inbox';
  if gf.id is null then return null; end if;
  update gifts set status = 'opened', held_by = held_by || to_jsonb(gf.to_player::text) where id = gid;
  msg := apply_gift(gf, gf.to_player, gf.from_player);
  if gf.from_player <> gf.to_player then
    perform news_add(gf.galaxy_id, 'gift', gf.from_player, 'DELIVERED: ' || pname(gf.to_player) || ' opened your parcel.', jsonb_build_object('item', gf.item));
  end if;
  return msg;
end $$;

create or replace function gift_fly(gid uuid, from_p uuid, to_p uuid) returns void language plpgsql as $$
declare gf gifts; a record; b record; ax numeric; ay numeric; bx numeric; by_ numeric; hrs numeric; ts timestamptz;
begin
  select * into gf from gifts where id = gid;
  ts := tnow(gf.galaxy_id);
  select * into a from home_dock(from_p); select * into b from home_dock(to_p);
  select x, y into ax, ay from loc_xy(a.lk, a.li); select x, y into bx, by_ from loc_xy(b.lk, b.li);
  hrs := greatest(rn('gifts', 'courier_hours_min'), dist(ax, ay, bx, by_) / (rn('map', 'base_speed_units_per_hour') * rn('map', 'courier_speed')));
  update gifts set origin = jsonb_build_object('x', ax, 'y', ay), target = jsonb_build_object('x', bx, 'y', by_), sent_at = ts,
    arrive_at = ts + make_interval(secs => (hrs * 3600)::double precision) where id = gid;
  perform schedule(gf.galaxy_id, ts + make_interval(secs => (hrs * 3600)::double precision), 'gift_arrive', gid);
end $$;

create or replace function send_gift(g uuid, to_ uuid, item text, disguise text default null, wrapper int default 0, note text default null,
  anonymous boolean default false, payload jsonb default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); def jsonb := gift_def(item); trap boolean := rule('gifts', 'traps', item) is not null; cost jsonb; ts timestamptz := tnow(g);
  gid uuid; gx galaxies; day_start timestamptz; m numeric := 1;
begin
  select * into gx from galaxies where id = g;
  if def is null or not (pl.unlocked ? item) then raise exception 'LOCKED'; end if;
  if to_ is null or to_ = pl.id or not exists (select 1 from players where id = to_ and galaxy_id = g and status in ('active', 'exile')) then raise exception 'BAD_TARGET'; end if;
  if length(coalesce(note, '')) > rn('limits', 'gift_note_chars') or coalesce(wrapper, 0) not between 0 and 4 then raise exception 'BAD_INPUT'; end if;
  if trap and rule('gifts', 'genuine', coalesce(disguise, '')) is null then raise exception 'BAD_INPUT'; end if;
  day_start := gx.started_at + make_interval(days => gx.day - 1);
  if (select count(*) from gifts where from_player = pl.id and sent_at >= day_start and status <> 'returning') >= rn('gifts', 'max_sent_per_day') then raise exception 'CAPPED'; end if;
  if gx.edict ->> 'active' = 'black_friday' then m := m * rn('edicts', 'list', 'black_friday', 'gift_price_mult'); end if;
  if coalesce(anonymous, false) then m := m * rn('gifts', 'anonymous_mult'); end if;
  cost := price(def -> 'cost', g, null, m);
  if item = 'care_package' then
    payload := coalesce(payload, '{}'::jsonb) - 'ships' - 'kits' - 'tokens' - 'pact_days';
    if payload = '{}'::jsonb or not basket_ok(payload) then raise exception 'BAD_INPUT'; end if;
    if exists (select 1 from embargoes where (from_player = pl.id and to_player = to_) or (from_player = to_ and to_player = pl.id)) then raise exception 'EMBARGOED'; end if;
    if not may_give(pl.id, payload) or ((select status from players where id = to_) = 'exile' and has_core(payload)) then raise exception 'BONDED_CORE'; end if;
    cost := jadd(cost, payload);
  else
    payload := null;
  end if;
  perform spend(pl.id, cost);
  insert into gifts (galaxy_id, from_player, shown_from, to_player, item, disguise, wrapper, note, payload, status)
    values (g, pl.id, case when coalesce(anonymous, false) then null else pl.id end, to_, item, case when trap then disguise else item end,
            coalesce(wrapper, 0), nullif(btrim(note), ''), payload, 'flying') returning id into gid;
  perform gift_fly(gid, pl.id, to_);
  perform stat_add(pl.id, 'gifts_sent');
  if not trap then perform stat_add(pl.id, 'genuine_sent'); end if;
  perform refresh_progress(pl.id);
  return jsonb_build_object('gift', gid, 'cost', cost);
end $$;

create or replace function on_gift_arrive(gid uuid, due timestamptz) returns void language plpgsql as $$
declare gf gifts; trap boolean;
begin
  select * into gf from gifts where id = gid;
  if gf.id is null or gf.arrive_at <> due then return; end if;
  trap := rule('gifts', 'traps', gf.item) is not null;
  if gf.status = 'returning' then
    update gifts set status = 'returned' where id = gid;
    if trap then perform apply_gift(gf, gf.to_player, null);
    else perform news_add(gf.galaxy_id, 'gift', gf.to_player, 'RETURNED: ' || coalesce(pname(gf.from_player), 'someone') || ' sent your gift back unopened. It did not survive the trip.', null); end if;
  elsif gf.status = 'flying' then
    if (select count(*) from gifts where to_player = gf.to_player and status = 'inbox') >= rn('gifts', 'max_unopened') then
      update gifts set status = 'bounced' where id = gid;
      if gf.item = 'care_package' then perform earn(gf.from_player, jpos(gf.payload)); end if;
      perform news_add(gf.galaxy_id, 'gift', gf.from_player, 'BOUNCED: ' || pname(gf.to_player) || ' has no room for more parcels.', null);
    else
      update gifts set status = 'inbox', auto_open_at = due + make_interval(hours => rn('gifts', 'auto_open_hours')::int) where id = gid;
      perform schedule(gf.galaxy_id, due + make_interval(hours => rn('gifts', 'auto_open_hours')::int), 'gift_auto_open', gid);
      perform news_add(gf.galaxy_id, 'gift', gf.to_player, 'PARCEL: a box has arrived from ' || coalesce(pname(gf.shown_from), '???') || '.', jsonb_build_object('gift', gid));
    end if;
  end if;
end $$;

create or replace function on_gift_auto_open(gid uuid) returns void language plpgsql as $$
begin
  perform open_gift(gid);
end $$;

create or replace function gift_action(gift uuid, action text, regift_to uuid default null, note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare gf gifts; pl players; g uuid; trap boolean; acc numeric; res text; sens numeric; idol boolean;
begin
  select * into gf from gifts where id = gift;
  if gf.id is null then raise exception 'BAD_TARGET'; end if;
  g := gf.galaxy_id;
  pl := _enter(g);
  select * into gf from gifts where id = gift;
  idol := gf.item = 'cursed_idol' and gf.status = 'opened';
  if gf.to_player <> pl.id or not (gf.status = 'inbox' or (idol and action = 'regift')) then raise exception 'BAD_TARGET'; end if;
  trap := rule('gifts', 'traps', gf.item) is not null;
  if action = 'open' then
    return jsonb_build_object('result', open_gift(gf.id));
  elsif action = 'scan' then
    if gf.scan_result is not null then raise exception 'CAPPED'; end if;
    perform spend(pl.id, jsonb_build_object('bux', rn('gifts', 'scan_bux_per_tier') * tier(pl.id)));
    select coalesce(max((structures ->> 'sensor')::numeric), 0) into sens from planets where owner_player = pl.id;
    acc := rn('sensor', 'scan_base') + rn('sensor', 'scan_per_level') * sens;
    res := case when rnd((select seed from galaxies where id = g), 'scan' || gf.id::text) < acc then (case when trap then 'suspicious' else 'clean' end) else 'inconclusive' end;
    update gifts set scan_result = res where id = gf.id;
    return jsonb_build_object('result', res);
  elsif action = 'return' then
    if gf.shown_from is null and gf.from_player is null then raise exception 'BAD_TARGET'; end if;
    perform spend(pl.id, jsonb_build_object('bux', rn('gifts', 'return_bux')));
    update gifts set status = 'returning', to_player = gf.from_player, from_player = pl.id where id = gf.id;
    perform gift_fly(gf.id, pl.id, gf.from_player);
    return jsonb_build_object('result', 'returned');
  elsif action = 'regift' then
    if idol and not exists (select 1 from players p where p.galaxy_id = g and p.status in ('active', 'exile') and not (gf.held_by ? p.id::text)) then
      update gifts set status = 'crumbled' where id = gf.id;
      delete from effects where galaxy_id = g and key = 'idol' and target_id = pl.id and value ->> 'gift' = gf.id::text;
      return jsonb_build_object('result', 'crumbled');
    end if;
    if regift_to is null or regift_to = pl.id or not exists (select 1 from players where id = regift_to and galaxy_id = g and status in ('active', 'exile')) then raise exception 'BAD_TARGET'; end if;
    if idol and gf.held_by ? regift_to::text then raise exception 'BAD_TARGET'; end if;
    if length(coalesce(note, '')) > rn('limits', 'gift_note_chars') then raise exception 'BAD_INPUT'; end if;
    perform spend(pl.id, jsonb_build_object('bux', rn('gifts', 'regift_bux')));
    if idol then delete from effects where galaxy_id = g and key = 'idol' and target_id = pl.id and value ->> 'gift' = gf.id::text; end if;
    update gifts set status = 'flying', from_player = pl.id, shown_from = pl.id, to_player = regift_to, note = nullif(btrim(gift_action.note), ''),
      scan_result = null, auto_open_at = null where id = gf.id;
    perform gift_fly(gf.id, pl.id, regift_to);
    return jsonb_build_object('result', 'regifted');
  end if;
  raise exception 'BAD_INPUT';
end $$;

-- exile ------------------------------------------------------------------------------

create or replace function exile_trick(g uuid, trick text, target uuid default null, text_ text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); a jsonb := rule('exile', 'actions', trick); ts timestamptz := tnow(g); p planets; f fleets; rem double precision; t timestamptz; victim uuid;
begin
  if pl.status <> 'exile' or a is null then raise exception 'LOCKED'; end if;
  if pl.spite < (a ->> 'spite')::int then raise exception 'INSUFFICIENT'; end if;
  if trick = 'sabotage' then
    select * into p from planets where id = target and galaxy_id = g;
    if p.id is null or p.founder_player <> pl.id or p.owner_player = pl.id then raise exception 'BAD_TARGET'; end if;
    if eff_has(g, p.id, 'sabotaged') then raise exception 'TOO_EARLY'; end if;
    update planets set unrest = unrest + rn('occupation', 'sabotage_unrest')::int where id = p.id;
    perform add_effect(g, 'planet', p.id, 'sabotaged', 'true', pl.id, ts + interval '24 hours');
  elsif trick = 'leak' then
    victim := nullif(text_, '')::uuid;
    if target is null or victim is null or target = victim or (select count(*) from players where galaxy_id = g and id in (target, victim)) < 2 then raise exception 'BAD_TARGET'; end if;
    perform add_effect(g, 'player', target, 'intel', jsonb_build_object('on', victim), pl.id, ts + make_interval(hours => (a ->> 'hours')::int));
    perform news_add(g, 'leak', target, 'LEAK: an anonymous source sends you the complete files of ' || pname(victim) || '. Good for a day.', jsonb_build_object('on', victim));
  elsif trick = 'rumor' then
    if length(btrim(coalesce(text_, ''))) < 1 or length(text_) > (a ->> 'max_chars')::int then raise exception 'BAD_INPUT'; end if;
    perform news_add(g, 'rumor', null, 'RUMOUR: ' || btrim(text_) || ' (an anonymous source)', null);
  elsif trick in ('hex', 'tailwind') then
    select * into f from fleets where id = exile_trick.target and galaxy_id = g and status <> 'docked';
    if f.id is null then raise exception 'BAD_TARGET'; end if;
    if f.options ? 'hexed' then raise exception 'CAPPED'; end if;
    rem := greatest(extract(epoch from (f.arrive_at - ts)), 0) * (a ->> 'time_mult')::numeric;
    t := ts + make_interval(secs => rem);
    update fleets set arrive_at = t, options = options || '{"hexed":true}' where id = f.id;
    perform schedule(g, t, case when f.status = 'outbound' then 'fleet_arrive' else 'fleet_home' end, f.id);
  elsif trick = 'gremlins' then
    if target is null or target = pl.id or not exists (select 1 from players where id = target and galaxy_id = g) then raise exception 'BAD_TARGET'; end if;
    if eff_has(g, target, 'gremlins') then raise exception 'TOO_EARLY'; end if;
    perform delay_builds(g, target, (a ->> 'pause_hours')::numeric);
    perform add_effect(g, 'player', target, 'gremlins', 'true', pl.id, ts + interval '24 hours');
    perform news_add(g, 'gremlins', target, 'GREMLINS: something chewed through your build queues. Six hours lost.', null);
  elsif trick = 'poltergeist' then
    select * into p from planets where id = target and galaxy_id = g;
    if p.id is null or coalesce(text_, '') not in ('wobble', 'disco', 'eyes', 'flip', 'tiny') then raise exception 'BAD_INPUT'; end if;
    perform add_effect(g, 'planet', p.id, 'prank', to_jsonb(text_), pl.id, ts + make_interval(hours => (a ->> 'hours')::int));
  else
    raise exception 'BAD_INPUT';
  end if;
  update players set spite = spite - (a ->> 'spite')::int where id = pl.id;
  perform stat_add(pl.id, 'spite_spent', (a ->> 'spite')::numeric);
  return jsonb_build_object('ok', true);
end $$;

create or replace function vote_edict(g uuid, choice text) returns void language plpgsql security definer set search_path = public as $$
declare pl players := _enter(g); ed jsonb;
begin
  select edict into ed from galaxies where id = g;
  if pl.status <> 'exile' then raise exception 'LOCKED'; end if;
  if ed is null or not (ed ? 'options') or not ((ed -> 'options') ? choice) then raise exception 'BAD_INPUT'; end if;
  insert into votes (galaxy_id, round, player_id, choice) values (g, (ed ->> 'round')::int, pl.id, vote_edict.choice)
    on conflict (galaxy_id, round, player_id) do update set choice = excluded.choice;
end $$;
