import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boot, fails } from './harness.mjs';

const t = await boot();
const rules = JSON.parse(readFileSync(new URL('../supabase/rules.json', import.meta.url)));
const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
const rich = { ore: 500000, fuel: 500000, bux: 500000, ember: 50000, brine: 50000, spore: 50000, relic: 500 };
const mine = (s) => s.planets.find(p => p.mine);
const setPlanet = (id, patch) => t.sql(`update planets set structures = structures || $2::jsonb where id = $1`, [id, JSON.stringify(patch)]);
const refresh = (pid) => t.sql(`select refresh_progress($1)`, [pid]);

test('building: cost, queue, slots, caps, cancel, rush', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a] = users;
  await fails(a.rpc('build', { planet: a.planet, kind: 'structure', key: 'mine', qty: 1 }), 'CAPPED');   // nothing may exceed the Capitol
  let r = await a.rpc('build', { planet: a.planet, kind: 'structure', key: 'capitol', qty: 1 });
  assert.deepEqual(num(r.cost), { ore: 220, fuel: 45, bux: 145, ember: 10 });
  let s = await a.state();
  assert.equal(Number(s.me.stock.ore), 300 - 220);
  assert.equal(mine(s).queue.length, 1);
  await fails(a.rpc('build', { planet: a.planet, kind: 'structure', key: 'capitol', qty: 1 }), 'NO_SLOT');
  await fails(a.rpc('build', { planet: a.planet, kind: 'structure', key: 'sensor', qty: 1 }), 'LOCKED');
  const c = await a.rpc('cancel_build', { build: r.build });
  assert.equal(Number(c.refund.ore), 176);
  assert.equal(Number((await a.state()).me.stock.ore), 80 + 176);
  await a.rpc('dev_grant', { g, stock: rich });
  r = await a.rpc('build', { planet: a.planet, kind: 'structure', key: 'capitol', qty: 1 });
  const rush = await a.rpc('rush_build', { build: r.build, use_token: false });
  assert.equal(Number(rush.cost.bux), 12 * 1 * 3);   // 2.8 hours left rounds up to 3, tier 1
  s = await a.state();
  assert.equal(mine(s).structures.capitol, 2);
  assert.ok(s.me.unlocked.includes('pizza'), 'rushing once unlocks Overtime Pizza');
  await a.rpc('build', { planet: a.planet, kind: 'structure', key: 'mine', qty: 1 });
  await a.rpc('build', { planet: a.planet, kind: 'structure', key: 'refinery', qty: 1 });
  await fails(a.rpc('build', { planet: a.planet, kind: 'structure', key: 'extractor', qty: 1 }), 'NO_SLOT');
  await warp(1.5);
  s = await a.state();
  assert.equal(mine(s).structures.mine, 2); assert.equal(mine(s).structures.refinery, 2);
  assert.ok(s.reports.some(n => n.kind === 'build'));
  // ships queue one after another
  await setPlanet(a.planet, { shipyard: 2 });
  await t.sql(`update players set unlocked = unlocked || '["corvette"]' where id = $1`, [a.id]);
  const b1 = await a.rpc('build', { planet: a.planet, kind: 'ship', key: 'corvette', qty: 3 });
  const b2 = await a.rpc('build', { planet: a.planet, kind: 'ship', key: 'hauler', qty: 1 });
  assert.ok(new Date(b2.done_at) > new Date(b1.done_at));
  assert.equal(Number(b1.cost.ember), 24);
  await warp(12);
  s = await a.state();
  const docked = s.fleets.find(f => f.mine && f.status === 'docked');
  assert.equal(Number(docked.ships.corvette), 3); assert.equal(Number(docked.ships.hauler), 2);
});

