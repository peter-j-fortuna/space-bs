import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { boot, fails } from './harness.mjs';

const t = await boot();
const rules = JSON.parse(readFileSync(new URL('../supabase/rules.json', import.meta.url)));
const n = (v) => Number(v ?? 0);
const mine = (s) => s.planets.find(p => p.mine);
const all = JSON.stringify([...rules.unlocks.starter, ...Object.keys(rules.unlocks.hidden)]);
const unlockAll = (g) => t.sql(`update players set unlocked = $2::jsonb where galaxy_id = $1`, [g, all]);
const give = (u, stock) => t.sql(`update players set stock = stock || $2::jsonb where id = $1`, [u.id, JSON.stringify(stock)]);

test('gifts: delivery, every action, auto-open, effects, the cap', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await unlockAll(g);
  for (const u of users) await give(u, { bux: 5000, relic: 10, ember: 100, brine: 100, spore: 100 });
  let r = await a.rpc('send_gift', { g, to_: b.id, item: 'muffins', wrapper: 2, note: 'Enjoy.' });
  assert.equal(n(r.cost.bux), 80);
  let sa = await a.state();
  const fl = sa.gifts.flying[0];
  assert.ok(Math.abs((new Date(fl.arrive_at) - new Date(fl.sent_at)) / 3600000 - 12) < 0.01, 'twelve hours between neighbours');
  assert.equal((await c.state()).gifts.flying.length, 0, 'only sender and recipient see the parcel');
  await warp(12.1);
  let sb = await b.state();
  assert.equal(sb.gifts.inbox.length, 1); assert.equal(sb.gifts.inbox[0].claims, 'muffins'); assert.equal(sb.gifts.inbox[0].item, null);
  const h0 = mine(sb).harmony;
  await b.rpc('gift_action', { gift: sb.gifts.inbox[0].id, action: 'open' });
  assert.equal(mine(await b.state()).harmony, h0 + 10);
  // a trap in disguise, scanned, then returned to sender
  r = await a.rpc('send_gift', { g, to_: b.id, item: 'mimic', disguise: 'muffins', anonymous: true });
  assert.equal(n(r.cost.bux), 300);
  await fails(a.rpc('send_gift', { g, to_: b.id, item: 'weevils' }), 'BAD_INPUT');   // a trap needs a disguise
  await warp(12.1);
  sb = await b.state();
  let box = sb.gifts.inbox[0];
  assert.equal(box.from, null); assert.equal(box.claims, 'muffins');
  const scan = await b.rpc('gift_action', { gift: box.id, action: 'scan' });
  assert.ok(['suspicious', 'inconclusive'].includes(scan.result));
  await fails(b.rpc('gift_action', { gift: box.id, action: 'scan' }), 'CAPPED');
  const aBux = n((await a.state()).me.stock.bux);
  await b.rpc('gift_action', { gift: box.id, action: 'return' });
  await warp(12.1);
  sa = await a.state();
  assert.equal(n(sa.me.stock.bux), aBux - Math.min(Math.floor(aBux * 0.1), 500), 'a returned trap goes off on its sender');
  // regift, and auto-open after 48 hours
  await a.rpc('send_gift', { g, to_: b.id, item: 'glitter_bomb', disguise: 'fireworks' });
  await warp(12.1);
  box = (await b.state()).gifts.inbox[0];
  await b.rpc('gift_action', { gift: box.id, action: 'regift', regift_to: c.id, note: 'From me, definitely.' });
  await warp(12.1);
  let sc = await c.state();
  assert.equal(sc.gifts.inbox[0].from, b.id, 'the new recipient sees the regifter as the sender');
  await warp(48.1);
  sc = await c.state();
  assert.equal(sc.gifts.inbox.length, 0);
  assert.ok(sc.reports.some(x => x.kind === 'gift' && x.data?.trap), 'the box opened itself');
  assert.ok(n(sc.me.stats.traps_suffered) === 1);
  // the Cursed Idol chain
  await a.rpc('send_gift', { g, to_: b.id, item: 'cursed_idol', disguise: 'gnome' });
  await warp(12.1);
  box = (await b.state()).gifts.inbox[0];
  await b.rpc('gift_action', { gift: box.id, action: 'open' });
  const bux0 = n((await b.state()).me.stock.bux);
  await warp(24);
  sb = await b.state();
  assert.ok(n(sb.me.stock.bux) <= bux0 - Math.floor(bux0 * 0.04) + 1 && n(sb.me.stock.bux) < bux0, 'the Idol eats 4% of Bux at each Drop');
  assert.equal(sb.gifts.inbox[0].item, 'cursed_idol');
  await b.rpc('gift_action', { gift: box.id, action: 'regift', regift_to: c.id });
  assert.ok(!(await b.state()).me.effects.some(e => e.key === 'idol'));
  await warp(12.1);
  await c.rpc('gift_action', { gift: box.id, action: 'open' });
  await fails(c.rpc('gift_action', { gift: box.id, action: 'regift', regift_to: b.id }), 'BAD_TARGET');   // b has held it
  await c.rpc('gift_action', { gift: box.id, action: 'regift', regift_to: a.id });
  await warp(12.1);
  await a.rpc('gift_action', { gift: box.id, action: 'open' });
  const end = await a.rpc('gift_action', { gift: box.id, action: 'regift' });
  assert.equal(end.result, 'crumbled');
  for (let i = 0; i < 3; i++) await a.rpc('send_gift', { g, to_: c.id, item: 'muffins' });
  await fails(a.rpc('send_gift', { g, to_: c.id, item: 'muffins' }), 'CAPPED');      // three a day
  // scan odds over many seeded trials: 40% with no Sensor
  const hits = (await t.sql(`select count(*) filter (where rnd('seed', 'scan' || i) < 0.4) c from generate_series(1, 4000) i`))[0].c;
  assert.ok(Math.abs(n(hits) / 4000 - 0.4) < 0.03);
});

