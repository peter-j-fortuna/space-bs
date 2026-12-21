import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, fails } from './harness.mjs';

const t = await boot();
// Edicts are drawn from the seed and would make these exact numbers flaky (Solar Flare, Amnesty, Meteor Shower), so this file switches them off.
await t.sql(`update rules set data = jsonb_set(data, '{edicts,every_days}', '100000')`);
const n = (v) => Number(v ?? 0);
const dock = (g, u, ships, planet) => t.sql(`select dock_ships($1, $2, 'planet', $3, $4::jsonb)`, [g, u.id, planet ?? u.planet, JSON.stringify(ships)]);
const mine = (s) => s.planets.find(p => p.mine);
// Travel edicts (Solar Flare, Trade Winds) are drawn from the seed, so they are cleared before each launch to keep times exact.
const launch = async (u, ships, mission, target, options = {}, from) => {
  await t.sql(`update galaxies set edict = edict - 'active' where id = $1 and edict is not null`, [u.g]);
  return u.rpc('launch_fleet', { g: u.g, from_: from ?? { kind: 'planet', id: u.planet }, ships, mission, target, options });
};
const hours = (r) => Number(r.hours);

test('travel: times, fuel, loops, recall, slots', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b] = users;
  let s = await a.state();
  const belt = s.nodes.find(x => x.kind === 'belt' && x.planet === a.planet);
  let r = await launch(a, { hauler: 1 }, 'gather', { kind: 'node', id: belt.id }, { loop: true });
  assert.ok(Math.abs(hours(r) - 12) < 0.01); assert.equal(n(r.fuel), 9);     // 30 units at 2.5 an hour; 15 x 0.3 x 2
  r = await launch(a, { probe: 1 }, 'scout', { kind: 'planet', id: b.planet });
  assert.ok(Math.abs(hours(r) - 16) < 0.01); assert.equal(n(r.fuel), 12);    // 120 units at 7.5 an hour; 5 x 1.2 x 2
  await dock(g, a, { corvette: 2, frigate: 1, dropship: 1, dreadnought: 1 });
  await a.rpc('dev_grant', { g, stock: { fuel: 5000 } });
  await fails(launch(a, { corvette: 1 }, 'defend', { kind: 'planet', id: a.planet }), 'NO_SLOT');
  await warp(13);
  s = await a.state();
  const loop = s.fleets.find(f => f.mine && f.mission === 'gather');
  assert.equal(loop.status, 'returning'); assert.equal(n(loop.cargo.ore), 100);
  await warp(12);
  s = await a.state();
  assert.equal(n(s.me.stock.ore), 400, 'a Hauler loop brings home 100 Ore');
  assert.equal(s.fleets.find(f => f.mine && f.mission === 'gather').status, 'outbound', 'and relaunches itself');
  assert.ok(s.me.unlocked.includes('sensor'));
  assert.equal(s.me.snapshots.length, 1, 'the probe left a snapshot'); assert.ok(s.me.snapshots[0].stock);
  // speeds of the other classes to a neighbour, and recall
  await t.sql(`update galaxies set day = 30 where id = $1`, [g]);
  const cv = await launch(a, { corvette: 2 }, 'raid', { kind: 'planet', id: b.planet });
  assert.ok(Math.abs(hours(cv) - 120 / 3.5) < 0.01);
  await warp(10);
  await a.rpc('recall_fleet', { fleet: cv.fleet });
  s = await a.state();
  const back = s.fleets.find(f => f.id === cv.fleet);
  assert.equal(back.status, 'returning');
  assert.ok(Math.abs((new Date(back.arrive_at) - new Date(s.now)) / 3600000 - 10) < 0.05, 'home after as long as it had flown');
  await warp(10.1);
  const q = async (ships) => (await t.sql(`select 120 / fleet_speed($1::jsonb) h`, [JSON.stringify(ships)]))[0].h;
  assert.equal(Math.round(await q({ frigate: 1 })), 48); assert.equal(Math.round(await q({ dropship: 1, frigate: 3 })), 60); assert.equal(Math.round(await q({ dreadnought: 1 })), 69);
});

