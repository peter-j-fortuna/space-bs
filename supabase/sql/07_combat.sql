-- Battles, raids, invasions.

create or replace function ship_vu(cls text) returns numeric language sql stable as $$
  select case when cls = 'corsair' then 60 else coalesce((
    select sum(value::numeric * coalesce(rn('value_units', key), 3)) from jsonb_each_text(rule('ships', cls, 'cost'))), 0) end $$;

create or replace function ships_vu(s jsonb) returns numeric language sql stable as
$$ select coalesce(sum(value::numeric * ship_vu(key)), 0) from jsonb_each_text(coalesce(s, '{}'::jsonb)) $$;

create or replace function keep_ships(s jsonb, frac numeric, seed text, salt text) returns jsonb language sql stable as $$
  select jpos(coalesce(jsonb_object_agg(key, floor(value::numeric * frac + rnd(seed, salt || key))), '{}'::jsonb))
  from jsonb_each_text(coalesce(s, '{}'::jsonb)) $$;

create or replace function pay_bounty(g uuid, target_p uuid, killer uuid, destroyed numeric, whole boolean default false) returns void language plpgsql as $$
declare b record; pay numeric;
begin
  if target_p is null or killer is null or killer = target_p then return; end if;
  for b in select * from bounties where galaxy_id = g and target = target_p and poster <> killer and pot > 0 loop
    pay := case when whole then b.pot else least(b.pot, floor(destroyed * rn('bounty', 'payout_share'))) end;
    if pay > 0 then
      perform earn(killer, jsonb_build_object('bux', pay));
      update bounties set pot = pot - pay where id = b.id;
      perform news_add(g, 'bounty', null, 'BOUNTY: ' || pname(killer) || ' collects ' || pay || ' Bux for services rendered against ' || pname(target_p) || '.', null);
    end if;
  end loop;
  delete from bounties where galaxy_id = g and pot <= 0;
end $$;

-- One comparison of two totals. Applies the losses and returns the report that the client replays.
create or replace function battle(g uuid, fid uuid, tk text, ti uuid, seq bigint, mode text) returns jsonb language plpgsql as $$
declare f fleets; seed text; a_raw numeric; a numeric; ca numeric := 1; roll numeric; p planets; nd nodes; def_owner uuid;
  d_ships numeric := 0; plat numeric := 0; mil numeric := 0; ost numeric := 0; mult numeric := 1; d_raw numeric; d numeric; win boolean; frac numeric;
  r record; after_ jsonb; before_def jsonb := '[]'; after_def jsonb := '[]'; lost_vu numeric := 0; salvage numeric := 0; rep jsonb; place text;
  ts timestamptz; mil_after numeric := 0; sh int := 0;
