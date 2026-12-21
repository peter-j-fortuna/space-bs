#!/usr/bin/env node
// Space BS (Buy/Sell) balance simulator: a line-for-line port of tools/balance_sim.py.
//
//   node tools/sim.mjs [path/to/rules.json] [--all]
//
// Plays one Forge player through a season, one day at a time, with no enemy action, using the same
// rules.json the game's SQL loads, and prints the pacing table of section 12 of the build spec.
// --all also prints the supporting numbers of sections 3, 4, 9 and 12.
//
// The model: one login a day right after the Drop (a style may skip days; skipped Drops wait as crates).
// At each login the player opens crates, pays a fixed share into defense, buys (and, if the style rushes,
// finishes) the next Wonder when it can, then fills its build slots greedily by shortest payback in value
// units (VU) a day. While saving for a Wonder, anything paying back within p_save days is still bought and
// anything up to p_max days only if the Wonder stays affordable. Each style reports its best result over a
// small sweep of p_save, p_max and the day it starts saving. A finish of N days means the seventh Golden
// Age Drop lands exactly N days after the season started.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let RULES = {};
const here = path.dirname(fileURLToPath(import.meta.url));
export function loadRules(p) { RULES = JSON.parse(fs.readFileSync(p ?? path.join(here, '..', 'supabase', 'rules.json'), 'utf8')); }

// ---------------------------------------------------------------- rule helpers
const CORE3 = { own: 3, left: 3, right: 3, core: 3 };
const vu = (cost) => Object.entries(cost).reduce((s, [k, n]) => s + n * (RULES.value_units[k] || CORE3[k]), 0);
const pyRound = (x) => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };   // Python rounds halves to even
const round5 = (x) => x >= 10 ? 5 * pyRound(x / 5) : Math.ceil(x);
function levelCost(skey, level) {
  const s = RULES.structures[skey], out = {};
  for (const [k, base] of Object.entries(s.cost)) if (level >= (s.from?.[k] ?? 1)) out[k] = round5(base * s.growth ** (level - 1));
  return out;
}
const levelHours = (skey, level) => RULES.structures[skey].hours * RULES.queues.hours_growth ** (level - 1);
function yieldAt(skey, level) { const y = RULES.structures[skey].yield; return !y || level <= 0 ? 0 : y.a * level + y.b * level * level; }
function baseDrop(day) { const g = 1 + RULES.drop.growth_per_day * (day - 1); return Object.fromEntries(Object.entries(RULES.drop.base).map(([k, v]) => [k, v * g])); }
const ECO = ['mine', 'refinery', 'extractor', 'hub'];
const minOf = (o) => Math.min(...Object.values(o));

// ---------------------------------------------------------------------- player
class Player {
  constructor(name, kw = {}) {
    const st = RULES.start;
    this.name = name;
    this.res = { ...st.resources, relic: 0 };
    this.lv = Object.fromEntries(Object.keys(RULES.structures).map(k => [k, 0])); Object.assign(this.lv, st.structures);
    this.burner = { ember: 0, brine: 0, spore: 0 };   // level of each burner, 0 = none
    this.lit = { ember: 0, brine: 0, spore: 0 };      // Drops lit at the current level
    this.wonders = 0;
    this.wonderTimes = [];     // planned completion of each Wonder, as a day number, before rushing
    this.tFree = 0;            // time the Wonder in progress completes (days since the start)
    this.queue = [];           // [day it completes, structure]
    this.banked = [];          // unopened crates
    this.utopiaDays = null;    // days after the start at which the 7th Golden Age Drop lands
    this.incomeVu = 0; this.mil = 0; this.spent = 0;
    this.coreMade = 0; this.coreUsed = 0; this.coreBurned = 0; this.rushed = 0;
    this.reserveOn = false; this.last = {};
    // style
    this.combosOn = kw.combos ?? true;
    this.burnerMax = kw.burner_max ?? 3;
    this.burnerFrom = kw.burner_from ?? 4;
    this.defShare = kw.def_share ?? 0.15;
    this.login = kw.login ?? (() => true);
    this.relicRate = kw.relic_rate ?? 0.5;
    this.relicFrom = kw.relic_from ?? 5;
    this.nodes = kw.nodes ?? ((d) => [d >= 2 ? 100 : 0, 0]);   // extra Ore, Fuel a day
    this.gifts = kw.gifts ?? false;            // Soft Power: 5 gifts sent
    this.peace = kw.peace ?? false;            // World Peace: pacts with all, no embargo
    this.friction = kw.friction ?? 1.0;        // own core paid per foreign core
    this.reserveFrom = kw.reserve_from ?? 999; // day Trinity Reserve is first held
    this.rush = kw.rush ?? false;
    this.sensorGoal = kw.sensor_goal ?? 0;     // Sensor level wanted for Think Tank
    this.embFrom = kw.emb_from ?? 999;         // day the left core is embargoed
    this.stopAtWin = kw.stop_at_win ?? true;
    // policy, swept by bestOf()
    this.pSave = kw.p_save ?? 6; this.pMax = kw.p_max ?? 25; this.focusFrom = kw.focus_from ?? 1;
  }

