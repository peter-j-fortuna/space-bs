-- The lazy tick, the Daily Drop, victory counters, edicts and the end of a season.

create or replace function schedule(g uuid, due timestamptz, k text, r uuid default null) returns void language sql as
$$ insert into timeline (galaxy_id, due_at, kind, ref) values (g, due, k, r) $$;

create or replace function handle_event(r timeline) returns void language plpgsql as $$
begin
  case r.kind
    when 'drop' then perform run_drop(r.galaxy_id);
    when 'build_done' then perform on_build_done(r.ref, r.due_at);
    when 'fleet_arrive' then perform on_fleet_arrive(r.ref, r.due_at, r.seq);
    when 'fleet_home' then perform on_fleet_home(r.ref, r.due_at);
    when 'gift_arrive' then perform on_gift_arrive(r.ref, r.due_at);
    when 'gift_auto_open' then perform on_gift_auto_open(r.ref);
    when 'offer_expire' then perform on_offer_expire(r.ref, r.due_at);
    when 'season_end' then perform end_season(r.galaxy_id, null, 'cap');
    else null;
  end case;
end $$;

-- Processes due timeline rows in order, each as if it were happening at its due time. Returns true if more remain.
create or replace function tick(g uuid) returns boolean language plpgsql as $$
declare r timeline; n int := 0; lim int; nowt timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(g::text));
  if (select status from galaxies where id = g) is distinct from 'active' then return false; end if;
  lim := rn('tick', 'batch');
  nowt := game_now(g);
  loop
    select * into r from timeline where galaxy_id = g and done_at is null and due_at <= nowt order by due_at, seq limit 1;
    exit when r.seq is null;
    if n >= lim then perform set_config('sbs.now', '', true); return true; end if;
    perform set_config('sbs.now', r.due_at::text, true);
    if r.kind in ('drop', 'season_end') or current_setting('sbs.strict', true) = 'on' then
      perform handle_event(r);
    else
      -- One broken arrival must not stop the galaxy for everyone: undo it, skip it, and say so in public.
      begin
        perform handle_event(r);
      exception when others then
        perform news_add(g, 'glitch', null, 'GLITCH: the galaxy hiccuped and skipped one ' || replace(r.kind, '_', ' ') || '. Tell the host.',
          jsonb_build_object('kind', r.kind, 'ref', r.ref, 'error', sqlerrm));
      end;
    end if;
    update timeline set done_at = nowt where seq = r.seq;
    n := n + 1;
    exit when (select status from galaxies where id = g) <> 'active';
  end loop;
  perform set_config('sbs.now', '', true);
  return false;
end $$;

create or replace function tick_only(g uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from players where galaxy_id = g and profile_id = _profile()) then raise exception 'NOT_A_PLAYER'; end if;
  return jsonb_build_object('more', tick(g));
end $$;

-- What one planet puts in its owner's crate on a given day.
create or replace function planet_drop(p planets, d int) returns jsonb language plpgsql stable as $$
declare b jsonb := rule('drop', 'base'); grow numeric; occ boolean; m jsonb; core text; common numeric; c text; e record;
  bl jsonb := rule('burners', 'levels'); k text; lv int; low int := 99; res jsonb; edk text;