test('victory: counters rise and fall, Utopia at 7, Hegemony at 10, Prestige at the cap', async () => {
  const U = await t.galaxy();
  let [a, b, c] = U.users;
  await t.sql(`update planets set wonders = 5, structures = structures || '{"biodome":10}' where id = $1`, [a.planet]);
  await U.warp(24 * 3);
  let s = await a.state();
  assert.equal(s.players.find(p => p.id === a.id).utopia, 3);
  await t.sql(`update planets set offline = jsonb_build_object('w2', now() + time_offset + interval '30 hours') from galaxies gx where planets.id = $1 and gx.id = planets.galaxy_id`, [a.planet]);
  await U.warp(24);
  assert.equal((await a.state()).players.find(p => p.id === a.id).utopia, 2, 'a Wonder offline at the Drop costs a tick');
  await U.warp(24 * 5);
  s = await a.state();
  assert.equal(s.galaxy.status, 'ended'); assert.equal(s.galaxy.winner, a.id); assert.equal(s.galaxy.ended_reason, 'utopia');
  await fails(a.rpc('open_crates', { g: U.g }), 'GALAXY_ENDED');
  assert.equal(n((await t.sql(`select count(*) c from timeline where galaxy_id = $1 and done_at is null`, [U.g]))[0].c), 0);

  const H = await t.galaxy();
  [a, b, c] = H.users;
  await t.sql(`update planets set owner_player = $1 where id = $2`, [a.id, b.planet]);
  await H.warp(24 * 4);
  s = await a.state();
  assert.equal(s.players.find(p => p.id === a.id).hegemony, 4);
  await t.sql(`update planets set owner_player = $1 where id = $2`, [b.id, b.planet]);
  await H.warp(24);
  assert.equal((await a.state()).players.find(p => p.id === a.id).hegemony, 3);
  await t.sql(`update planets set owner_player = $1 where id = $2`, [a.id, b.planet]);
  await H.warp(24 * 7);
  s = await a.state();
  assert.equal(s.galaxy.status, 'ended'); assert.equal(s.galaxy.ended_reason, 'hegemony'); assert.equal(s.galaxy.winner, a.id);

  const P = await t.galaxy();
  [a, b, c] = P.users;
  await give(c, { ore: 4000000 });
  await P.warp(24 * 89.5);
  s = await a.state();
  assert.equal(s.galaxy.day, 90); assert.equal(s.galaxy.status, 'active');
  await P.warp(13);
  s = await a.state();
  assert.equal(s.galaxy.status, 'ended'); assert.equal(s.galaxy.ended_reason, 'cap'); assert.equal(s.galaxy.winner, c.id, 'the highest Prestige wins at the cap');
  assert.equal(s.me.crates.length, 14);
});

