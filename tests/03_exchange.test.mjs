import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, fails } from './harness.mjs';

const t = await boot();
const n = (v) => Number(v ?? 0);
const total = async (g) => (await t.sql(`select coalesce(sum((stock->>'ore')::numeric),0) ore, coalesce(sum((stock->>'ember')::numeric),0) ember, coalesce(sum((stock->>'bux')::numeric),0) bux from players where galaxy_id = $1`, [g]))[0];

test('exchange: escrow, cancel, expiry, lots, private offers, conservation', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;   // forge, tide, bloom
  let r = await a.rpc('post_offer', { g, give: { ember: 10 }, want: { ore: 24 }, lots: 5, note: 'Fresh. No refunds.' });
  let s = await a.state();
  assert.equal(n(s.me.stock.ember), 10); assert.equal(n(s.me.stock.bux), 200 - 5 + 20);   // listing fee, and the checklist pays 20 for a first offer
  const before = await total(g);
  await b.rpc('take_offer', { offer: r.offer, lots: 2 });
  let sb = await b.state(); s = await a.state();
  assert.equal(n(sb.me.stock.ember), 20); assert.equal(n(sb.me.stock.ore), 300 - 48); assert.equal(n(s.me.stock.ore), 348);
  const after = await total(g);
  assert.equal(n(after.ore), n(before.ore)); assert.equal(n(after.ember), n(before.ember) + 20, 'escrowed core reached the taker');
  await fails(b.rpc('take_offer', { offer: r.offer, lots: 4 }), 'BAD_TARGET');
  await fails(a.rpc('take_offer', { offer: r.offer, lots: 1 }), 'BAD_TARGET');
  await a.rpc('cancel_offer', { offer: r.offer });
  assert.equal(n((await a.state()).me.stock.ember), 40, 'the rest of the escrow came back');
  // expiry
  r = await a.rpc('post_offer', { g, give: { ember: 5 }, want: { ore: 5 }, lots: 1, hours: 2 });
  await warp(3);
  s = await a.state();
  assert.equal(n(s.me.stock.ember), 40); assert.equal(s.offers.length, 0);
  // private
  r = await a.rpc('post_offer', { g, give: { ember: 5 }, want: {}, lots: 1, private_to: b.id });
  assert.equal((await c.state()).offers.length, 0);
  await fails(c.rpc('take_offer', { offer: r.offer, lots: 1 }), 'BAD_TARGET');
  await b.rpc('take_offer', { offer: r.offer, lots: 1 });
  assert.ok((await c.state()).news.some(x => x.headline.includes('private deal')));
  // a taker who cannot pay fails whole
  r = await a.rpc('post_offer', { g, give: { ember: 1 }, want: { relic: 3 }, lots: 1 });
  await fails(c.rpc('take_offer', { offer: r.offer, lots: 1 }), 'INSUFFICIENT');
  assert.equal(n((await c.state()).me.stock.ember), 0);
});

test('the three example offers, ships and pacts in baskets', async () => {
  const { g, users } = await t.galaxy();
  const [a, b, c] = users;
  await t.sql(`select dock_ships($1, $2, 'planet', $3, '{"frigate":3}')`, [g, a.id, a.planet]);
  await b.rpc('dev_grant', { g, stock: { bux: 1000 } });
  const o1 = await a.rpc('post_offer', { g, give: { ember: 50 }, want: { ore: 120 }, note: 'Fresh. No refunds.' });
  const o2 = await a.rpc('post_offer', { g, give: { ships: { frigate: 3 } }, want: { bux: 400, pact_days: 7 }, note: 'Lightly used.' });
  const o3 = await c.rpc('post_offer', { g, give: {}, want: { brine: 30 }, note: 'I will remember who helped.' });
  await b.rpc('take_offer', { offer: o1.offer, lots: 1 });
  await b.rpc('take_offer', { offer: o2.offer, lots: 1 });
  await b.rpc('take_offer', { offer: o3.offer, lots: 1 });
  const sb = await b.state();
  assert.equal(n(sb.fleets.find(f => f.mine && f.status === 'docked').ships.frigate), 3);
  assert.ok(sb.me.pacts.some(p => p.from === b.id && p.to === a.id), 'the taker granted the pact');
  assert.equal(n((await c.state()).me.stock.brine), 30);
  // the pact refuses the launch
  await t.sql(`update galaxies set day = 20 where id = $1`, [g]);
  await fails(b.rpc('launch_fleet', { g, from_: { kind: 'planet', id: b.planet }, ships: { frigate: 1 }, mission: 'raid', target: { kind: 'planet', id: a.planet }, options: {} }), 'PACT');
});

