import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, fails } from './harness.mjs';

const t = await boot();
const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));

test('costs: the Mine fixture and core multipliers', async () => {
  const { g } = await t.galaxy();
  const cost = async (lv) => num((await t.sql(`select price(level_cost('mine', $1), $2, 'forge') c`, [lv, g]))[0].c);
  assert.deepEqual(await cost(1), { ore: 60, fuel: 10, bux: 30 });
  assert.deepEqual(await cost(4), { ore: 185, fuel: 30, bux: 90, ember: 10, brine: 10 });
  assert.deepEqual(await cost(6), { ore: 385, fuel: 65, bux: 190, ember: 25, brine: 20, spore: 20 });
  assert.deepEqual(await cost(10), { ore: 1700, fuel: 285, bux: 850, ember: 115, brine: 85, spore: 85 });
  const hours = (await t.sql(`select level_hours('mine', 4) h, level_hours('mine', 10) h10, yield_at('mine', 4) y, yield_at('mine', 10) y10`))[0];
  assert.equal(Number(hours.h).toFixed(1), '2.7'); assert.equal(Number(hours.h10).toFixed(1), '20.7');
  assert.equal(Number(hours.y), 200); assert.equal(Number(hours.y10), 800);
  const two = await t.galaxy(['forge', 'forge', 'tide', 'bloom']);
  const s = await two.users[0].state();
  assert.deepEqual(num(s.galaxy.core_mult), { ember: 1.5, brine: 0.75, spore: 0.75 });
  const c2 = num((await t.sql(`select price(level_cost('mine', 6), $1, 'forge') c`, [two.g]))[0].c);
  assert.equal(c2.ember, 38); assert.equal(c2.brine, 15);
});

test('drop math, crates, the spill and the Home Guard', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a] = users;
  let s = await a.state();
  assert.deepEqual(num(s.me.crates[0].contents), { ore: 115, fuel: 44, bux: 70, ember: 32 });
  assert.deepEqual(num(s.me.stock), { ore: 300, fuel: 120, bux: 200, ember: 60, brine: 0, spore: 0, relic: 0 });
  await warp(24);
  s = await a.state();
  assert.equal(s.galaxy.day, 2);
  assert.deepEqual(num(s.me.crates[1].contents), { ore: 116, fuel: 44, bux: 71, ember: 32 });
  const r = await a.rpc('open_crates', { g });
  assert.equal(r.opened, 2);
  s = await a.state();
  assert.equal(Number(s.me.stock.ore), 300 + 115 + 116);
  for (let i = 0; i < 16; i++) { await warp(24); await a.state(); }
  s = await a.state();
  assert.equal(s.me.crates.length, 14);
  assert.ok(Number(s.me.stock.ore) > 531, 'the oldest crates spilled into the stockpile');
  const p = s.planets.find(x => x.mine);
  const d = s.galaxy.day; const cap = 40 + 6 * d + 0.15 * d * d;
  assert.equal(p.militia_cap, Math.floor(cap * 1.28));
});

test('lazy tick: three days at once equals one day three times', async () => {
  const A = await t.galaxy(), B = await t.galaxy();
  await A.warp(72);
  for (let i = 0; i < 3; i++) await B.warp(24);
  const sa = await A.users[1].state(), sb = await B.users[1].state();
  assert.equal(sa.galaxy.day, 4); assert.equal(sb.galaxy.day, 4);
  assert.deepEqual(sa.me.crates.map(c => c.contents), sb.me.crates.map(c => c.contents));
  assert.deepEqual(sa.me.stock, sb.me.stock);
  const pa = sa.planets.find(x => x.mine), pb = sb.planets.find(x => x.mine);
  assert.equal(pa.militia, pb.militia); assert.equal(pa.garrison, pb.garrison);
});

test('the Steward lists core after 48 hours away and not before', async () => {
  const { g, users, warp } = await t.galaxy();
  await warp(47);
  let s = await users[0].state();
  assert.equal(s.offers.filter(o => o.steward).length, 0);
  await warp(26);  // user 1 and 2 have now been away past the day-4 Drop
  s = await users[0].state();
  const lots = s.offers.filter(o => o.steward && o.maker === users[1].id);
  assert.ok(lots.length >= 1, 'steward lots listed');
  assert.deepEqual(num(lots[0].give), { brine: 10 });
  assert.equal(s.offers.filter(o => o.steward && o.maker === users[0].id).length, 0, 'the present player keeps their core');
  await users[0].rpc('open_crates', { g });
  const want = Object.keys(lots[0].want)[0];
  if (want === 'ember') { await users[0].rpc('take_offer', { offer: lots[0].id, lots: 1 }); s = await users[0].state(); assert.equal(Number(s.me.stock.brine), 10); }
});

test('security: no table access, no anon RPCs except ping', async () => {
  await fails(t.sqlAs('authenticated', 'select * from players'), 'permission denied');
  await fails(t.sqlAs('authenticated', 'select * from rules'), 'permission denied');
  await fails(t.sqlAs('authenticated', `select spend(gen_random_uuid(), '{}')`), 'permission denied');
  await fails(t.sqlAs('anon', 'select whoami()'), 'permission denied');
  assert.ok((await t.sqlAs('anon', 'select ping() p'))[0].p);
  const { g, users } = await t.galaxy();
  const stranger = t.as('00000000-0000-4000-8000-000000000001'); await stranger.rpc('whoami');
  await fails(stranger.rpc('get_state', { g }), 'NOT_A_PLAYER');
  await fails(stranger.rpc('build', { planet: users[0].planet, kind: 'structure', key: 'mine', qty: 1 }), 'NOT_A_PLAYER');
  await fails(users[1].rpc('build', { planet: users[0].planet, kind: 'structure', key: 'mine', qty: 1 }), 'BAD_TARGET');
});