test('unlocks: every hidden item opens under its requirement and not otherwise', async () => {
  const { g, users } = await t.galaxy();
  const [a] = users;
  const reset = async () => {
    await t.sql(`update players set unlocked = $2::jsonb, stats = '{}', stock = '{"ore":0,"fuel":0,"bux":0,"ember":0,"brine":0,"spore":0,"relic":0}' where id = $1`, [a.id, JSON.stringify(rules.unlocks.starter)]);
    await t.sql(`update planets set structures = '{"capitol":1,"mine":1,"refinery":1,"extractor":1}', wonders = 0 where id = $1`, [a.planet]);
  };
  const apply = async (req) => {
    for (const [k, v] of Object.entries(req)) {
      if (k.startsWith('stat_')) await t.sql(`update players set stats = stats || $2::jsonb where id = $1`, [a.id, JSON.stringify({ [k.slice(5)]: v })]);
      else if (k.startsWith('held_')) await t.sql(`update players set stats = stats || $2::jsonb where id = $1`, [a.id, JSON.stringify({ [k]: v })]);
      else if (k === 'wonders_built') await t.sql(`update planets set wonders = $2 where id = $1`, [a.planet, v]);
      else await setPlanet(a.planet, { [k]: v });
    }
  };
  for (const [item, def] of Object.entries(rules.unlocks.hidden)) {
    for (const req of (def.req_any ?? [def.req])) {
      await reset(); await refresh(a.id);
      let un = (await t.sql(`select unlocked from players where id = $1`, [a.id]))[0].unlocked;
      assert.ok(!un.includes(item), `${item} starts hidden`);
      await apply(req); await refresh(a.id);
      un = (await t.sql(`select unlocked from players where id = $1`, [a.id]))[0].unlocked;
      assert.ok(un.includes(item), `${item} unlocks with ${JSON.stringify(req)}`);
    }
  }
  const s = await a.state();
  assert.ok(typeof s.me.hints === 'object');
});

test('combos: each switches on and off, multipliers multiply, wonder discounts stack, Relics never discount', async () => {
  const { g, users } = await t.galaxy(['bloom', 'forge', 'tide']);
  const [a, b, c] = users;
  const combos = async () => (await t.sql(`select combos from planets where id = $1`, [a.planet]))[0].combos;
  const base = { capitol: 1, mine: 1, refinery: 1, extractor: 1, hub: 0, biodome: 0, sensor: 0, shield: 0, barracks: 0, shipyard: 0 };
  for (const [name, def] of Object.entries(rules.combos)) {
    if (def.req.types_owned || def.req.pacts_with_all) continue;
    await t.sql(`update planets set structures = $2::jsonb, stations = '{}', burners = '{"ember":{"level":0,"lit":false,"drops":0},"brine":{"level":0,"lit":false,"drops":0},"spore":{"level":0,"lit":false,"drops":0}}' where id = $1`, [a.planet, JSON.stringify(base)]);
    await t.sql(`update players set stats = '{}', stock = '{"ore":0,"fuel":0,"bux":0,"ember":0,"brine":0,"spore":0,"relic":0}' where id = $1`, [a.id]);
    await refresh(a.id);
    assert.ok(!(await combos()).includes(name), `${name} is off by default`);
    for (const [k, v] of Object.entries(def.req)) {
      if (k === 'stat_gifts_sent') await t.sql(`update players set stats = '{"gifts_sent":5}' where id = $1`, [a.id]);
      else if (k === 'stock_each_core') await t.sql(`update players set stock = stock || '{"ember":100,"brine":100,"spore":100}' where id = $1`, [a.id]);
      else if (k === 'station_platform') await t.sql(`update planets set stations = '{"platform":3}' where id = $1`, [a.planet]);
      else if (k === 'burners_min') await t.sql(`update planets set burners = '{"ember":{"level":2,"lit":true,"drops":0},"brine":{"level":2,"lit":true,"drops":0},"spore":{"level":2,"lit":true,"drops":0}}' where id = $1`, [a.planet]);
      else if (k === 'harmony') await setPlanet(a.planet, { biodome: 5 });
      else await setPlanet(a.planet, { [k]: v });
    }
    await refresh(a.id);
    assert.ok((await combos()).includes(name), `${name} switches on`);
  }
  // world peace: a pact in both directions with everyone, and no embargo
  for (const [x, y] of [[a, b], [b, a], [a, c], [c, a]]) await t.sql(`select grant_pact($1, $2, $3, 7)`, [g, x.id, y.id]);
  await refresh(a.id);
  assert.ok((await combos()).includes('world_peace'));
  await b.rpc('declare_embargo', { g, target: a.id });
  assert.ok(!(await combos()).includes('world_peace'), 'an embargo received ends World Peace');
  await t.sql(`delete from embargoes`);

  // the stacking example of section 5: x2.75 on Ore
  await t.sql(`update planets set structures = '{"capitol":10,"mine":6,"refinery":6,"extractor":6,"hub":6,"biodome":10}', wonders = 1, stations = '{}',
    burners = '{"ember":{"level":3,"lit":true,"drops":0},"brine":{"level":0,"lit":false,"drops":0},"spore":{"level":0,"lit":false,"drops":0}}' where id = $1`, [a.planet]);
  await t.sql(`update players set stats = '{}', stock = '{"ore":0,"fuel":0,"bux":0,"ember":100,"brine":100,"spore":100,"relic":0}' where id = $1`, [a.id]);
  await t.sql(`delete from pacts`);
  await refresh(a.id);
  const cs = await combos();
  for (const k of ['smelter_loop', 'closed_loop', 'trinity_reserve']) assert.ok(cs.includes(k), k);
  const row = (await t.sql(`select planet_drop(p, 1) d, harmony(p.id) h from planets p where id = $1`, [a.planet]))[0];
  assert.equal(row.h, 100);
  const mult = 1.2 * 1.05 * 1.15 * 1.15 * 1.1 * 1.5;
  assert.equal(mult.toFixed(2), '2.75');
  assert.equal(Number(row.d.ore), Math.floor((80 + 30 * 6 + 5 * 36) * mult + 1e-9));

  // wonder discounts: Garden State x0.85, Soft Power x0.9; Relics untouched
  await t.sql(`update players set stats = '{"gifts_sent":5}' where id = $1`, [a.id]);
  await refresh(a.id);
  const q = (await t.sql(`select (quote_build(p, 'wonder', '', 1)).cost c from planets p where id = $1`, [a.planet]))[0].c;
  const w2 = rules.wonders[1].cost;
  assert.equal(Number(q.ore), Math.ceil(w2.ore * 0.85 * 0.9 - 1e-9));
  assert.equal(Number(q.relic), w2.relic);
});