test('bonded core, embargoes and their limits', async () => {
  const { g, users, warp } = await t.galaxy();
  const [a, b, c] = users;
  await t.sql(`update players set stock = stock || '{"brine":40}' where id = $1`, [a.id]);
  await fails(a.rpc('post_offer', { g, give: { brine: 10 }, want: { ore: 1 } }), 'BONDED_CORE');
  const ask = await b.rpc('post_offer', { g, give: { ore: 10 }, want: { spore: 5 } });
  await t.sql(`update players set stock = stock || '{"spore":40}' where id = $1`, [a.id]);
  await fails(a.rpc('take_offer', { offer: ask.offer, lots: 1 }), 'BONDED_CORE');
  await c.rpc('take_offer', { offer: ask.offer, lots: 1 });
  await fails(a.rpc('send_gift', { g, to_: b.id, item: 'care_package', payload: { brine: 5 } }), 'BONDED_CORE');
  // an Exile may give core it holds and may not receive any
  await t.sql(`update players set status = 'exile' where id = $1`, [a.id]);
  const fence = await a.rpc('post_offer', { g, give: { brine: 10 }, want: { ore: 10 } });
  assert.ok(fence.offer);
  await fails(a.rpc('post_offer', { g, give: { ore: 10 }, want: { brine: 10 } }), 'BONDED_CORE');
  const sale = await b.rpc('post_offer', { g, give: { brine: 5 }, want: { ore: 5 } });
  await fails(a.rpc('take_offer', { offer: sale.offer, lots: 1 }), 'BONDED_CORE');
  await t.sql(`update players set status = 'active' where id = $1`, [a.id]);

  // embargo
  const off = await a.rpc('post_offer', { g, give: { ember: 5 }, want: { ore: 5 } });
  await b.rpc('declare_embargo', { g, target: a.id });
  await fails(b.rpc('take_offer', { offer: off.offer, lots: 1 }), 'EMBARGOED');
  await fails(a.rpc('take_offer', { offer: sale.offer, lots: 1 }), 'EMBARGOED');
  await fails(a.rpc('send_gift', { g, to_: b.id, item: 'care_package', payload: { ember: 5 } }), 'EMBARGOED');
  await a.rpc('send_gift', { g, to_: b.id, item: 'muffins' });   // the gift shop ignores embargoes
  await fails(b.rpc('declare_embargo', { g, target: c.id }), 'CAPPED');   // one at a time in a 3-player galaxy
  await fails(b.rpc('lift_embargo', { g, target: a.id }), 'TOO_EARLY');
  assert.ok((await a.state()).offers.find(o => o.id === sale.offer).blocked);
  const bux0 = n((await b.state()).me.stock.bux);
  await warp(24);
  let sb = await b.state();
  assert.equal(n(sb.me.stock.bux), bux0 - 20, 'upkeep is 20 Bux times tier at each Drop');
  assert.equal(sb.planets.find(p => p.mine).harmony, 45);
  await warp(49);
  await b.rpc('lift_embargo', { g, target: a.id });
  await b.rpc('declare_embargo', { g, target: c.id });
  await t.sql(`update players set stock = stock || '{"bux":0}' where id = $1`, [b.id]);
  await t.sql(`update crates set opened_at = now() where player_id = $1`, [b.id]);
  await warp(24);
  sb = await b.state();
  assert.equal(sb.me.embargoes.length, 0, 'an embargo that cannot be paid for lapses');
});