begin
  grow := 1 + rn('drop', 'growth_per_day') * (d - 1);
  occ := p.founder_player <> p.owner_player;
  if occ then grow := grow * rn('drop', 'conquered_base_mult'); end if;
  core := rule('types', p.type) ->> 'core';
  res := jsonb_build_object(
    'ore', (b ->> 'ore')::numeric * grow + yield_at('mine', lvl(p, 'mine')),
    'fuel', (b ->> 'fuel')::numeric * grow + yield_at('refinery', lvl(p, 'refinery')),
    'bux', (b ->> 'bux')::numeric * grow + yield_at('hub', lvl(p, 'hub')),
    'core', (b ->> 'core')::numeric * grow + yield_at('extractor', lvl(p, 'extractor')));
  common := rn('harmony', 'prod_min') + (rn('harmony', 'prod_max') - rn('harmony', 'prod_min')) * harmony(p.id) / 100.0;
  if occ then common := common * (1 - least(rn('occupation', 'unrest_output_cap'), p.unrest) / 100.0); end if;
  if p.wonders >= 1 and not is_off(p, 'w1') then common := common * rn('wonder_perks', 'w1', 'production_mult'); end if;
  m := jsonb_build_object('ore', common, 'fuel', common, 'bux', common, 'core', common);
  for c in select jsonb_array_elements_text(p.combos) loop
    for e in select key, value::numeric as v from jsonb_each_text(rule('combos', c, 'effect')) where key in ('ore', 'fuel', 'bux', 'core') loop
      m := jsonb_set(m, array[e.key], to_jsonb((m ->> e.key)::numeric * e.v));
    end loop;
  end loop;
  for k in select unnest(array['ember', 'brine', 'spore']) loop
    if (p.burners -> k ->> 'lit')::boolean then
      lv := (p.burners -> k ->> 'level')::int;
      low := least(low, lv);
      c := rule('burners', 'boosts') ->> k;
      m := jsonb_set(m, array[c], to_jsonb((m ->> c)::numeric * (bl -> (lv - 1) ->> 'mult')::numeric));
    else
      low := 0;
    end if;
  end loop;
  if low between 1 and 3 then m := jsonb_set(m, '{core}', to_jsonb((m ->> 'core')::numeric * (bl -> (low - 1) ->> 'mult')::numeric)); end if;
  m := jsonb_set(m, '{bux}', to_jsonb((m ->> 'bux')::numeric * (1 + rn('stations', 'bazaar', 'bux_bonus') * st_lvl(p, 'bazaar'))));
  select galaxies.edict ->> 'active' into edk from galaxies where id = p.galaxy_id;
  if edk = 'bull_market' then m := jsonb_set(m, '{bux}', to_jsonb((m ->> 'bux')::numeric * rn('edicts', 'list', 'bull_market', 'drop_bux_mult'))); end if;
  return jsonb_build_object(
    'ore', floor((res ->> 'ore')::numeric * (m ->> 'ore')::numeric + 1e-9),
    'fuel', floor((res ->> 'fuel')::numeric * (m ->> 'fuel')::numeric + 1e-9),
    'bux', floor((res ->> 'bux')::numeric * (m ->> 'bux')::numeric + 1e-9),
    core, floor((res ->> 'core')::numeric * (m ->> 'core')::numeric + 1e-9));
end $$;

create or replace function open_crate(cid uuid) returns void language plpgsql as $$
declare c crates;
begin
  select * into c from crates where id = cid and opened_at is null;
  if c.id is null then return; end if;
  update crates set opened_at = tnow(c.galaxy_id) where id = cid;
  perform earn(c.player_id, jpos(c.contents));
  perform stat_add(c.player_id, 'crates_opened');
end $$;

create or replace function prestige_of(plid uuid) returns int language plpgsql stable as $$
declare pl players; s numeric := 0; w jsonb := rule('prestige'); home_h numeric := 0;
begin
  select * into pl from players where id = plid;
  select coalesce(sum((w ->> 'planet')::numeric + (w ->> 'wonder')::numeric * wonders
      + (w ->> 'structure_level')::numeric * jsum(structures) + (w ->> 'station_level')::numeric * jsum(stations)), 0)
    into s from planets where owner_player = plid;
  s := s + (w ->> 'station_level')::numeric * (select coalesce(sum(outpost_level), 0) from nodes where outpost_owner = plid);
  s := s + rn('occupation', 'liberation_prestige') * coalesce((pl.stats ->> 'liberations')::numeric, 0);
  if exists (select 1 from planets where id = pl.home_planet and owner_player = plid) then home_h := harmony(pl.home_planet) * (w ->> 'harmony')::numeric; end if;
  s := s + home_h + (select coalesce(sum(fleet_strength(ships)), 0) from fleets where owner_player = plid) / (w ->> 'strength_div')::numeric;
  s := s + vu(pl.stock) / (w ->> 'stock_vu_div')::numeric;
  return floor(s)::int;
end $$;