  // -- multipliers
  harmony(lv = this.lv) {
    let h = 50 + 4 * lv.biodome + 5 * this.wonders;
    if (this.combosOn && this.gifts && lv.biodome >= 3) h += 5;
    if (this.combosOn && this.peace) h += 5;
    return Math.min(100, h);
  }
  active(lv = this.lv, burner = null) {   // names of the combos this planet currently meets
    const out = [];
    if (!this.combosOn) return out;
    const h = this.harmony(lv);
    for (const [name, c] of Object.entries(RULES.combos)) {
      let ok = true;
      for (const [rk, rv] of Object.entries(c.req)) {
        if (rk === 'harmony') ok = ok && h >= rv;
        else if (rk === 'stat_gifts_sent') ok = ok && this.gifts;
        else if (rk === 'types_owned' || rk === 'station_platform') ok = false;   // one planet, no stations in this model
        else if (rk === 'pacts_with_all' || rk === 'no_embargo') ok = ok && this.peace;
        else if (rk === 'stock_each_core') ok = ok && this.reserveOn;
        else if (rk === 'burners_min') ok = ok && minOf(burner ?? this.burner) >= rv;
        else ok = ok && (lv[rk] ?? 0) >= rv;
      }
      if (ok) out.push(name);
    }
    return out;
  }
  mults(lv = this.lv, burner = this.burner) {
    const m = { ore: 1, fuel: 1, bux: 1, core: 1 }, hm = 0.8 + 0.4 * this.harmony(lv) / 100;
    for (const k in m) m[k] *= hm;
    if (this.wonders >= 1) for (const k in m) m[k] *= 1.05;
    for (const c of this.active(lv)) for (const [k, v] of Object.entries(RULES.combos[c].effect)) if (k in m) m[k] *= v;
    const levels = RULES.burners.levels;
    for (const [core, target] of Object.entries(RULES.burners.boosts)) if (burner[core] > 0) m[target] *= levels[burner[core] - 1].mult;
    const low = minOf(burner);
    if (low > 0) m.core *= levels[low - 1].mult;
    return m;
  }
  prod(day, lv = this.lv, burner = this.burner) {   // one day's output, and the own-core cost of that day's burns
    const b = baseDrop(day), m = this.mults(lv, burner), [oreNodes, fuelNodes] = this.nodes(day);
    const out = {
      ore: (b.ore + yieldAt('mine', lv.mine)) * m.ore + oreNodes,
      fuel: (b.fuel + yieldAt('refinery', lv.refinery)) * m.fuel + fuelNodes,
      bux: (b.bux + yieldAt('hub', lv.hub)) * m.bux,
      core: (b.core + yieldAt('extractor', lv.extractor)) * m.core,
    };
    const levels = RULES.burners.levels;
    let burn = 0;
    for (const [c, l] of Object.entries(burner)) if (l > 0) burn += levels[l - 1].burn * (c === 'ember' ? 1.0 : this.friction);
    return [out, burn];
  }
  netVu(day, lv = this.lv, burner = this.burner) { const [out, burn] = this.prod(day, lv, burner); return out.ore + out.fuel * 1.5 + out.bux + (out.core - burn) * 3; }
  wonderMult() { let m = 1; for (const c of this.active()) m *= RULES.combos[c].effect.wonder_cost ?? 1; return m; }
  hoursMult() { let m = 1; for (const c of this.active()) m *= RULES.combos[c].effect.build_hours ?? 1; if (this.wonders >= 2) m *= RULES.wonder_perks.w2.build_hours_mult; return m; }

