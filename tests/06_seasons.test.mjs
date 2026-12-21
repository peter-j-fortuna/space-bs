// Three scripted seasons, played through the real RPCs with dev_warp: one ends by Utopia, one by Hegemony, one at the cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './harness.mjs';
import { appendFileSync } from 'node:fs';

const t = await boot();
const n = (v) => Number(v ?? 0);
const mineOf = (s) => s.planets.find(p => p.mine);
const CORE = { forge: 'ember', tide: 'brine', bloom: 'spore' };
const VU = { ore: 1, bux: 1, fuel: 1.5, ember: 3, brine: 3, spore: 3, relic: 40 };
const vu = (c) => Object.entries(c ?? {}).reduce((s, [k, v]) => s + n(v) * (VU[k] ?? 0), 0);
const can = (stock, cost, keep = {}) => Object.entries(cost ?? {}).every(([k, v]) => n(stock[k]) - n(keep[k]) >= n(v));
const quiet = async (p) => { try { return await p; } catch { return null; } };
const step = async (label, p) => { try { return await p; } catch (e) { throw new Error(`${label}: ${e.message}`); } };

async function invariants(g) {
  const neg = await t.sql(`select count(*) c from players p, jsonb_each_text(p.stock) s where p.galaxy_id = $1 and s.value::numeric < 0`, [g]);
  assert.equal(n(neg[0].c), 0, 'no negative stock');
  const empty = await t.sql(`select count(*) c from fleets where galaxy_id = $1 and jpos(ships) = '{}'::jsonb`, [g]);
  assert.equal(n(empty[0].c), 0, 'no empty fleet');
  const esc = await t.sql(`select count(*) c from offers where galaxy_id = $1 and status = 'open' and lots_left < 1`, [g]);
  assert.equal(n(esc[0].c), 0, 'every open offer still holds escrow');
  const late = await t.sql(`select count(*) c from timeline tl join galaxies gx on gx.id = tl.galaxy_id where tl.galaxy_id = $1 and tl.done_at is null and tl.due_at <= now() + gx.time_offset`, [g]);
  assert.equal(n(late[0].c), 0, 'every timeline row is done or in the future');
}

const GAIN = { mine: (L) => 30 + 5 * (2 * L + 1), refinery: (L) => (12 + 2 * (2 * L + 1)) * 1.5, hub: (L) => 26 + 4 * (2 * L + 1), extractor: (L) => (7 + 1.5 * (2 * L + 1)) * 3 };