test('burners: gating, burning, dousing on shortage, Full Burn', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a] = users;
  await fails(a.rpc('buy_burner', { planet: a.planet, core: 'ember' }), 'LOCKED');
  await setPlanet(a.planet, { extractor: 2, capitol: 3 });
  await a.rpc('dev_grant', { g, stock: { ore: 5000, bux: 5000, ember: 400, brine: 60, spore: 60 } });
  await a.rpc('open_crates', { g });
  let r = await a.rpc('buy_burner', { planet: a.planet, core: 'ember' });
  assert.deepEqual(num(r.cost), { ore: 120, bux: 80, ember: 20 });
  await fails(a.rpc('buy_burner', { planet: a.planet, core: 'ember' }), 'TOO_EARLY');
  let before = Number((await a.state()).me.stock.ember);
  await warp(24);
  let s = await a.state();
  assert.equal(Number(s.me.stock.ember), before - 8, 'a level 1 burner eats 8 a Drop');
  const withBurner = Number(s.me.crates.at(-1).contents.ore);
  await a.rpc('set_burner', { planet: a.planet, core: 'ember', lit: false });
  await warp(24);
  s = await a.state();
  assert.ok(withBurner > Number(s.me.crates.at(-1).contents.ore), 'ore drops when the burner is doused');
  await a.rpc('set_burner', { planet: a.planet, core: 'ember', lit: true });
  await a.rpc('buy_burner', { planet: a.planet, core: 'brine' });
  await a.rpc('buy_burner', { planet: a.planet, core: 'spore' });
  await t.sql(`update players set stock = stock || '{"spore":3}' where id = $1`, [a.id]);
  await warp(24);
  s = await a.state();
  const p = mine(s);
  assert.equal(p.burners.spore.lit, false, 'a burner that cannot be fed goes out');
  assert.equal(p.burners.brine.lit, true);
  for (let i = 0; i < 4; i++) await warp(24);
  await a.rpc('open_crates', { g });
  r = await a.rpc('buy_burner', { planet: a.planet, core: 'ember' });
  assert.equal(r.level, 2);
});