  // -- paying
  norm(cost) {   // a cost in what a Forge world holds: Ember is own core, the rest is bought with it
    const out = {};
    for (const [k, n] of Object.entries(cost)) {
      if (k === 'own' || k === 'ember' || k === 'core') out.core = (out.core ?? 0) + n;
      else if (k === 'left' || k === 'right' || k === 'brine' || k === 'spore') out.core = (out.core ?? 0) + n * this.friction;
      else out[k] = (out[k] ?? 0) + n;
    }
    return out;
  }
  can(cost) {
    const floor = this.reserveOn ? 100 + 200 * this.friction : 0;   // keep the Trinity Reserve on the shelf
    return Object.entries(this.norm(cost)).every(([k, n]) => this.res[k] - (k === 'core' ? floor : 0) >= n - 1e-9);
  }
  pay(cost) { const c = this.norm(cost); for (const [k, n] of Object.entries(c)) this.res[k] -= n; this.coreUsed += c.core ?? 0; this.spent += vu(c); }
  wonderCost(w) { const scale = this.wonderMult(); return Object.fromEntries(Object.entries(w.cost).map(([k, n]) => [k, Math.ceil(n * (k !== 'relic' ? scale : 1))])); }

  // -- one day
  step(day) {
    const t = day - 1.0;   // this day's Drop lands t days after the start
    if (day >= this.embFrom) { this.burner.brine = 0; this.reserveFrom = 999; this.focusFrom = 999; }
    this.reserveOn = this.combosOn && day >= this.reserveFrom && this.res.core >= 100 + 200 * this.friction;
    for (const q of this.queue.filter(q => q[0] <= day)) { this.queue.splice(this.queue.indexOf(q), 1); this.lv[q[1]] += 1; }
    const [inc, burn] = this.prod(day);
    for (const c in this.burner) if (this.burner[c] > 0) this.lit[c] += 1;
    inc.relic = day >= this.relicFrom ? this.relicRate : 0;
    this.coreMade += inc.core; this.coreBurned += burn;
    inc.core -= burn;
    this.incomeVu += inc.ore + inc.fuel * 1.5 + inc.bux + inc.core * 3;
    this.last = inc;
    this.banked.push([day, inc]);
    if (!this.login(day)) return;
    for (const [crateDay, crate] of this.banked) {
      for (const [k, n] of Object.entries(crate)) this.res[k] += n;
      if (this.defShare > 0 && crateDay >= 8) for (const k of ['ore', 'fuel', 'bux', 'core']) {   // the defense share comes out of every crate opened
        const take = crate[k] * this.defShare; this.res[k] -= take; this.mil += take * (k === 'core' ? 3 : RULES.value_units[k]);
      }
    }
    this.banked = [];
    for (let i = 0; i < 5; i++) if (!this.buyWonder(day, t)) break;   // several Wonders can be bought in one login if each is rushed
    const slots = RULES.queues.structure_slots + (this.lv.capitol >= RULES.queues.extra_slot_at_capitol ? 1 : 0);
    while (this.queue.length < slots) {
      const pick = this.choose(day);
      if (!pick) break;
      const [kind, key, cost] = pick;
      this.pay(cost);
      if (kind === 'structure') { const hours = levelHours(key, this.lv[key] + 1) * this.hoursMult(); this.queue.push([day + Math.max(1, Math.ceil(hours / 24 - 1e-9)), key]); }
      else { this.burner[key] += 1; this.lit[key] = 0; }
    }
  }
  // Drops land at whole days. A Wonder that comes online at the same instant as a Drop misses that Drop.
  static goldenAgeEnds(tDone) { return Math.floor(tDone + 1e-9) + RULES.season.utopia_countdown_days; }
  buyWonder(day, t) {
    if (this.rush && this.tFree > t + 1e-9) {   // rush the Wonder in progress with Bux, if that still leaves the Bux for the next one
      const tier = Math.ceil(this.lv.capitol / RULES.tier.capitol_levels_per_tier);
      const cost = Math.ceil((this.tFree - t) * 24) * RULES.rush.bux_per_hour_per_tier * tier;
      const nxt = this.wonders < 5 ? RULES.wonders[this.wonders].cost.bux * this.wonderMult() : 0;
      if (this.res.bux >= cost + nxt) { this.res.bux -= cost; this.rushed += cost; this.tFree = t; if (this.wonders === 5) this.utopiaDays = Player.goldenAgeEnds(t); }
    }
    if (this.wonders < 5 && this.tFree <= t + 1e-9 && day >= this.focusFrom) {
      const w = RULES.wonders[this.wonders];
      if (this.lv.biodome >= w.needs_biodome) {
        const cost = this.wonderCost(w);
        if (this.can(cost)) {
          this.pay(cost);
          const done = t + w.hours * this.hoursMult() / 24.0;
          this.tFree = done; this.wonders += 1; this.wonderTimes.push(Math.round((done + 1) * 10) / 10);
          if (this.wonders === 5) this.utopiaDays = Player.goldenAgeEnds(done);
          return true;
        }
      }
    }
    return false;
  }
  queued(key) { return this.queue.some(q => q[1] === key); }
  choose(day) {   // the next purchase: ["structure" | "burner", key, cost], or null
    const cap = this.lv.capitol, MAX = RULES.season.structure_max;
    let reserve = {};
    const focus = this.wonders < 5 && day >= this.focusFrom;
    if (focus) {
      const w = RULES.wonders[this.wonders], have = this.lv.biodome + (this.queued('biodome') ? 1 : 0);
      if (have < w.needs_biodome && !this.queued('biodome')) {
        if (this.lv.biodome < cap) { const c = levelCost('biodome', this.lv.biodome + 1); if (this.can(c)) return ['structure', 'biodome', c]; reserve = c; }
        else if (!this.queued('capitol')) { const c = levelCost('capitol', cap + 1); if (this.can(c)) return ['structure', 'capitol', c]; reserve = c; }
      } else reserve = Object.fromEntries(Object.entries(this.wonderCost(w)).filter(([k]) => k !== 'relic'));
    }
    const hasReserve = Object.keys(reserve).length > 0;
    const both = (c) => { const m = { ...reserve }; for (const [k, n] of Object.entries(c)) m[k] = (m[k] ?? 0) + n; return this.can(m); };
    const ok = (c, payback) => !this.can(c) ? false : !hasReserve ? payback <= this.pMax : payback <= this.pSave || (payback <= this.pMax && both(c));
    const base = this.netVu(day);
    let best = null;
    const cands = [], wanted = [...ECO, 'biodome', ...(this.lv.sensor < this.sensorGoal ? ['sensor'] : [])];
    for (const sk of wanted) {
      if (this.queued(sk) || this.lv[sk] >= MAX) continue;
      const level = this.lv[sk] + 1, c = levelCost(sk, level);
      if (day >= this.embFrom && 'left' in c) continue;   // the embargoed core is this world's left core
      let gain = this.netVu(day, { ...this.lv, [sk]: level }) - base;
      if (sk === 'sensor') gain = Math.max(gain, vu(c) / 8.0);   // bought for the build-time combo
      cands.push([sk, c, gain, level > cap]);
    }
    const blockedBest = Math.max(0, ...cands.filter(x => x[3]).map(x => x[2]));
    for (const [sk, c, gain, blocked] of cands) {
      if (blocked || gain <= 0) continue;
      const payback = vu(c) / gain;
      if (ok(c, payback) && (best === null || payback < best[0])) best = [payback, 'structure', sk, c];
    }
    if (blockedBest > 0 && !this.queued('capitol') && cap < MAX && !(day >= this.embFrom && 'left' in levelCost('capitol', cap + 1))) {
      const c = levelCost('capitol', cap + 1), waiting = cands.filter(x => x[3] && x[2] > 0).length;
      const payback = vu(c) / (blockedBest * Math.max(1, waiting) * 0.8);
      if (ok(c, payback / 1.5) && (best === null || payback < best[0])) best = [payback, 'structure', 'capitol', c];
    }
    const levels = RULES.burners.levels;
    for (const core of Object.keys(this.burner)) {
      const level = this.burner[core] + 1;
      if (level > this.burnerMax || level > levels.length) continue;
      if (day >= this.embFrom && core === 'brine') continue;
      const bl = levels[level - 1];
      if (level === 1 && day < this.burnerFrom) continue;
      if (cap < bl.capitol || this.lit[core] < bl.lit_drops_needed) continue;
      const c = { ...bl.cost }, coreCost = c.core; delete c.core; c[core === 'ember' ? 'core' : 'brine'] = coreCost;
      const b2 = { ...this.burner, [core]: level };
      let gain = this.netVu(day, this.lv, b2) - base;
      if (minOf(b2) < level) gain += (baseDrop(day).core + yieldAt('extractor', this.lv.extractor)) * (bl.mult - 1);   // credit for the Full Burn it leads to
      if (gain <= 0) continue;
      const payback = vu(c) / gain;
      if (ok(c, payback) && (best === null || payback < best[0])) best = [payback, 'burner', core, c];
    }
    return best ? [best[1], best[2], best[3]] : null;
  }
}