test('joining a season in progress: preview, catch-up, recomputed rates, shelter, frozen Hegemony threshold', async () => {
  const { g, code, users, warp } = await t.galaxy();
  const [a, b] = users;
  await warp(24 * 18);
  await t.sql(`update planets set owner_player = $1 where id = $2`, [a.id, b.planet]);   // a holds 2 of 3
  await warp(24);
  let s = await a.state();
  assert.equal(s.galaxy.day, 20);
  const heg = s.players.find(p => p.id === a.id).hegemony;
  assert.ok(heg >= 1); assert.equal(s.players.find(p => p.id === a.id).hegemony_need, 2);
  await t.sql(`update players set hegemony_count = 1 where id = $1`, [a.id]);
  const late = t.as(randomUUID()); await late.rpc('whoami');
  const peek = await late.rpc('peek_galaxy', { code });
  assert.equal(peek.day, 20); assert.equal(peek.member, false);
  assert.deepEqual(peek.free_colors, [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(peek.vacant.length, 9); assert.equal(peek.players.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(peek.catchup), (k, v) => typeof v === 'string' ? Number(v) : v), { crate: { ore: 896, fuel: 336, bux: 784, core: 269 }, tokens: 9 }, JSON.stringify(peek.catchup));
  assert.equal(n(peek.core_mult_if.forge.ember), 1.5);
  await fails(late.rpc('pick_planet', { g, seat: 0, ptype: 'forge', pname_: 'Latecomer', color: 5 }), 'BAD_INPUT');   // seat taken
  await fails(late.rpc('pick_planet', { g, seat: 4, ptype: 'forge', pname_: 'Latecomer', color: 1 }), 'BAD_INPUT');   // colour taken
  await late.rpc('pick_planet', { g, seat: 4, ptype: 'forge', pname_: 'Latecomer', color: 5 });
  const sl = await late.rpc('get_state', { g });
  assert.equal(sl.me.status, 'active'); assert.equal(sl.me.color, 5);
  assert.deepEqual(Object.fromEntries(Object.entries(sl.me.stock).map(([k, v]) => [k, n(v)])), { ore: 300, fuel: 120, bux: 200, ember: 60, brine: 0, spore: 0, relic: 0 });
  assert.deepEqual(Object.fromEntries(Object.entries(sl.me.crates[0].contents).map(([k, v]) => [k, n(v)])), { ore: 896, fuel: 336, bux: 784, ember: 269 });
  assert.equal(n(sl.me.inventory.tokens), 9);
  assert.equal(n(sl.galaxy.core_mult.ember), 1.5); assert.equal(n(sl.galaxy.core_mult.brine), 0.75);
  const der = sl.nodes.filter(x => x.kind === 'derelict' && x.active);
  assert.equal(der.length, 8); assert.equal(n(der[0].rate.relic), 0.3);
  assert.ok(sl.news[0].headline.startsWith('ARRIVALS'));
  const lp = sl.planets.find(p => p.mine);
  assert.ok(lp.no_raid && lp.no_invade);
  assert.ok(lp.militia_cap > 200, 'the caps follow the galaxy day');
  await t.sql(`select dock_ships($1, $2, 'planet', $3, '{"frigate":5}')`, [g, a.id, a.planet]);
  await give(a, { fuel: 9000 });
  await fails(a.rpc('launch_fleet', { g, from_: { kind: 'planet', id: a.planet }, ships: { frigate: 5 }, mission: 'raid', target: { kind: 'planet', id: lp.id }, options: {} }), 'TOO_EARLY');
  await warp(24);
  s = await a.state();
  assert.equal(s.players.find(p => p.id === a.id).hegemony, 2, 'a countdown already running keeps its threshold of 2');
  assert.equal(s.galaxy.settled, 4);
  await warp(24 * 3);
  await a.rpc('launch_fleet', { g, from_: { kind: 'planet', id: a.planet }, ships: { frigate: 5 }, mission: 'raid', target: { kind: 'planet', id: lp.id }, options: {} });
});

test('outposts, edicts and Exile tricks', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await unlockAll(g);
  await t.sql(`update players set inventory = inventory || '{"kits":1}' where id = $1`, [a.id]);
  await give(a, { fuel: 5000 });
  let s = await a.state();
  const home = s.planets.find(p => p.mine);
  const der = s.nodes.filter(x => x.kind === 'derelict' && x.active).sort((p, q) => Math.hypot(p.x - home.x, p.y - home.y) - Math.hypot(q.x - home.x, q.y - home.y))[0];
  assert.ok(Math.abs(Math.hypot(der.x - home.x, der.y - home.y) - 69.3) < 0.2);
  await a.rpc('launch_fleet', { g, from_: { kind: 'planet', id: a.planet }, ships: { hauler: 1 }, mission: 'deploy', target: { kind: 'node', id: der.id }, options: {} });
  await warp(28);
  s = await a.state();
  assert.equal(s.nodes.find(x => x.id === der.id).outpost_owner, a.id);
  await warp(24 * 9);
  await a.rpc('open_crates', { g });
  s = await a.state();
  assert.equal(n(s.me.stock.relic), 1, '40% of 0.3 Relics a day reaches a whole Relic on the ninth Drop');
  assert.ok(s.me.unlocked.includes('outpost_kit'));
  // edicts: options the day before every 7th day, in force on the 7th
  await warp(24 * 2);
  s = await a.state();
  assert.equal(s.galaxy.day, 13);
  assert.equal(s.galaxy.edict.options.length, 3);
  await t.sql(`update players set status = 'exile', spite = 12 where id = $1`, [c.id]);
  await c.rpc('vote_edict', { g, choice: s.galaxy.edict.options[1] });
  await warp(24);
  s = await a.state();
  assert.equal(s.galaxy.edict.active, s.galaxy.edict.options ? null : s.galaxy.edict.active);
  assert.ok(rules.edicts.list[s.galaxy.edict.active]);
  // tricks
  await c.rpc('exile_trick', { g, trick: 'rumor', text_: 'Zog waters down the Ember.' });
  assert.ok((await a.state()).news[0].headline.includes('anonymous source'));
  const fl = await a.rpc('launch_fleet', { g, from_: { kind: 'planet', id: a.planet }, ships: { hauler: 1 }, mission: 'gather', target: { kind: 'node', id: der.id }, options: {} });
  const before = new Date((await c.state()).fleets.find(f => f.id === fl.fleet).arrive_at);
  await c.rpc('exile_trick', { g, trick: 'hex', target: fl.fleet });
  await fails(c.rpc('exile_trick', { g, trick: 'tailwind', target: fl.fleet }), 'CAPPED');
  const after = new Date((await c.state()).fleets.find(f => f.id === fl.fleet).arrive_at);
  assert.ok(after > before);
  const bd = await a.rpc('build', { planet: a.planet, kind: 'structure', key: 'capitol', qty: 1 });
  await c.rpc('exile_trick', { g, trick: 'gremlins', target: a.id });
  const q = (await a.state()).planets.find(p => p.mine).queue[0];
  assert.ok(Math.abs((new Date(q.done_at) - new Date(bd.done_at)) / 3600000 - 6) < 0.01);
  await c.rpc('exile_trick', { g, trick: 'leak', target: b.id, text_: a.id });
  assert.ok((await b.state()).players.find(p => p.id === a.id).stock);
  await c.rpc('exile_trick', { g, trick: 'poltergeist', target: a.planet, text_: 'eyes' });
  assert.equal((await b.state()).planets.find(p => p.id === a.planet).fx[0].value, 'eyes');
  await t.sql(`update players set spite = 0 where id = $1`, [c.id]);
  await fails(c.rpc('exile_trick', { g, trick: 'rumor', text_: 'x' }), 'INSUFFICIENT');
  await warp(31);
  assert.equal((await a.state()).planets.find(p => p.mine).structures.capitol, 2);
});