begin
  select * into f from fleets where id = fid;
  select galaxies.seed into seed from galaxies where id = g;
  ts := tnow(g);
  a_raw := fleet_strength(f.ships);
  if coalesce((f.ships ->> 'corvette')::int, 0) >= 5 and coalesce((f.ships ->> 'frigate')::int, 0) >= 5 and coalesce((f.ships ->> 'dreadnought')::int, 0) >= 1 then
    ca := rn('fleet_combos', 'combined_arms', 'effect', 'strength'); end if;
  roll := 1 - rn('combat', 'rng_spread') + 2 * rn('combat', 'rng_spread') * rnd(seed, 'battle' || seq);
  a := a_raw * ca * roll;
  if tk = 'planet' then
    select * into p from planets where id = ti;
    def_owner := p.owner_player; place := p.name;
    if st_lvl(p, 'platform') > 0 and not eff_has(g, p.owner_player, 'platforms_off') then
      plat := (rule('stations', 'platform', 'strength') ->> (st_lvl(p, 'platform') - 1))::numeric; end if;
    mil := greatest(p.militia, 0);
    if not eff_has(g, p.owner_player, 'shield_off') then
      sh := lvl(p, 'shield');
      mult := 1 + (rn('defense', 'shield_per_level') + case when p.type = 'tide' then rn('perks', 'tide', 'shield_per_level_bonus') else 0 end) * sh;
    end if;
    if p.combos ? 'iron_wall' then mult := mult * rn('combos', 'iron_wall', 'effect', 'defense'); end if;
    if eff_has(g, p.owner_player, 'defense') then mult := mult * rn('gifts', 'genuine', 'daisies', 'effect', 'defense_mult'); end if;
  else
    select * into nd from nodes where id = ti;
    def_owner := nd.outpost_owner; place := 'a ' || replace(nd.kind, 'frontier_', '') || ' site';
    if nd.outpost_owner is not null and nd.outpost_owner <> f.owner_player and nd.outpost_level > 0 then
      ost := (rule('outposts', 'strength') ->> (nd.outpost_level - 1))::numeric; end if;
  end if;
  for r in select * from fleets where galaxy_id = g and status = 'docked' and loc_kind = tk and loc_id = ti and owner_player <> f.owner_player loop
    d_ships := d_ships + fleet_strength(r.ships);
    before_def := before_def || jsonb_build_object('player', r.owner_player, 'ships', r.ships);
  end loop;
  d_raw := d_ships + plat + mil + ost;
  d := d_raw * mult;
  win := a > d;
  if win then
    frac := sqrt(greatest(0, 1 - power(d / greatest(a, 0.0001), 2)));
    after_ := keep_ships(f.ships, frac, seed, 'a' || seq);
    for r in select * from fleets where galaxy_id = g and status = 'docked' and loc_kind = tk and loc_id = ti and owner_player <> f.owner_player loop
      lost_vu := lost_vu + ships_vu(r.ships);
      perform pay_bounty(g, r.owner_player, f.owner_player, ships_vu(r.ships));
      delete from fleets where id = r.id;
    end loop;
    if tk = 'planet' then
      update planets set militia = 0,
        offline = case when plat > 0 then offline || jsonb_build_object('platform', ts + make_interval(hours => rn('combat', 'platform_offline_hours')::int)) else offline end
        where id = ti;
    end if;
    salvage := floor(d_raw * rn('combat', 'relic_per_strength_destroyed'));
    update fleets set ships = after_ where id = fid;
    if salvage > 0 then perform earn(f.owner_player, jsonb_build_object('relic', salvage)); perform stat_add(f.owner_player, 'relics_found', salvage); end if;
    perform stat_add(f.owner_player, 'battles_won');
    perform stat_add(f.owner_player, 'strength_destroyed', d_raw);
  else
    frac := sqrt(greatest(0, 1 - power(a / greatest(d, 0.0001), 2)));
    for r in select * from fleets where galaxy_id = g and status = 'docked' and loc_kind = tk and loc_id = ti and owner_player <> f.owner_player loop
      update fleets set ships = keep_ships(r.ships, frac, seed, 'd' || seq || r.id::text) where id = r.id returning ships into after_;
      after_def := after_def || jsonb_build_object('player', r.owner_player, 'ships', after_);
      if after_ = '{}'::jsonb then delete from fleets where id = r.id; end if;
    end loop;
    if tk = 'planet' then
      mil_after := mil * frac;
      update planets set militia = mil_after where id = ti;
    end if;
    after_ := '{}';
    salvage := floor(a_raw * rn('combat', 'relic_per_strength_destroyed'));
    if def_owner is not null then
      if salvage > 0 then perform earn(def_owner, jsonb_build_object('relic', salvage)); perform stat_add(def_owner, 'relics_found', salvage); end if;
      perform stat_add(def_owner, 'battles_won');
      perform stat_add(def_owner, 'strength_destroyed', a_raw);
      perform pay_bounty(g, f.owner_player, def_owner, ships_vu(f.ships));
    end if;
    delete from fleets where id = fid;
  end if;
  rep := jsonb_build_object('win', win, 'mode', mode, 'place', jsonb_build_object('kind', tk, 'id', ti, 'name', place),
    'attacker', jsonb_build_object('player', f.owner_player, 'before', f.ships, 'after', after_, 'strength', round(a)),
    'defender', jsonb_build_object('player', def_owner, 'strength', round(d), 'fleets_before', before_def, 'fleets_after', after_def,
      'militia_before', round(mil), 'militia_after', round(mil_after), 'platform', plat, 'outpost', ost, 'shield', sh),
    'salvage', salvage);
  perform news_add(g, 'battle', f.owner_player, 'BATTLE: your fleet ' || case when win then 'won' else 'was lost' end || ' at ' || place || '.', rep);
  if def_owner is not null then
    perform news_add(g, 'battle', def_owner, 'BATTLE: ' || pname(f.owner_player) || case when win then ' broke through' else ' was beaten off' end || ' at ' || place || '.', rep);
  end if;
  if tk = 'planet' then
    perform news_add(g, 'war', null, 'WAR: ' || pname(f.owner_player) || case when win then ' wins' else ' loses' end || ' a battle over ' || place || '.', null);
  end if;
  return rep;