// ------------------------------------------------------------------- running
function run(p, days = 90) {   // one row per day played: [day, income in VU, levels, burners, wonders bought]
  const rows = [];
  for (let day = 1; day <= days; day++) {
    p.step(day);
    const i = p.last;
    rows.push([day, i.ore + i.fuel * 1.5 + i.bux + i.core * 3, { ...p.lv }, { ...p.burner }, p.wonders]);
    if (p.utopiaDays !== null && day >= p.utopiaDays && p.stopAtWin) break;   // the winning Drop is the Drop of day utopiaDays + 1
  }
  return rows;
}
function bestOf(style, name, days = 90) {   // sweeps the saving policy and returns the fastest finish
  let best = null;
  for (const pSave of [2, 3, 5, 8, 12]) for (const pMax of [12, 18, 25, 40, 60]) for (const focusFrom of [1, 6, 10, 12, 14, 16, 18, 20, 22]) {
    const p = new Player(name, { ...style, p_save: pSave, p_max: pMax, focus_from: focusFrom }), rows = run(p, days);
    const key = [p.utopiaDays ?? 999, -p.incomeVu / Math.max(1, rows.length)];
    if (best === null || key[0] < best[0][0] || (key[0] === best[0][0] && key[1] < best[0][1])) best = [key, p, rows, [pSave, pMax, focusFrom]];
  }
  return [best[1], Object.fromEntries(best[2].map(r => [r[0], r])), best[3]];
}