create or replace function end_season(g uuid, winner uuid, reason text) returns void language plpgsql as $$
declare w uuid := winner; r record;
begin
  if (select status from galaxies where id = g) <> 'active' then return; end if;
  for r in select id from players where galaxy_id = g and status <> 'lobby' loop
    update players set prestige = prestige_of(r.id) where id = r.id;
  end loop;
  if w is null then
    select p.id into w from players p where p.galaxy_id = g and exists (select 1 from planets where owner_player = p.id)
      order by p.prestige desc, p.id limit 1;
  end if;
  update galaxies set status = 'ended', winner_player = w, ended_reason = reason where id = g;
  update timeline set done_at = tnow(g) where galaxy_id = g and done_at is null;
  perform news_add(g, 'season', null, 'FINAL EDITION: ' || coalesce(pname(w), 'Nobody') || ' wins the season by '
    || case reason when 'utopia' then 'Utopia' when 'hegemony' then 'Hegemony' else 'Prestige' end || '. Everyone else demands a recount.',
    jsonb_build_object('winner', w, 'reason', reason));
end $$;

create or replace function run_edicts(g uuid, d int) returns void language plpgsql as $$
declare gx galaxies; ed jsonb; opts jsonb; pick text; every int := rn('edicts', 'every_days'); r record; rnd_no int;
begin
  select * into gx from galaxies where id = g;
  ed := coalesce(gx.edict, '{}'::jsonb);
  if (ed ->> 'active') is not null and d > (ed ->> 'until_day')::int then ed := ed - 'active' - 'until_day'; end if;
  if (d + 1) % every = 0 then
    rnd_no := (d + 1) / every;
    select jsonb_agg(k) into opts from (
      select k from jsonb_object_keys(rule('edicts', 'list')) k order by rnd(gx.seed, 'edict' || rnd_no || k) limit rn('edicts', 'options')::int) o;
    ed := ed || jsonb_build_object('round', rnd_no, 'options', opts);
    perform news_add(g, 'edict', null, 'COUNCIL: the Fallen will vote on a new edict tomorrow.', jsonb_build_object('options', opts));
  end if;
  if d % every = 0 and ed ? 'options' then
    rnd_no := d / every;
    select v.choice into pick from votes v join players p on p.id = v.player_id
      where v.galaxy_id = g and v.round = rnd_no and p.status = 'exile' and (ed -> 'options') ? v.choice
      group by v.choice order by count(*) desc, rnd(gx.seed, 'tie' || rnd_no || v.choice) limit 1;
    if pick is null then
      select o into pick from jsonb_array_elements_text(ed -> 'options') o order by rnd(gx.seed, 'pick' || rnd_no || o) limit 1;
    end if;
    ed := (ed - 'options') || jsonb_build_object('active', pick, 'until_day', d + rn('edicts', 'duration_days')::int - 1);
    perform news_add(g, 'edict', null, 'EDICT: ' || replace(pick, '_', ' ') || ' is in force for three days.', jsonb_build_object('edict', pick));
    if pick = 'amnesty' then
      update planets set unrest = greatest(0, unrest + rn('edicts', 'list', 'amnesty', 'unrest')::int)
        where galaxy_id = g and founder_player <> owner_player;
    elsif pick = 'jubilee' then
      for r in select id, status from players where galaxy_id = g and status in ('active', 'exile') loop
        insert into crates (galaxy_id, player_id, day, contents, breakdown)
          values (g, r.id, d, jmul(rule('drop', 'base') - 'core', 1 + rn('drop', 'growth_per_day') * (d - 1)), '{"jubilee":true}');
      end loop;
    end if;
  end if;
  update galaxies set edict = ed where id = g;
end $$;

create or replace function run_revolt(p planets, d int) returns void language plpgsql as $$
declare rebels numeric := rn('occupation', 'revolt_base') + rn('occupation', 'revolt_per_day') * d; g uuid := p.galaxy_id;
begin
  if rebels > p.garrison then
    perform news_add(g, 'revolt', null, 'REVOLT: ' || p.name || ' throws out its occupiers. Fireworks, mostly aimed upward.', jsonb_build_object('planet', p.id));
    update planets set garrison = p.garrison * rn('occupation', 'liberated_garrison_share') where id = p.id;
    perform transfer_planet(p.id, p.founder_player, 'revolt');
  else
    update planets set unrest = greatest(0, unrest + rn('occupation', 'revolt_fail_unrest')::int),
      garrison = p.garrison * sqrt(greatest(0, 1 - power(rebels / greatest(p.garrison, 1), 2))) where id = p.id;
    perform news_add(g, 'revolt', null, 'UNREST: a revolt on ' || p.name || ' fails. The garrison bills the rebels for damages.', jsonb_build_object('planet', p.id));
  end if;