test('visibility: a third player sees nothing, the target sees it coming, intel reveals', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await dock(g, a, { corvette: 5 });
  await a.rpc('dev_grant', { g, stock: { fuel: 1000 } });
  await t.sql(`update galaxies set day = 30 where id = $1`, [g]);
  const r = await launch(a, { corvette: 5 }, 'raid', { kind: 'planet', id: b.planet });
  await warp(1);   // one hour out: beyond every sensor radius of 20
  const sc = await c.state(), sb = await b.state();
  assert.equal(sc.fleets.filter(f => f.owner_player === a.id).length, 0, 'a bystander sees no foreign fleet');
  assert.ok(!sc.planets.find(p => p.id === a.planet).structures, 'and no private planet fields');
  assert.equal(sc.players.find(p => p.id === a.id).stock, null);
  const seen = sb.fleets.find(f => f.id === r.fleet);
  assert.ok(seen, 'the target sees it from launch'); assert.equal(seen.size, 'S'); assert.equal(seen.ships, undefined, 'without Sensor 3 there is no composition');
  assert.ok(sb.reports.some(x => x.kind === 'warning'));
  await t.sql(`update planets set structures = structures || '{"sensor":3}' where id = $1`, [b.planet]);
  assert.equal(n((await b.state()).fleets.find(f => f.id === r.fleet).ships.corvette), 5);
  // a Listening Lily shows the sender everything
  await t.sql(`select add_effect($1, 'player', $2, 'intel', $3::jsonb, $2, now() + interval '3 days')`, [g, c.id, JSON.stringify({ on: a.id })]);
  const sc2 = await c.state();
  assert.ok(sc2.fleets.find(f => f.id === r.fleet).ships); assert.ok(sc2.planets.find(p => p.id === a.planet).structures);
  assert.ok(sc2.players.find(p => p.id === a.id).stock);
});

test('battle and raid: fractions, wipe, salvage, loot, vault, sabotage, shelter', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await dock(g, a, { frigate: 20, hauler: 2 });
  await a.rpc('dev_grant', { g, stock: { fuel: 50000 } });
  await fails(launch(a, { frigate: 20 }, 'raid', { kind: 'planet', id: b.planet }), 'TOO_EARLY');   // sheltered for 4 days
  await warp(24 * 4);
  await fails(launch(a, { frigate: 20 }, 'invade', { kind: 'planet', id: b.planet }), 'BAD_INPUT'); // no Dropships
  await t.sql(`update players set stock = '{"ore":1000,"fuel":1000,"bux":1000,"ember":0,"brine":400,"spore":0,"relic":10}' where id = $1`, [b.id]);
  await t.sql(`update planets set structures = structures || '{"vault":5}', militia = 100 where id = $1`, [b.planet]);
  const r = await launch(a, { frigate: 20, hauler: 2 }, 'raid', { kind: 'planet', id: b.planet }, { objective: 'loot' });
  await warp(48.1);
  let s = await a.state();
  const rep = s.reports.find(x => x.kind === 'battle').data;
  assert.equal(rep.win, true);
  const frac = Math.sqrt(1 - (rep.defender.strength / rep.attacker.strength) ** 2);
  const kept = n(rep.attacker.after.frigate);
  assert.ok(kept === Math.floor(20 * frac) || kept === Math.ceil(20 * frac), 'the winner keeps the square-root fraction');
  let sb = await b.state();
  assert.equal(mine(sb).militia <= mine(sb).militia_cap * 0.26, true, 'the loser is wiped, then refills by a quarter a Drop');
  const fleet = s.fleets.find(f => f.id === r.fleet);
  assert.equal(fleet.status, 'returning');
  // unprotected share is 50% (Vault 5 protects half); a raid takes at most half of that: 25% of each, core first, within cargo
  const cargo = fleet.cargo; const space = kept * 30 + n(rep.attacker.after.hauler) * 150;
  assert.equal(n(cargo.brine), Math.min(100, space));
  assert.ok(n(cargo.brine) + n(cargo.relic) + n(cargo.fuel) + n(cargo.ore) + n(cargo.bux) <= space);
  assert.equal(n(sb.me.stock.brine), 400 - n(cargo.brine));
  assert.equal(mine(sb).harmony, 40, 'a raid costs 10 Harmony');
  assert.ok(sb.me.unlocked.includes('vault'));
  // sabotage keeps a Wonder offline across two Drops
  await t.sql(`update planets set wonders = 5, militia = 0 where id = $1`, [b.planet]);
  await dock(g, c, { frigate: 10 }); await c.rpc('dev_grant', { g, stock: { fuel: 5000 } });
  await launch(c, { frigate: 10 }, 'raid', { kind: 'planet', id: b.planet }, { objective: 'sabotage', sabotage_target: 'w3' });
  await warp(48.1);
  assert.equal((await b.state()).planets.find(p => p.id === b.planet).wonders_online, 4);
  await warp(47);
  assert.equal((await b.state()).planets.find(p => p.id === b.planet).wonders_online, 4);
  await warp(2);
  assert.equal((await b.state()).planets.find(p => p.id === b.planet).wonders_online, 5);
  // a lost battle wipes the attacker and the defender keeps its fraction
  await t.sql(`update planets set militia = 500 where id = $1`, [b.planet]);
  await dock(g, c, { corvette: 3 });
  const lost = await launch(c, { corvette: 3 }, 'raid', { kind: 'planet', id: b.planet });
  await warp(35);
  const sc = await c.state();
  assert.equal(sc.fleets.find(f => f.id === lost.fleet), undefined);
  assert.equal(sc.reports.find(x => x.kind === 'battle').data.win, false);
  assert.equal((await t.sql(`select rnd('seed', 'k') = rnd('seed', 'k') same`))[0].same, true);
});

