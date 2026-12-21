// Honest forecasts from what the player can see. The server decides; this only predicts.
import { store } from './store.js';

const stat = (cls, k) => cls === 'corsair' ? (store.rules.exile.corsair[k] ?? 0) : (store.rules.ships[cls]?.[k] ?? 0);
export const strength = (ships) => Object.entries(ships ?? {}).reduce((s, [k, n]) => s + Number(n) * stat(k, 'str'), 0);
export const cargo = (ships) => Object.entries(ships ?? {}).reduce((s, [k, n]) => s + Number(n) * stat(k, 'cargo'), 0);

export function travel(ships, from, to, mission, originPlanet) {
  const r = store.rules, list = Object.entries(ships ?? {}).filter(([, n]) => Number(n) > 0);
  if (!list.length || !from || !to) return null;
  const dist = Math.round(Math.hypot(from.x - to.x, from.y - to.y) * 10) / 10;
  let speed = r.map.base_speed_units_per_hour * Math.min(...list.map(([k]) => stat(k, 'speed')));
  const small = list.every(([k]) => k === 'corvette' || k === 'probe');
  if (small && Number(ships.corvette ?? 0) >= r.fleet_combos.wolfpack.req.corvette) speed *= r.fleet_combos.wolfpack.effect.speed;
  if (store.s.me.effects.some(e => e.key === 'warp_coupon')) speed *= r.gifts.genuine.warp_coupon.effect.next_fleet_speed_mult;
  let hours = dist / speed;
  const ed = store.s.galaxy.edict?.active;
  if (ed === 'solar_flare' || ed === 'trade_winds') hours *= r.edicts.list[ed].travel_time_mult;
  const legs = ['gather', 'raid', 'scout'].includes(mission) ? 2 : 1;
  let fuel = list.reduce((s, [k, n]) => s + Number(n) * stat(k, 'fuel100'), 0) * dist / 100 * legs;
  if (originPlanet?.combos?.includes('war_economy')) fuel *= r.combos.war_economy.effect.fleet_fuel;
  return { dist, hours, fuel: Math.ceil(fuel - 1e-9) };
}

// Win, Lose or Toss-up against a planet, with unseen defenders shown as a range.
export function battle(ships, planet) {
  const r = store.rules;
  let a = strength(ships);
  if (Number(ships.corvette ?? 0) >= 5 && Number(ships.frigate ?? 0) >= 5 && Number(ships.dreadnought ?? 0) >= 1) a *= r.fleet_combos.combined_arms.effect.strength;
  const day = store.s.galaxy.day, d = r.defense;
  const known = planet.full || store.s.me.snapshots.find(x => x.planet === planet.id);
  const militiaCap = d.militia_base + d.militia_per_day * day + d.militia_per_day_sq * day * day;
  let lo, hi;
  if (known) {
    const src = planet.full ? planet : known;
    const docked = planet.full ? store.s.fleets.filter(f => f.status === 'docked' && f.loc_id === planet.id).reduce((s, f) => s + strength(f.ships), 0)
      : (known.docked ?? []).reduce((s, f) => s + strength(f.ships), 0);
    const plat = Number(src.stations?.platform ?? 0) > 0 ? r.stations.platform.strength[src.stations.platform - 1] : 0;
    const shield = 1 + (d.shield_per_level + (planet.type === 'tide' ? r.perks.tide.shield_per_level_bonus : 0)) * Number(src.structures?.shield ?? 0);
    lo = hi = (docked + plat + Number(src.militia ?? 0)) * shield;
  } else {
    const plat = Number(planet.stations?.platform ?? 0) > 0 ? r.stations.platform.strength[planet.stations.platform - 1] : 0;
    lo = plat + militiaCap * 0.25; hi = (plat + militiaCap * 1.3) * 1.5;
  }
  const s = r.combat.rng_spread;
  const verdict = a * (1 - s) > hi ? 'Win' : a * (1 + s) <= lo ? 'Lose' : 'Toss-up';
  const keep = a > hi ? Math.sqrt(1 - (hi / a) ** 2) : 0;
  return { attack: Math.round(a), lo: Math.round(lo), hi: Math.round(hi), verdict, keep, known: !!known };
}