// One login of a builder: open crates, trade core at par, keep the queues full, and (for the Utopian) buy Wonders.
async function ecoDay(u, type, opt = {}) {
  const g = u.g, own = CORE[type];
  await u.rpc('open_crates', { g });
  let s = await u.state();
  let stock = s.me.stock;
  for (const o of s.offers) {
    if (o.blocked || o.maker === u.id) continue;
    const gk = Object.keys(o.give), wk = Object.keys(o.want);
    if (wk.length === 0) { await quiet(u.rpc('take_offer', { offer: o.id, lots: o.lots })); continue; }
    if (gk.length !== 1 || wk.length !== 1 || !['ember', 'brine', 'spore'].includes(gk[0]) || gk[0] === own) continue;
    const pay = wk[0];
    if (pay !== own && !(pay === 'bux' && opt.wonders)) continue;
    const wantLots = Math.max(0, Math.ceil(((opt.hold ?? 150) - n(stock[gk[0]])) / n(o.give[gk[0]])));
    const floor_ = pay === 'bux' ? (opt.keepBux ?? 300) : (opt.reserve ?? 40);
    const lots = Math.min(o.lots, wantLots, Math.floor((n(stock[pay]) - floor_) / n(o.want[pay])));
    if (lots > 0 && await quiet(u.rpc('take_offer', { offer: o.id, lots }))) stock = { ...stock, [pay]: n(stock[pay]) - lots * n(o.want[pay]), [gk[0]]: n(stock[gk[0]]) + lots * n(o.give[gk[0]]) };
  }
  if (!opt.wonders) {
    for (const o of s.offers) if (o.maker === u.id && !o.steward) await quiet(u.rpc('cancel_offer', { offer: o.id }));
    s = await u.state(); stock = s.me.stock;
    const others = ['ember', 'brine', 'spore'].filter(k => k !== own);
    const lots = Math.min(20, Math.floor(n(stock[own]) * 0.28 / 10));
    if (lots >= 1) {
      await quiet(u.rpc('post_offer', { g, give: { [own]: 10 }, want: { bux: 30 }, lots }));   // par in value units: 1 core = 3 Bux
      for (const k of others) await quiet(u.rpc('post_offer', { g, give: { [own]: 10 }, want: { [k]: 10 }, lots }));
    }
    if (n(stock.relic) >= 1 && opt.patron) await quiet(u.rpc('post_offer', { g, give: { relic: n(stock.relic) }, want: {}, lots: 1, private_to: opt.patron }));
  }
  for (let i = 0; i < 4; i++) {
    s = await u.state(); stock = s.me.stock;
    const p = mineOf(s), q = p.quotes, L = (k) => n(p.structures[k]);
    const slots = 2 + (L('capitol') >= 6 ? 1 : 0), busy = p.queue.filter(b => b.kind === 'structure');
    const queued = (k) => busy.some(b => b.key === k);
    const focus = opt.wonders && (opt.day ?? 99) >= (opt.focusFrom ?? 1);
    const w = focus ? q.wonder : null;
    const wonderReady = w && w.unlocked && !w.why && !p.wonder_build;
    if (wonderReady && can(stock, w.cost)) {
      const r = await quiet(u.rpc('build', { planet: p.id, kind: 'wonder', key: '', qty: 1 }));
      if (r) continue;
    }
    if (opt.wonders && p.wonder_build) {
      const b = p.queue.find(x => x.kind === 'wonder');
      const hrs = Math.ceil((new Date(b.done_at) - new Date(s.now)) / 3600000);
      const nextBux = n(q.wonder?.cost?.bux);
      if (hrs > 0 && n(stock.bux) >= hrs * 12 * s.me.tier + (p.wonders >= 4 ? 0 : nextBux * 0.5)) { await quiet(u.rpc('rush_build', { build: b.id, use_token: false })); continue; }
    }
    if (busy.length >= slots) break;
    const reserve = wonderReady ? w.cost : {};
    let best = null;
    const consider = (k, payback) => {
      const c = q.structures[k];
      if (!c.unlocked || queued(k) || c.why) return;
      if (!can(stock, c.cost)) return;
      if (payback > (opt.payMax ?? 18)) return;
      if (!(payback <= (opt.save ?? 2) || can(stock, c.cost, reserve))) return;
      if (!best || payback < best.payback) best = { k, payback };
    };
    let capped = false;
    for (const k of ['mine', 'refinery', 'hub', 'extractor']) {
      if (q.structures[k].why === 'CAPPED') { capped = true; continue; }
      consider(k, vu(q.structures[k].cost) / (GAIN[k](L(k)) * 1.3 * (k === 'extractor' ? (opt.coreWeight ?? 1) : 1)));
    }
    const needBio = opt.wonders ? Math.min(6, Math.max(2, n(q.wonder?.needs_biodome ?? 2) + (p.wonder_build ? 1 : 0), focus ? 0 : Math.min(4, L('capitol') - 1))) : (L('capitol') >= 3 ? 2 : 0);
    if (L('biodome') < needBio) { if (q.structures.biodome.why === 'CAPPED') capped = true; else consider('biodome', 0.5); }
    if (opt.wonders && L('sensor') < 3 && L('capitol') >= 3) { if (q.structures.sensor.why === 'CAPPED') capped = true; else consider('sensor', 6); }
    if (capped) consider('capitol', 1);
    if (!best) break;
    if (!await quiet(u.rpc('build', { planet: p.id, kind: 'structure', key: best.k, qty: 1 }))) break;
  }
  if (opt.wonders) {
    s = await u.state();
    const p = mineOf(s);
    for (const k of ['ember', 'brine', 'spore']) {
      const b = p.quotes.burners[k];
      if (b.cost && b.unlocked && b.level <= (opt.burners ?? 2) && can(s.me.stock, b.cost, { [k]: 60 })) await quiet(u.rpc('buy_burner', { planet: p.id, core: k }));
      if (n(p.burners[k].level) > 0 && !p.burners[k].lit && n(s.me.stock[k]) > 80) await quiet(u.rpc('set_burner', { planet: p.id, core: k, lit: true }));
    }
  }
}