end $$;

create or replace function run_drop(g uuid) returns void language plpgsql as $$
declare gx galaxies; d int; ts timestamptz; p planets; nd nodes; pl players; cap numeric; share numeric; k text; v numeric;
  cont jsonb; parts jsonb; pd jsonb; b jsonb; amt numeric; core text; lots int; l1 int; ty jsonb; r record; cnt int; n int;
  need int; ok boolean; win uuid; why text; cm jsonb; bl jsonb := rule('burners', 'levels'); whole numeric; cid uuid; ccap int; have int; fid uuid;
begin
  update galaxies set day = day + 1 where id = g returning * into gx;
  d := gx.day; ts := tnow(g); cm := gx.core_mult;
  delete from effects where galaxy_id = g and expires_at is not null and expires_at <= ts;
  delete from pacts where galaxy_id = g and until <= ts;
  perform run_edicts(g, d);

  -- planets: unrest, revolts, defenders
  for p in select * from planets where galaxy_id = g loop
    if p.founder_player <> p.owner_player then
      update planets set unrest = greatest(0, unrest - rn('occupation', 'unrest_decay')::int) where id = p.id returning * into p;
      if p.unrest >= 100 then perform run_revolt(p, d); select * into p from planets where id = p.id; end if;
    end if;
    cap := militia_cap(p, d);
    update planets set militia = least(cap, greatest(militia, 0) + cap * rn('combat', 'militia_regen')) where id = p.id;
    cap := garrison_cap(p, d);
    update planets set garrison = least(cap, greatest(garrison, 0) + cap * rn('defense', 'garrison_regen')) where id = p.id;
  end loop;
  for pl in select * from players where galaxy_id = g and status = 'active' loop
    perform refresh_progress(pl.id);
  end loop;

  -- nodes: pools and outpost shares
  for nd in select * from nodes where galaxy_id = g and active loop
    share := case when nd.outpost_owner is not null and nd.outpost_level > 0
      then (rule('outposts', 'share') ->> (nd.outpost_level - 1))::numeric else 0 end;
    for k, v in select key, value::numeric from jsonb_each_text(nd.rate) loop
      cap := v * rn('map', 'pool_days', nd.kind);
      nd.pool := jsonb_set(nd.pool, array[k], to_jsonb(least(cap, coalesce((nd.pool ->> k)::numeric, 0) + v * (1 - share))));
      if share > 0 then nd.owed := jsonb_set(nd.owed, array[k], to_jsonb(coalesce((nd.owed ->> k)::numeric, 0) + v * share)); end if;
    end loop;
    update nodes set pool = nd.pool, owed = nd.owed where id = nd.id;
  end loop;

  -- players: burners, upkeep, traps, the crate, the Steward, spill, exile income
  for pl in select * from players where galaxy_id = g and status in ('active', 'exile') order by id loop
    for p in select * from planets where owner_player = pl.id loop
      b := p.burners;
      for k in select unnest(array['ember', 'brine', 'spore']) loop
        if (b -> k ->> 'lit')::boolean then
          amt := ceil((bl -> ((b -> k ->> 'level')::int - 1) ->> 'burn')::numeric * (cm ->> k)::numeric - 1e-9);
          if can_pay(pl.id, jsonb_build_object(k, amt)) then
            perform spend(pl.id, jsonb_build_object(k, amt));
            b := jsonb_set(b, array[k, 'drops'], to_jsonb((b -> k ->> 'drops')::int + 1));
          else
            b := jsonb_set(b, array[k, 'lit'], 'false');
            perform news_add(g, 'burner', pl.id, 'BLACKOUT: the ' || k || ' burner on ' || p.name || ' ran dry and went out.', jsonb_build_object('planet', p.id));
          end if;
        end if;
      end loop;
      update planets set burners = b where id = p.id;
    end loop;
    for r in select * from embargoes where from_player = pl.id loop
      b := jsonb_build_object('bux', rn('embargo', 'upkeep_bux_per_tier') * tier(pl.id));
      if can_pay(pl.id, b) then perform spend(pl.id, b);
      else
        delete from embargoes where from_player = r.from_player and to_player = r.to_player;
        perform news_add(g, 'embargo', null, 'MARKETS: ' || pl.handle || ' cannot afford to keep embargoing ' || pname(r.to_player) || '. It lapses.', null);
      end if;
    end loop;
    for r in select * from effects where galaxy_id = g and target_id = pl.id and key in ('weevils', 'idol') loop
      select * into pl from players where id = pl.id;
      if r.key = 'weevils' then
        perform spend(pl.id, jsonb_build_object('ore', floor((pl.stock ->> 'ore')::numeric * (r.value ->> 'share')::numeric),
                                               'fuel', floor((pl.stock ->> 'fuel')::numeric * (r.value ->> 'share')::numeric)));
        if coalesce(r.drops_left, 1) <= 1 then delete from effects where id = r.id;
        else update effects set drops_left = drops_left - 1 where id = r.id; end if;
      else
        perform spend(pl.id, jsonb_build_object('bux', floor((pl.stock ->> 'bux')::numeric * (r.value ->> 'share')::numeric)));
      end if;
    end loop;

    cont := '{}'; parts := '[]';
    if pl.status = 'exile' then
      cont := jmul(rule('drop', 'base') - 'core', (1 + rn('drop', 'growth_per_day') * (d - 1)) * rn('drop', 'exile_stipend_mult'));
    end if;
    for p in select * from planets where owner_player = pl.id order by founded_day, id loop
      pd := planet_drop(p, d);
      cont := jadd(cont, pd);
      parts := parts || jsonb_build_object('planet', p.id, 'name', p.name, 'gain', pd, 'harmony', harmony(p.id), 'combos', p.combos);
    end loop;
    for nd in select * from nodes where galaxy_id = g and outpost_owner = pl.id and outpost_level > 0 loop
      for k, v in select key, value::numeric from jsonb_each_text(nd.owed) loop
        whole := floor(v + 1e-9);
        if whole >= 1 then
          cont := jadd(cont, jsonb_build_object(k, whole));
          nd.owed := jsonb_set(nd.owed, array[k], to_jsonb(v - whole));
          if k = 'relic' then perform stat_add(pl.id, 'relics_found', whole); end if;
        end if;
      end loop;
      update nodes set owed = nd.owed where id = nd.id;
    end loop;
    insert into crates (galaxy_id, player_id, day, contents, breakdown) values (g, pl.id, d, cont, jsonb_build_object('planets', parts))
      returning id into cid;

    -- the Steward exports half of the day's core after 48 hours away
    if pl.status = 'active' and pl.steward_on and (pl.last_seen_at is null or pl.last_seen_at < ts - make_interval(hours => rn('market', 'steward', 'idle_hours')::int)) then
      for ty in select value from jsonb_each(rule('types')) loop
        core := ty ->> 'core';
        if not exists (select 1 from planets where owner_player = pl.id and rule('types', type) ->> 'core' = core) then continue; end if;
        lots := floor(coalesce((cont ->> core)::numeric, 0) * rn('market', 'steward', 'core_share') / rn('market', 'steward', 'lot'));
        if lots < 1 then continue; end if;
        cont := jadd(cont, jsonb_build_object(core, lots * rn('market', 'steward', 'lot')), -1);
        l1 := ceil(lots / 2.0);
        insert into offers (galaxy_id, maker_player, give, want, lots_left, note, steward, created_at, expires_at)
          values (g, pl.id, jsonb_build_object(core, rn('market', 'steward', 'lot')), jsonb_build_object(ty ->> 'left', rn('market', 'steward', 'lot')),
                  l1, 'Steward lot. Standard rate.', true, ts, ts + make_interval(days => rn('market', 'steward', 'keep_days')::int))
          returning id into fid;
        perform schedule(g, ts + make_interval(days => rn('market', 'steward', 'keep_days')::int), 'offer_expire', fid);
        if lots - l1 > 0 then
          insert into offers (galaxy_id, maker_player, give, want, lots_left, note, steward, created_at, expires_at)
            values (g, pl.id, jsonb_build_object(core, rn('market', 'steward', 'lot')), jsonb_build_object(ty ->> 'right', rn('market', 'steward', 'lot')),
                    lots - l1, 'Steward lot. Standard rate.', true, ts, ts + make_interval(days => rn('market', 'steward', 'keep_days')::int))
            returning id into fid;
          perform schedule(g, ts + make_interval(days => rn('market', 'steward', 'keep_days')::int), 'offer_expire', fid);
        end if;
      end loop;
      update crates set contents = cont where id = cid;
    end if;

    -- at most 14 crates wait in orbit: the oldest opens itself
    loop
      select count(*) into cnt from crates where player_id = pl.id and opened_at is null;
      exit when cnt <= rn('drop', 'max_banked_crates');
      perform open_crate((select id from crates where player_id = pl.id and opened_at is null order by day, id limit 1));
    end loop;

    if pl.status = 'exile' then
      update players set spite = least(rn('exile', 'spite_max')::int, spite + rn('exile', 'spite_per_day')::int) where id = pl.id;
      ccap := least(rn('exile', 'corsair', 'max_cap'), rn('exile', 'corsair', 'base_cap') + floor(d / 20.0) * rn('exile', 'corsair', 'cap_per_20_days'));
      select coalesce(sum(coalesce((ships ->> 'corsair')::int, 0)), 0) into have from fleets where owner_player = pl.id;
      if have < ccap then perform dock_ships(g, pl.id, 'exchange', null, '{"corsair":1}'); end if;
    end if;
  end loop;

  -- prestige, then both countdowns
  for pl in select * from players where galaxy_id = g and status <> 'lobby' loop
    update players set prestige = prestige_of(pl.id) where id = pl.id;
  end loop;
  select count(*) into n from planets where galaxy_id = g;
  for pl in select * from players where galaxy_id = g and status in ('active', 'exile') order by prestige desc, id loop
    ok := exists (select 1 from planets q where q.owner_player = pl.id and q.wonders >= 5 and wonders_online(q) >= 5
                  and harmony(q.id) >= rn('harmony', 'golden_age_min'));
    if ok and pl.utopia_count = 0 then
      perform news_add(g, 'countdown', null, 'GOLDEN AGE: ' || pl.handle || ' begins a Golden Age. Seven Drops to stop it.', jsonb_build_object('player', pl.id));
    end if;
    update players set utopia_count = case when ok then utopia_count + 1 else greatest(0, utopia_count - 1) end where id = pl.id;
    select count(*) into cnt from planets where owner_player = pl.id;
    need := coalesce(pl.hegemony_need, floor(n / 2.0)::int + 1);
    ok := cnt >= need;
    if ok and pl.hegemony_count = 0 then
      perform news_add(g, 'countdown', null, 'HEGEMONY: ' || pl.handle || ' holds most of the galaxy. Ten Drops to change that.', jsonb_build_object('player', pl.id));
    end if;
    update players set hegemony_count = case when ok then hegemony_count + 1 else greatest(0, hegemony_count - 1) end where id = pl.id;
    update players set hegemony_need = case when hegemony_count > 0 then need else null end where id = pl.id returning * into pl;
    if win is null and pl.utopia_count >= rn('season', 'utopia_countdown_days') then win := pl.id; why := 'utopia'; end if;
    if win is null and pl.hegemony_count >= rn('season', 'hegemony_countdown_days') then win := pl.id; why := 'hegemony'; end if;
  end loop;
  if win is not null then perform end_season(g, win, why); return; end if;

  for pl in select * from players where galaxy_id = g and status in ('active', 'exile') loop
    perform refresh_progress(pl.id);
  end loop;
  if d >= rn('season', 'days') then
    perform schedule(g, gx.started_at + make_interval(days => d), 'season_end');
  else
    perform schedule(g, gx.started_at + make_interval(days => d), 'drop');
  end if;
end $$;