// ---------------------------------------------------------------------- styles
// Node income assumes a 3-player galaxy: the home belt from day 2, then an outpost share of one rich
// asteroid (80 Ore a day) and one nebula (35 Fuel a day).
const IDEAL = { rush: true, def_share: 0.0, relic_rate: 1.1, relic_from: 3, reserve_from: 5, gifts: true, peace: true, sensor_goal: 3, burner_from: 3,
  nodes: (d) => [(d >= 2 ? 100 : 0) + (d >= 10 ? 64 : 0), d >= 10 ? 28 : 0] };
const STRONG = { rush: true, def_share: 0.15, relic_rate: 0.7, relic_from: 4, reserve_from: 8, gifts: true, burner_max: 3, friction: 1.1, sensor_goal: 3,
  nodes: (d) => [(d >= 2 ? 100 : 0) + (d >= 14 ? 48 : 0), d >= 14 ? 21 : 0] };
const TYPICAL = { def_share: 0.15, relic_rate: 0.5, relic_from: 6, reserve_from: 14, burner_max: 1, friction: 1.25, login: (d) => d % 3 !== 0 };
const PLAIN = { def_share: 0.15, relic_rate: 0.5, relic_from: 6, burner_max: 0, combos: false, friction: 1.4, login: (d) => d % 3 !== 0 };
const STYLES = [['Ideal', IDEAL], ['Strong', STRONG], ['Typical', TYPICAL], ['No synergies', PLAIN]];
const pad = (s, n) => String(s).padEnd(n), lpad = (s, n) => String(s).padStart(n);