// Keeps Haulers looping to the nearest derelicts, as many as there are fleet slots.
async function relicRuns(u, want) {
  const s = await u.state(); const p = mineOf(s);
  const targets = s.nodes.filter(x => x.kind === 'derelict' && x.active).map(x => ({ ...x, d: Math.hypot(x.x - p.x, x.y - p.y) })).sort((a, b) => a.d - b.d).slice(0, want);
  const flying = s.fleets.filter(f => f.mine && f.status !== 'docked');
  const docked = s.fleets.find(f => f.mine && f.status === 'docked' && f.loc_id === p.id);
  let haulers = n(docked?.ships.hauler);
  for (const tg of targets) {
    if (flying.some(f => f.target?.id === tg.id || f.origin?.id === tg.id)) continue;
    if (haulers < 1 || flying.length >= s.me.fleet_slots) break;
    if (await quiet(u.rpc('launch_fleet', { g: u.g, from_: { kind: 'planet', id: p.id }, ships: { hauler: 1 }, mission: 'gather', target: { kind: 'node', id: tg.id }, options: { loop: true } }))) { haulers--; flying.push({ target: { id: tg.id } }); }
  }
  return { haulers: haulers + flying.length, slots: s.me.fleet_slots, p, s };
}

test('The Utopian: two players sell core at par, everyone holds pacts, the third builds the Wonders', async () => {
  const { g, users, warp } = await t.galaxy(['forge', 'tide', 'bloom']);
  const [a, b, c] = users;
  const pacts = async () => { for (const x of users) for (const y of users) if (x !== y) { const o = await x.rpc('post_offer', { g, give: { pact_days: 14 }, want: {}, lots: 1, private_to: y.id }); await y.rpc('take_offer', { offer: o.offer, lots: 1 }); } };
  let ended = null, gifts = 0;
  for (let day = 1; day <= 60 && !ended; day++) {
    if (day % 13 === 1) await pacts();
    await ecoDay(b, 'tide', { patron: a.id }); await ecoDay(c, 'bloom', { patron: a.id });
    await ecoDay(a, 'forge', { wonders: true, day, focusFrom: 17, reserve: 110, keepBux: day < 17 ? 150 : 900, hold: day < 10 ? 110 : day < 17 ? 160 : 420, burners: 0, coreWeight: 1.6 });
    while (gifts < 5 && day >= 2 && await quiet(a.rpc('send_gift', { g, to_: gifts % 2 ? b.id : c.id, item: 'care_package', payload: { ore: 1 } }))) gifts++;
    // relic logistics: Haulers on loops, one more Hauler and a Dock when affordable
    const ra = await relicRuns(a, 3);
    await relicRuns(b, 1); await relicRuns(c, 1);
    const sy = ra.p.quotes.structures.shipyard, st = ra.s.me.stock;
    if (n(ra.p.structures.shipyard) < 1 && !ra.p.queue.some(q => q.key === 'shipyard') && can(st, sy.cost)) await quiet(a.rpc('build', { planet: a.planet, kind: 'structure', key: 'shipyard', qty: 1 }));
    else if (n(ra.p.structures.shipyard) >= 1 && ra.haulers < 3 && !ra.p.queue.some(q => q.kind === 'ship') && can(st, ra.p.quotes.ships.hauler.cost)) await quiet(a.rpc('build', { planet: a.planet, kind: 'ship', key: 'hauler', qty: 1 }));
    if (ra.p.quotes.stations.dock.unlocked && n(ra.p.stations.dock) < 1 && !ra.p.queue.some(q => q.kind === 'station') && can(st, ra.p.quotes.stations.dock.cost)) await quiet(a.rpc('build', { planet: a.planet, kind: 'station', key: 'dock', qty: 1 }));
    await warp(24);
    const s = await a.state();
    if (s.galaxy.status === 'ended') ended = s;
    else if (process.env.SBS_TRACE && day % 4 === 0) { const p = mineOf(s); appendFileSync(process.env.SBS_TRACE, ['day', s.galaxy.day, 'W', p.wonders, JSON.stringify(p.structures), 'harm', p.harmony, p.combos.join('+'), JSON.stringify(s.me.stock), 'burn', JSON.stringify(p.burners), 'out', s.me.fleets_out + '/' + s.me.fleet_slots].join(' ') + '\n'); }
  }
  assert.ok(ended, 'the season ended');
  assert.equal(ended.galaxy.ended_reason, 'utopia'); assert.equal(ended.galaxy.winner, a.id);
  console.log(`# The Utopian won on day ${ended.galaxy.day}`);
  assert.ok(ended.galaxy.day >= 28 && ended.galaxy.day <= 46, `Utopia on day ${ended.galaxy.day}`);
  await invariants(g);
});