test('invasion, exile, occupation, revolt, release and liberation', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await dock(g, a, { frigate: 12, dropship: 8 });
  await a.rpc('dev_grant', { g, stock: { fuel: 50000, spore: 500, bux: 5000 } });
  await warp(24 * 5);
  await fails(launch(a, { frigate: 12, dropship: 8 }, 'invade', { kind: 'planet', id: b.planet }), 'TOO_EARLY');   // sheltered from invasion for 9 days
  await warp(24 * 4);
  await t.sql(`update players set stock = '{"ore":1000,"fuel":600,"bux":800,"ember":0,"brine":200,"spore":0,"relic":4}' where id = $1`, [b.id]);
  const aBefore = (await a.state()).me.stock;
  const inv = await launch(a, { frigate: 12, dropship: 8 }, 'invade', { kind: 'planet', id: b.planet });
  await warp(60.1);
  let sa = await a.state(), sb = await b.state();
  const pb = sa.planets.find(p => p.id === b.planet);
  assert.equal(pb.owner, a.id); assert.equal(pb.occupied, true);
  assert.equal(sb.me.status, 'exile');
  assert.ok(n(sa.me.stock.brine) >= 100, 'half of the loser\'s stockpile came along');
  assert.equal(n(sb.me.stock.ore) >= 500, true);
  assert.ok(sb.fleets.some(f => f.mine && f.loc_kind === 'exchange' && n(f.ships.corsair) === 3), 'an Exile starts with three Corsairs at the Exchange');
  assert.ok(sa.news.some(x => x.headline.startsWith('CONQUEST')) && sa.news.some(x => x.headline.startsWith('EXILE')));
  assert.ok(pb.unrest <= 60 && pb.unrest >= 52);
  assert.equal(sa.players.find(p => p.id === a.id).hegemony >= 0, true);
  // occupation
  const u0 = (await a.state()).planets.find(p => p.id === b.planet).unrest;
  await t.sql(`update players set spite = 12 where id = $1`, [b.id]);
  await b.rpc('exile_trick', { g, trick: 'sabotage', target: b.planet });
  await fails(b.rpc('exile_trick', { g, trick: 'sabotage', target: b.planet }), 'TOO_EARLY');
  assert.equal((await a.state()).planets.find(p => p.id === b.planet).unrest, u0 + 12);
  await a.rpc('pacify', { planet: b.planet });
  await fails(a.rpc('pacify', { planet: b.planet }), 'TOO_EARLY');
  assert.equal((await a.state()).planets.find(p => p.id === b.planet).unrest, u0 - 3);
  // a revolt that fails, then one that wins
  await t.sql(`update planets set unrest = 104, garrison = 5000 where id = $1`, [b.planet]);
  await warp(24);
  let p = (await a.state()).planets.find(x => x.id === b.planet);
  assert.equal(p.owner, a.id); assert.equal(p.unrest, 70);
  await t.sql(`update planets set unrest = 104, garrison = 10 where id = $1`, [b.planet]);
  await warp(24);
  sb = await b.state();
  p = sb.planets.find(x => x.id === b.planet);
  assert.equal(p.owner, b.id); assert.equal(p.unrest, 0); assert.equal(sb.me.status, 'active');
  // conquer again, then release
  await dock(g, a, { frigate: 30, dropship: 20 });
  await t.sql(`update planets set shelter_broken = true where id = $1`, [b.planet]);
  await launch(a, { frigate: 30, dropship: 20 }, 'invade', { kind: 'planet', id: b.planet });
  await warp(60.1);
  assert.equal((await a.state()).planets.find(x => x.id === b.planet).owner, a.id);
  await a.rpc('release_planet', { planet: b.planet });
  assert.equal((await b.state()).me.status, 'active');
  // conquer once more; the third player liberates
  await dock(g, a, { frigate: 40, dropship: 30 });
  await launch(a, { frigate: 40, dropship: 30 }, 'invade', { kind: 'planet', id: b.planet });
  await warp(60.1);
  assert.equal((await a.state()).planets.find(x => x.id === b.planet).owner, a.id);
  await dock(g, c, { frigate: 200, dropship: 60 }); await c.rpc('dev_grant', { g, stock: { fuel: 90000 } });
  await launch(c, { frigate: 200, dropship: 60 }, 'invade', { kind: 'planet', id: b.planet }, { intent: 'liberate' });
  await warp(60.1);
  const sc = await c.state();
  assert.equal(sc.planets.find(x => x.id === b.planet).owner, b.id);
  assert.equal(n(sc.me.stats.liberations), 1);
  assert.equal((await b.state()).me.status, 'active');
  const neg = await t.sql(`select count(*) c from players p, jsonb_each_text(p.stock) s where p.galaxy_id = $1 and s.value::numeric < 0`, [g]);
  assert.equal(n(neg[0].c), 0);
});