export function pacingTable() {
  console.log('Style          Day 10   Day 20   Day 30   Utopia after   Policy (p_save, p_max, focus_from)');
  const out = {};
  for (const [name, style] of STYLES) {
    const [p, rows, policy] = bestOf(style, name);
    out[name] = [p, rows];
    const inc = [10, 20, 30].map(d => rows[d] ? lpad(rows[d][1].toFixed(0), 6) : '     -');
    const finish = p.utopiaDays !== null ? `${p.utopiaDays} days` : 'never';
    console.log(`${pad(name, 13)} ${inc[0]}   ${inc[1]}   ${inc[2]}   ${pad(finish, 12)}   (${policy.join(', ')})`);
  }
  console.log('Income is in VU a day.');
  const ideal = out.Ideal[0];
  console.log(`Ideal run: Wonders planned for days [${ideal.wonderTimes.join(', ')}] before rushing, ${Math.trunc(ideal.rushed)} Bux spent on rushing.`);
  return out;
}

export function extras() {
  const long = (style, name, over = {}) => { const p = new Player(name, { ...style, stop_at_win: false, ...over }); const rows = run(p, 90); return [p, Object.fromEntries(rows.map(r => [r[0], r]))]; };
  const warChest = (style, days) => Object.fromEntries(days.map(d => { const p = new Player('x', { ...style, stop_at_win: false }); run(p, d); return [d, pyRound(p.mil)]; }));
  const show = (o) => '{' + Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ') + '}';
  const days = [15, 20, 30, 45, 60];
  const builder = { ...STRONG, p_save: 2, p_max: 12, focus_from: 20 };
  const warlord = { ...TYPICAL, def_share: 0.45, login: () => true, burner_max: 2, focus_from: 999, p_save: 2, p_max: 18, friction: 1.1, relic_rate: 0.5 };
  const fortress = { ...STRONG, def_share: 0.30, p_save: 2, p_max: 12, focus_from: 24 };
  console.log('\nSection 9, VU paid into the military by day:');
  console.log('  builder, 15% of income:  ', show(warChest(builder, days)));
  console.log('  warlord, 45% of income:  ', show(warChest(warlord, days)));
  console.log('  fortress, 30% of income: ', show(warChest(fortress, days)));

  const typical = { ...TYPICAL, p_save: 2, p_max: 18, focus_from: 14 };
  const [, cut] = long({ ...typical, emb_from: 10 }, 'embargoed'), [, free] = long(typical, 'free');
  console.log('\nSection 3, income of a player cut off from one core from day 10, against a free one:');
  for (const d of [20, 30, 40, 50, 60]) console.log(`  day ${d}: ${lpad(cut[d][1].toFixed(0), 5)} against ${lpad(free[d][1].toFixed(0), 5)} VU a day, ${(100 * cut[d][1] / free[d][1]).toFixed(0)}%`);

  const idle = new Player('idle', { login: () => false, burner_max: 0, combos: false, def_share: 0, nodes: () => [0, 0], relic_rate: 0 });
  const rows = run(idle, 90);
  console.log('\nSection 4, a player who never logs in after day 1:');
  console.log(`  daily Drop on days 1, 30, 60 and 90: [${[1, 30, 60, 90].map(d => pyRound(rows[d - 1][1])).join(', ')}] VU`);
  console.log(`  collected by day 90: ${pyRound(idle.incomeVu)} VU`);

  const daily = { ...typical, login: () => true };
  const [, present] = long(daily, 'present'), [, away] = long({ ...daily, login: (d) => !(d >= 20 && d <= 33) }, 'away');
  let a = 0, b = 0; for (let d = 1; d <= 60; d++) { a += away[d][1]; b += present[d][1]; }
  console.log(`  absent on days 20 to 33, daily logins otherwise: ${(100 * a / b).toFixed(0)}% of a present player's income by day 60, daily income on day 60 ${Math.trunc(away[60][1])} against ${Math.trunc(present[60][1])} VU`);

  console.log('\nSection 12, days to Utopia by Relics a day:');
  for (const [name, style, rates] of [['Ideal', IDEAL, [0.6, 0.9]], ['Strong', STRONG, [0.6, 0.9]], ['Typical', TYPICAL, [0.6, 0.7]]])
    for (const rate of rates) { const [p] = bestOf({ ...style, relic_rate: rate }, name); console.log(`  ${pad(name, 8)} at ${rate.toFixed(1)} a day: ${p.utopiaDays} days`); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
  loadRules(args[0]);
  pacingTable();
  if (process.argv.includes('--all')) extras();
}