test('The Warlord: an absent neighbour falls around day 20 and Hegemony follows; a liberation resets the clock', async () => {
  for (const variant of ['hold', 'liberate']) {
    const { g, users, warp } = await t.galaxy(['forge', 'tide', 'bloom']);
    const [a, b, c] = users;   // a never logs in again
    const rich = { ore: 60000, fuel: 60000, bux: 60000, ember: 6000, brine: 6000, spore: 6000 };
    await b.rpc('dev_grant', { g, stock: rich }); await c.rpc('dev_grant', { g, stock: rich });
    const up = async (u, key, to) => {
      for (;;) {
        const p = mineOf(await u.state());
        if (n(p.structures[key]) >= to) return;
        if (!p.queue.some(q => q.key === key)) {
          if (key !== 'capitol' && n(p.structures.capitol) <= n(p.structures[key])) { await up(u, 'capitol', n(p.structures[key]) + 1); continue; }
          await u.rpc('build', { planet: u.planet, kind: 'structure', key, qty: 1 });
        }
        await warp(3);
      }
    };
    for (const u of variant === 'liberate' ? [b, c] : [b]) { await up(u, 'shipyard', 5); await up(u, 'barracks', 3); }
    let s = await b.state();
    assert.ok(s.me.unlocked.includes('frigate') && s.me.unlocked.includes('dropship'), 'warships unlock through play');
    await step('b frigates', b.rpc('build', { planet: b.planet, kind: 'ship', key: 'frigate', qty: 14 }));
    await step('b dropships', b.rpc('build', { planet: b.planet, kind: 'ship', key: 'dropship', qty: 10 }));
    while ((await b.state()).galaxy.day < 17) await warp(24);
    await step('b launch', b.rpc('launch_fleet', { g, from_: { kind: 'planet', id: b.planet }, ships: { frigate: 14, dropship: 10 }, mission: 'invade', target: { kind: 'planet', id: a.planet }, options: {} }));
    await warp(24 * 3);
    s = await b.state();
    assert.equal(s.planets.find(p => p.id === a.planet).owner, b.id, 'the absent planet falls');
    const conquestDay = s.galaxy.day;
    assert.ok(conquestDay >= 18 && conquestDay <= 22);
    if (variant === 'hold') {
      for (let i = 0; i < 12 && s.galaxy.status === 'active'; i++) { await warp(24); s = await b.state(); }
      assert.equal(s.galaxy.status, 'ended'); assert.equal(s.galaxy.ended_reason, 'hegemony'); assert.equal(s.galaxy.winner, b.id);
      assert.ok(s.galaxy.day <= conquestDay + 11);
      console.log(`# The Warlord won on day ${s.galaxy.day}`);
    } else {
      await warp(24 * 3);
      const heg = (await b.state()).players.find(p => p.id === b.id).hegemony;
      assert.ok(heg >= 3);
      for (const [key, qty] of [['frigate', 40], ['dropship', 30]]) {
        const bd = await step('c ' + key, c.rpc('build', { planet: c.planet, kind: 'ship', key, qty }));
        await step('c rush', c.rpc('rush_build', { build: bd.build, use_token: false }));
      }
      await step('c launch', c.rpc('launch_fleet', { g, from_: { kind: 'planet', id: c.planet }, ships: { frigate: 40, dropship: 30 }, mission: 'invade', target: { kind: 'planet', id: a.planet }, options: { intent: 'liberate' } }));
      await warp(24 * 3);
      s = await b.state();
      assert.equal(s.planets.find(p => p.id === a.planet).owner, a.id, 'liberated');
      const peak = s.players.find(p => p.id === b.id).hegemony;
      await warp(24);
      s = await b.state();
      assert.ok(s.players.find(p => p.id === b.id).hegemony < peak, 'the counter falls back');
      assert.equal(s.galaxy.status, 'active');
    }
    await invariants(g);
  }
});

test('The Stalemate: embargoes all round, no Wonders, decided on Prestige at the cap', async () => {
  const { g, users, warp } = await t.galaxy(['forge', 'tide', 'bloom']);
  const [a, b, c] = users;
  await warp(24 * 9);
  await a.rpc('declare_embargo', { g, target: b.id }); await b.rpc('declare_embargo', { g, target: c.id }); await c.rpc('declare_embargo', { g, target: a.id });
  let s;
  for (let i = 0; i < 9; i++) {
    for (const u of users) await ecoDay(u, { [a.id]: 'forge', [b.id]: 'tide', [c.id]: 'bloom' }[u.id], {});
    await warp(24 * 9);
    s = await a.state();
    if (s.galaxy.status !== 'active') break;
  }
  await warp(24 * 5);
  s = await a.state();
  assert.equal(s.galaxy.status, 'ended'); assert.equal(s.galaxy.ended_reason, 'cap'); assert.equal(s.galaxy.day, 90);
  assert.ok(s.planets.every(p => p.wonders === 0));
  const top = [...s.players].sort((x, y) => y.prestige - x.prestige)[0];
  assert.equal(s.galaxy.winner, top.id);
  await invariants(g);
});