end $$;

create or replace function resolve_attack(fid uuid, seq bigint) returns void language plpgsql as $$
declare f fleets; g uuid; tk text; ti uuid; p planets; nd nodes; rep jsonb; ts timestamptz; victim uuid; vp players; np int; prot numeric; left_ numeric;
  ord text[]; k text; take numeric; loot jsonb := '{}'; tgt text; troops numeric; gar numeric; drops int; new_owner uuid; liberate boolean := false; me uuid; seed text;
begin
  select * into f from fleets where id = fid;
  g := f.galaxy_id; ts := tnow(g); me := f.owner_player; tk := f.target ->> 'kind'; ti := (f.target ->> 'id')::uuid;
  select galaxies.seed into seed from galaxies where id = g;
  if tk = 'planet' then
    select * into p from planets where id = ti;
    if p.owner_player = me then
      perform dock_ships(g, me, 'planet', ti, f.ships); delete from fleets where id = fid; return;
    end if;
    victim := p.owner_player;
  else
    select * into nd from nodes where id = ti;
    victim := nd.outpost_owner;
  end if;
  rep := battle(g, fid, tk, ti, seq, f.mission);
  if not (rep ->> 'win')::boolean then
    if victim is not null then perform refresh_progress(victim); end if;
    return;
  end if;
  select * into f from fleets where id = fid;

  if tk = 'node' then
    if nd.outpost_owner is not null and nd.outpost_owner <> me then
      perform pay_bounty(g, nd.outpost_owner, me, vu(rule('outposts', 'kit_cost')) * nd.outpost_level);
      if nd.outpost_level > 1 then
        update nodes set outpost_owner = me, outpost_level = outpost_level - 1, owed = '{}' where id = ti;
        perform news_add(g, 'outpost', null, 'FRONTIER: ' || pname(me) || ' seizes an outpost from ' || pname(victim) || '.', jsonb_build_object('node', ti));
      else
        update nodes set outpost_owner = null, outpost_level = 0, owed = '{}' where id = ti;
        perform news_add(g, 'outpost', null, 'FRONTIER: ' || pname(me) || ' flattens an outpost belonging to ' || pname(victim) || '.', jsonb_build_object('node', ti));
      end if;
      delete from builds where node_id = ti;
    end if;
    perform send_home(fid);
    perform refresh_progress(me);
    return;
  end if;

  select * into p from planets where id = ti;
  select * into vp from players where id = victim;
  select count(*) into np from planets where owner_player = victim;

  if f.mission = 'raid' then
    if coalesce(f.options ->> 'objective', 'loot') = 'sabotage' then
      tgt := f.options ->> 'sabotage_target';
      if tgt is not null and (p.structures ? tgt or p.stations ? tgt or (tgt ~ '^w[1-5]$' and substr(tgt, 2)::int <= p.wonders)) then
        update planets set offline = offline || jsonb_build_object(tgt, ts + make_interval(hours => rn('raid', 'sabotage_hours')::int)) where id = ti;
        perform news_add(g, 'raid', null, 'SABOTAGE: something important on ' || p.name || ' stops working. ' || pname(me) || ' denies everything.', jsonb_build_object('planet', ti, 'target', tgt));
      end if;
    else
      prot := case when lvl(p, 'vault') > 0 then least(1, rn('vault', 'base') + rn('vault', 'per_level') * lvl(p, 'vault')) else 0 end;
      left_ := fleet_cargo(f.ships);
      ord := coalesce((select array_agg(x) from jsonb_array_elements_text(f.options -> 'loot_order') x), array[]::text[])
             || array['ember', 'brine', 'spore', 'relic', 'fuel', 'ore', 'bux'];
      foreach k in array ord loop
        if loot ? k or not (vp.stock ? k) then continue; end if;
        take := least(left_, floor((vp.stock ->> k)::numeric / greatest(np, 1) * (1 - prot) * rn('raid', 'loot_share')));
        if take >= 1 then loot := loot || jsonb_build_object(k, take); left_ := left_ - take; end if;
      end loop;
      if loot <> '{}'::jsonb then
        perform spend(victim, loot);
        update fleets set cargo = jadd(cargo, loot) where id = fid;
      end if;
      perform news_add(g, 'raid', null, 'RAID: ' || pname(me) || ' helps themselves to the warehouses of ' || p.name || '.', jsonb_build_object('planet', ti));
      perform news_add(g, 'raid', victim, 'RAIDED: ' || pname(me) || ' took ' || coalesce((select string_agg(value || ' ' || key, ', ') from jsonb_each_text(loot)), 'nothing') || ' from ' || p.name || '.', jsonb_build_object('loot', loot));
    end if;
    perform add_effect(g, 'planet', ti, 'raided', 'true', me, ts + make_interval(days => rn('raid', 'harmony_days')::int));
    perform stat_add(victim, 'raids_suffered');
    perform send_home(fid);
    perform refresh_progress(me); perform refresh_progress(victim);
    return;
  end if;

  -- invade: land the troops
  drops := coalesce((f.ships ->> 'dropship')::int, 0);
  troops := drops * rn('ships', 'dropship', 'troops') * coalesce((f.options ->> 'troop_mult')::numeric, 1);
  gar := greatest(p.garrison, 0);
  if troops <= gar then
    update planets set garrison = gar * sqrt(greatest(0, 1 - power(troops / greatest(gar, 0.0001), 2))) where id = ti;
    update fleets set ships = jpos(ships - 'dropship') where id = fid;
    perform news_add(g, 'war', null, 'WAR: the landing on ' || p.name || ' fails. ' || pname(me) || ' loses every Dropship.', jsonb_build_object('planet', ti));
    perform send_home(fid);
    perform refresh_progress(me); perform refresh_progress(victim);
    return;
  end if;
  if p.founder_player <> p.owner_player and (me = p.founder_player or f.options ->> 'intent' = 'liberate') then
    liberate := true; new_owner := p.founder_player;
  else
    new_owner := me;
  end if;
  update planets set garrison = troops * sqrt(greatest(0, 1 - power(gar / troops, 2))) where id = ti;
  -- half of the loser's stockpile share for this planet
  select coalesce(jsonb_object_agg(key, floor(value::numeric / greatest(np, 1) * rn('occupation', 'loot_share'))), '{}'::jsonb) into loot from jsonb_each_text(vp.stock);
  loot := jpos(loot);
  perform spend(victim, loot);
  perform earn(me, loot);
  perform pay_bounty(g, victim, me, 0, true);
  perform add_effect(g, 'player', me, 'invader', 'true', me, ts + make_interval(days => rn('occupation', 'invade_harmony_days')::int));
  if liberate then
    perform news_add(g, 'war', null, 'LIBERATION: ' || pname(me) || ' frees ' || p.name || ' and hands it back to ' || pname(p.founder_player) || '.', jsonb_build_object('planet', ti));
    if me <> p.founder_player then perform stat_add(me, 'liberations'); end if;
    perform transfer_planet(ti, new_owner, 'liberation');
    if me = new_owner then
      perform dock_ships(g, me, 'planet', ti, f.ships); delete from fleets where id = fid;
    else
      perform send_home(fid);
    end if;
  else
    perform news_add(g, 'war', null, 'CONQUEST: ' || p.name || ' falls to ' || pname(me) || '. ' || pname(victim) || ' is reviewing their options.', jsonb_build_object('planet', ti, 'to', me));
    perform transfer_planet(ti, new_owner, 'conquest');
    perform dock_ships(g, me, 'planet', ti, f.ships); delete from fleets where id = fid;
  end if;
  perform refresh_progress(me); perform refresh_progress(victim);
end $$;
