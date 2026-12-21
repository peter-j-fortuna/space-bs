#!/usr/bin/env python3
"""Space BS (Buy/Sell) balance simulator.

Plays one Forge player through a season, one day at a time, with no enemy
action, using the same rules.json the game's SQL loads. It prints the pacing
table of section 12 of the build spec.

    python3 balance_sim.py [path/to/rules.json] [--all]

--all also prints the supporting numbers quoted elsewhere in the spec: the war
chests behind the conquest table (section 9), the cost of being cut off from
one core (section 3) and what an absent player collects (section 4).

The model, in short
- One login a day, right after the Drop. A style may skip days; skipped Drops
  wait as crates and are opened at the next login.
- At each login the player opens crates, pays a fixed share of income into
  defense, buys (and, if the style rushes, finishes) the next Wonder when it
  can, then fills its build slots.
- Build choice is greedy. The candidate with the shortest payback in value
  units (VU) a day wins. While a Wonder is being saved for, anything that pays
  back within p_save days is still bought, and anything up to p_max days is
  bought only if the Wonder stays affordable afterwards.
- Foreign core is bought with own core at a fixed rate (`friction`).
- Relics and node income arrive at a fixed daily rate set by the style.
- Each style reports its best result over a small sweep of p_save, p_max and
  the day it starts saving for Wonders.
- A finish of N days means the seventh Golden Age Drop lands exactly N days
  after the season started. Day d of a season begins d - 1 days in.
"""
import itertools
import json
import math
import os
import sys

RULES = {}


def load_rules(path=None):
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules.json")
    with open(path) as f:
        RULES.clear()
        RULES.update(json.load(f))


# ---------------------------------------------------------------- rule helpers

def vu(cost):
    """Value of a basket in value units. Any core counts 3."""
    v = RULES["value_units"]
    core3 = {"own": 3, "left": 3, "right": 3, "core": 3}
    return sum(n * (v.get(k) or core3[k]) for k, n in cost.items())


def round5(x):
    return int(5 * round(x / 5.0)) if x >= 10 else int(math.ceil(x))


def level_cost(skey, level):
    s = RULES["structures"][skey]
    out = {}
    for k, base in s["cost"].items():
        if level >= s.get("from", {}).get(k, 1):
            out[k] = round5(base * s["growth"] ** (level - 1))
    return out


def level_hours(skey, level):
    return RULES["structures"][skey]["hours"] * RULES["queues"]["hours_growth"] ** (level - 1)


def yield_at(skey, level):
    y = RULES["structures"][skey].get("yield")
    if not y or level <= 0:
        return 0
    return y["a"] * level + y["b"] * level * level


def base_drop(day):
    g = 1 + RULES["drop"]["growth_per_day"] * (day - 1)
    return {k: v * g for k, v in RULES["drop"]["base"].items()}


ECO = ["mine", "refinery", "extractor", "hub"]


# ---------------------------------------------------------------------- player

class Player:
    def __init__(self, name, **kw):
        st = RULES["start"]
        self.name = name
        self.res = dict(st["resources"], relic=0.0)
        self.lv = {k: 0 for k in RULES["structures"]}
        self.lv.update(st["structures"])
        self.burner = {"ember": 0, "brine": 0, "spore": 0}   # level of each burner, 0 = none
        self.lit = {"ember": 0, "brine": 0, "spore": 0}      # Drops lit at the current level
        self.wonders = 0
        self.wonder_times = []     # planned completion of each Wonder, as a day number, before rushing
        self.t_free = 0.0          # time the Wonder in progress completes (days since the start)
        self.queue = []            # (day it completes, structure)
        self.banked = []           # unopened crates
        self.utopia_days = None    # days after the start at which the 7th Golden Age Drop lands
        self.income_vu = 0.0
        self.mil = 0.0             # VU paid into defense so far
        self.spent = 0.0
        self.core_made = self.core_used = self.core_burned = 0.0
        self.rushed = 0
        self.reserve_on = False
        self.last = {}
        # style
        self.combos_on = kw.get("combos", True)
        self.burner_max = kw.get("burner_max", 3)
        self.burner_from = kw.get("burner_from", 4)
        self.def_share = kw.get("def_share", 0.15)
        self.login = kw.get("login", lambda d: True)
        self.relic_rate = kw.get("relic_rate", 0.5)
        self.relic_from = kw.get("relic_from", 5)
        self.nodes = kw.get("nodes", lambda d: (100 if d >= 2 else 0, 0))   # extra Ore, Fuel a day
        self.gifts = kw.get("gifts", False)       # Soft Power: 5 gifts sent
        self.peace = kw.get("peace", False)       # World Peace: pacts with all, no embargo
        self.friction = kw.get("friction", 1.0)   # own core paid per foreign core
        self.reserve_from = kw.get("reserve_from", 999)   # day Trinity Reserve is first held
        self.rush = kw.get("rush", False)
        self.sensor_goal = kw.get("sensor_goal", 0)       # Sensor level wanted for Think Tank
        self.emb_from = kw.get("emb_from", 999)           # day the left core is embargoed
        self.stop_at_win = kw.get("stop_at_win", True)
        # policy, swept by best_of()
        self.p_save = kw.get("p_save", 6)
        self.p_max = kw.get("p_max", 25)
        self.focus_from = kw.get("focus_from", 1)

    # -- multipliers

    def harmony(self, lv=None):
        lv = lv or self.lv
        h = 50 + 4 * lv["biodome"] + 5 * self.wonders
        if self.combos_on and self.gifts and lv["biodome"] >= 3:
            h += 5
        if self.combos_on and self.peace:
            h += 5
        return min(100, h)

    def active(self, lv=None, burner=None):
        """Names of the combos this planet currently meets."""
        lv = lv or self.lv
        out = set()
        if not self.combos_on:
            return out
        h = self.harmony(lv)
        for name, c in RULES["combos"].items():
            ok = True
            for rk, rv in c["req"].items():
                if rk == "harmony":
                    ok &= h >= rv
                elif rk == "stat_gifts_sent":
                    ok &= self.gifts
                elif rk in ("types_owned", "station_platform"):
                    ok = False                      # one planet, no stations in this model
                elif rk in ("pacts_with_all", "no_embargo"):
                    ok &= self.peace
                elif rk == "stock_each_core":
                    ok &= self.reserve_on
                elif rk == "burners_min":
                    ok &= min((burner or self.burner).values()) >= rv
                else:
                    ok &= lv.get(rk, 0) >= rv
            if ok:
                out.add(name)
        return out

    def mults(self, lv=None, burner=None):
        lv = lv or self.lv
        burner = burner or self.burner
        m = {"ore": 1.0, "fuel": 1.0, "bux": 1.0, "core": 1.0}
        hm = 0.8 + 0.4 * self.harmony(lv) / 100
        for k in m:
            m[k] *= hm
        if self.wonders >= 1:
            for k in m:
                m[k] *= 1.05
        for c in self.active(lv):
            for k, v in RULES["combos"][c]["effect"].items():
                if k in m:
                    m[k] *= v
        levels = RULES["burners"]["levels"]
        for core, target in RULES["burners"]["boosts"].items():
            if burner[core] > 0:
                m[target] *= levels[burner[core] - 1]["mult"]
        low = min(burner.values())
        if low > 0:
            m["core"] *= levels[low - 1]["mult"]
        return m

    def prod(self, day, lv=None, burner=None):
        """One day's output, and the own-core cost of that day's burns."""
        lv = lv or self.lv
        burner = burner or self.burner
        b = base_drop(day)
        m = self.mults(lv, burner)
        ore_nodes, fuel_nodes = self.nodes(day)
        out = {"ore": (b["ore"] + yield_at("mine", lv["mine"])) * m["ore"] + ore_nodes,
               "fuel": (b["fuel"] + yield_at("refinery", lv["refinery"])) * m["fuel"] + fuel_nodes,
               "bux": (b["bux"] + yield_at("hub", lv["hub"])) * m["bux"],
               "core": (b["core"] + yield_at("extractor", lv["extractor"])) * m["core"]}
        levels = RULES["burners"]["levels"]
        burn = sum(levels[l - 1]["burn"] * (1.0 if c == "ember" else self.friction)
                   for c, l in burner.items() if l > 0)
        return out, burn

    def net_vu(self, day, lv=None, burner=None):
        out, burn = self.prod(day, lv, burner)
        return out["ore"] + out["fuel"] * 1.5 + out["bux"] + (out["core"] - burn) * 3

    def wonder_mult(self):
        m = 1.0
        for c in self.active():
            m *= RULES["combos"][c]["effect"].get("wonder_cost", 1.0)
        return m

    def hours_mult(self):
        m = 1.0
        for c in self.active():
            m *= RULES["combos"][c]["effect"].get("build_hours", 1.0)
        if self.wonders >= 2:
            m *= RULES["wonder_perks"]["w2"]["build_hours_mult"]
        return m

    # -- paying

    def norm(self, cost):
        """Express a cost in what a Forge world holds: Ember is own core, the rest is bought with it."""
        out = {}
        for k, n in cost.items():
            if k in ("own", "ember", "core"):
                out["core"] = out.get("core", 0) + n
            elif k in ("left", "right", "brine", "spore"):
                out["core"] = out.get("core", 0) + n * self.friction
            else:
                out[k] = out.get(k, 0) + n
        return out

    def can(self, cost):
        floor = (100 + 200 * self.friction) if self.reserve_on else 0   # keep the Trinity Reserve on the shelf
        return all(self.res[k] - (floor if k == "core" else 0) >= n - 1e-9
                   for k, n in self.norm(cost).items())

    def pay(self, cost):
        c = self.norm(cost)
        for k, n in c.items():
            self.res[k] -= n
        self.core_used += c.get("core", 0)
        self.spent += vu(c)

    def wonder_cost(self, w):
        scale = self.wonder_mult()
        return {k: math.ceil(n * (scale if k != "relic" else 1)) for k, n in w["cost"].items()}

    # -- one day

    def step(self, day):
        t = day - 1.0                       # this day's Drop lands t days after the start
        if day >= self.emb_from:
            self.burner["brine"] = 0
            self.reserve_from = 999
            self.focus_from = 999
        self.reserve_on = (self.combos_on and day >= self.reserve_from
                           and self.res["core"] >= 100 + 200 * self.friction)
        for q in [q for q in self.queue if q[0] <= day]:
            self.queue.remove(q)
            self.lv[q[1]] += 1
        inc, burn = self.prod(day)
        for c in self.burner:
            if self.burner[c] > 0:
                self.lit[c] += 1
        inc["relic"] = self.relic_rate if day >= self.relic_from else 0
        self.core_made += inc["core"]
        self.core_burned += burn
        inc["core"] -= burn
        self.income_vu += inc["ore"] + inc["fuel"] * 1.5 + inc["bux"] + inc["core"] * 3
        self.last = inc
        self.banked.append((day, inc))
        if not self.login(day):
            return
        for crate_day, crate in self.banked:
            for k, n in crate.items():
                self.res[k] += n
            if self.def_share > 0 and crate_day >= 8:      # the defense share comes out of every crate opened
                for k in ("ore", "fuel", "bux", "core"):
                    take = crate[k] * self.def_share
                    self.res[k] -= take
                    self.mil += take * (3 if k == "core" else RULES["value_units"][k])
        self.banked = []
        for _ in range(5):                  # several Wonders can be bought in one login if each is rushed
            if not self.buy_wonder(day, t):
                break
        slots = RULES["queues"]["structure_slots"] + (1 if self.lv["capitol"] >= RULES["queues"]["extra_slot_at_capitol"] else 0)
        while len(self.queue) < slots:
            pick = self.choose(day)
            if not pick:
                break
            kind, key, cost = pick
            self.pay(cost)
            if kind == "structure":
                hours = level_hours(key, self.lv[key] + 1) * self.hours_mult()
                self.queue.append((day + max(1, math.ceil(hours / 24 - 1e-9)), key))
            else:
                self.burner[key] += 1
                self.lit[key] = 0

    @staticmethod
    def golden_age_ends(t_done):
        """Days after the start at which the 7th Golden Age Drop lands, for a fifth Wonder online at t_done.

        Drops land at whole days. A Wonder that comes online at the same instant as a Drop misses
        that Drop, because the Drop is handled first.
        """
        return math.floor(t_done + 1e-9) + RULES["season"]["utopia_countdown_days"]

    def buy_wonder(self, day, t):
        # Rush the Wonder in progress with Bux, if that still leaves the Bux for the next one.
        if self.rush and self.t_free > t + 1e-9:
            tier = math.ceil(self.lv["capitol"] / RULES["tier"]["capitol_levels_per_tier"])
            cost = math.ceil((self.t_free - t) * 24) * RULES["rush"]["bux_per_hour_per_tier"] * tier
            nxt = RULES["wonders"][self.wonders]["cost"]["bux"] * self.wonder_mult() if self.wonders < 5 else 0
            if self.res["bux"] >= cost + nxt:
                self.res["bux"] -= cost
                self.rushed += cost
                self.t_free = t
                if self.wonders == 5:
                    self.utopia_days = self.golden_age_ends(t)
        if self.wonders < 5 and self.t_free <= t + 1e-9 and day >= self.focus_from:
            w = RULES["wonders"][self.wonders]
            if self.lv["biodome"] >= w["needs_biodome"]:
                cost = self.wonder_cost(w)
                if self.can(cost):
                    self.pay(cost)
                    done = t + w["hours"] * self.hours_mult() / 24.0
                    self.t_free = done
                    self.wonders += 1
                    self.wonder_times.append(round(done + 1, 1))
                    if self.wonders == 5:
                        self.utopia_days = self.golden_age_ends(done)
                    return True
        return False

    def queued(self, key):
        return any(q[1] == key for q in self.queue)

    def choose(self, day):
        """Pick the next purchase: ("structure" | "burner", key, cost), or None."""
        cap = self.lv["capitol"]
        reserve = {}
        focus = self.wonders < 5 and day >= self.focus_from
        if focus:
            w = RULES["wonders"][self.wonders]
            have = self.lv["biodome"] + (1 if self.queued("biodome") else 0)
            if have < w["needs_biodome"] and not self.queued("biodome"):
                if self.lv["biodome"] < cap:
                    c = level_cost("biodome", self.lv["biodome"] + 1)
                    if self.can(c):
                        return ("structure", "biodome", c)
                    reserve = c
                elif not self.queued("capitol"):
                    c = level_cost("capitol", cap + 1)
                    if self.can(c):
                        return ("structure", "capitol", c)
                    reserve = c
            else:
                reserve = {k: n for k, n in self.wonder_cost(w).items() if k != "relic"}

        def both(c):
            m = dict(reserve)
            for k, n in c.items():
                m[k] = m.get(k, 0) + n
            return self.can(m)

        def ok(c, payback):
            if not self.can(c):
                return False
            if not reserve:
                return payback <= self.p_max
            return payback <= self.p_save or (payback <= self.p_max and both(c))

        base = self.net_vu(day)
        best = None
        cands = []
        wanted = ECO + ["biodome"] + (["sensor"] if self.lv["sensor"] < self.sensor_goal else [])
        for sk in wanted:
            if self.queued(sk) or self.lv[sk] >= RULES["season"]["structure_max"]:
                continue
            level = self.lv[sk] + 1
            c = level_cost(sk, level)
            if day >= self.emb_from and "left" in c:
                continue                                   # the embargoed core is this world's left core
            lv2 = dict(self.lv)
            lv2[sk] = level
            gain = self.net_vu(day, lv2) - base
            if sk == "sensor":
                gain = max(gain, vu(c) / 8.0)              # bought for the build-time combo
            cands.append((sk, c, gain, level > cap))
        blocked_best = max([g for _, _, g, blocked in cands if blocked] or [0])
        for sk, c, gain, blocked in cands:
            if blocked or gain <= 0:
                continue
            payback = vu(c) / gain
            if ok(c, payback) and (best is None or payback < best[0]):
                best = (payback, "structure", sk, c)
        if (blocked_best > 0 and not self.queued("capitol") and cap < RULES["season"]["structure_max"]
                and not (day >= self.emb_from and "left" in level_cost("capitol", cap + 1))):
            c = level_cost("capitol", cap + 1)
            waiting = sum(1 for _, _, g, blocked in cands if blocked and g > 0)
            payback = vu(c) / (blocked_best * max(1, waiting) * 0.8)
            if ok(c, payback / 1.5) and (best is None or payback < best[0]):
                best = (payback, "structure", "capitol", c)
        levels = RULES["burners"]["levels"]
        for core in self.burner:
            level = self.burner[core] + 1
            if level > self.burner_max or level > len(levels):
                continue
            if day >= self.emb_from and core == "brine":
                continue
            bl = levels[level - 1]
            if level == 1 and day < self.burner_from:
                continue
            if cap < bl["capitol"] or self.lit[core] < bl["lit_drops_needed"]:
                continue
            c = dict(bl["cost"])
            c["core" if core == "ember" else "brine"] = c.pop("core")
            b2 = dict(self.burner)
            b2[core] = level
            gain = self.net_vu(day, None, b2) - base
            if min(b2.values()) < level:                   # credit for the Full Burn it leads to
                gain += (base_drop(day)["core"] + yield_at("extractor", self.lv["extractor"])) * (bl["mult"] - 1)
            if gain <= 0:
                continue
            payback = vu(c) / gain
            if ok(c, payback) and (best is None or payback < best[0]):
                best = (payback, "burner", core, c)
        if best:
            return best[1], best[2], best[3]
        return None


# ------------------------------------------------------------------- running

def run(p, days=90):
    """Returns one row per day played: (day, income in VU, levels, burners, wonders bought)."""
    rows = []
    for day in range(1, days + 1):
        p.step(day)
        i = p.last
        rows.append((day, i["ore"] + i["fuel"] * 1.5 + i["bux"] + i["core"] * 3,
                     dict(p.lv), dict(p.burner), p.wonders))
        # The winning Drop lands utopia_days after the start, which is the Drop of day utopia_days + 1.
        if p.utopia_days is not None and day >= p.utopia_days and p.stop_at_win:
            break
    return rows


def best_of(style, name, days=90):
    """Sweeps the saving policy and returns (player, rows by day, policy) of the fastest finish."""
    best = None
    sweep = itertools.product((2, 3, 5, 8, 12), (12, 18, 25, 40, 60), (1, 6, 10, 12, 14, 16, 18, 20, 22))
    for p_save, p_max, focus_from in sweep:
        p = Player(name, **dict(style, p_save=p_save, p_max=p_max, focus_from=focus_from))
        rows = run(p, days)
        key = (p.utopia_days if p.utopia_days is not None else 999, -p.income_vu / max(1, len(rows)))
        if best is None or key < best[0]:
            best = (key, p, rows, (p_save, p_max, focus_from))
    return best[1], {r[0]: r for r in best[2]}, best[3]


# ---------------------------------------------------------------------- styles
# Node income assumes a 3-player galaxy: the home belt from day 2, then an outpost share of
# one rich asteroid (80 Ore a day) and one nebula (35 Fuel a day).

IDEAL = dict(rush=True, def_share=0.0, relic_rate=1.1, relic_from=3, reserve_from=5, gifts=True, peace=True,
             sensor_goal=3, burner_from=3,
             nodes=lambda d: ((100 if d >= 2 else 0) + (64 if d >= 10 else 0), 28 if d >= 10 else 0))
STRONG = dict(rush=True, def_share=0.15, relic_rate=0.7, relic_from=4, reserve_from=8, gifts=True, burner_max=3,
              friction=1.1, sensor_goal=3,
              nodes=lambda d: ((100 if d >= 2 else 0) + (48 if d >= 14 else 0), 21 if d >= 14 else 0))
TYPICAL = dict(def_share=0.15, relic_rate=0.5, relic_from=6, reserve_from=14, burner_max=1, friction=1.25,
               login=lambda d: d % 3 != 0)
PLAIN = dict(def_share=0.15, relic_rate=0.5, relic_from=6, burner_max=0, combos=False, friction=1.4,
             login=lambda d: d % 3 != 0)

STYLES = (("Ideal", IDEAL), ("Strong", STRONG), ("Typical", TYPICAL), ("No synergies", PLAIN))


def pacing_table():
    print("Style          Day 10   Day 20   Day 30   Utopia after   Policy (p_save, p_max, focus_from)")
    out = {}
    for name, style in STYLES:
        p, rows, policy = best_of(style, name)
        out[name] = (p, rows)
        inc = ["%6.0f" % rows[d][1] if d in rows else "     -" for d in (10, 20, 30)]
        finish = "%d days" % p.utopia_days if p.utopia_days is not None else "never"
        print("%-13s %s   %s   %s   %-12s   %s" % (name, inc[0], inc[1], inc[2], finish, policy))
    print("Income is in VU a day.")
    ideal = out["Ideal"][0]
    print("Ideal run: Wonders planned for days %s before rushing, %d Bux spent on rushing."
          % (ideal.wonder_times, ideal.rushed))
    return out


def extras():
    def long(style, name, **over):
        p = Player(name, **dict(style, stop_at_win=False, **over))
        rows = run(p, 90)
        return p, {r[0]: r for r in rows}

    def war_chest(style, days):
        out = {}
        for d in days:
            p = Player("x", **dict(style, stop_at_win=False))
            run(p, d)
            out[d] = round(p.mil)
        return out

    days = (15, 20, 30, 45, 60)
    builder = dict(STRONG, p_save=2, p_max=12, focus_from=20)
    warlord = dict(TYPICAL, def_share=0.45, login=lambda d: True, burner_max=2, focus_from=999,
                   p_save=2, p_max=18, friction=1.1, relic_rate=0.5)
    fortress = dict(STRONG, def_share=0.30, p_save=2, p_max=12, focus_from=24)
    print("\nSection 9, VU paid into the military by day:")
    print("  builder, 15% of income:  ", war_chest(builder, days))
    print("  warlord, 45% of income:  ", war_chest(warlord, days))
    print("  fortress, 30% of income: ", war_chest(fortress, days))

    typical = dict(TYPICAL, p_save=2, p_max=18, focus_from=14)
    _, cut = long(dict(typical, emb_from=10), "embargoed")
    _, free = long(typical, "free")
    print("\nSection 3, income of a player cut off from one core from day 10, against a free one:")
    for d in (20, 30, 40, 50, 60):
        print("  day %d: %5.0f against %5.0f VU a day, %.0f%%" % (d, cut[d][1], free[d][1], 100 * cut[d][1] / free[d][1]))

    idle = Player("idle", login=lambda d: False, burner_max=0, combos=False, def_share=0,
                  nodes=lambda d: (0, 0), relic_rate=0)
    rows = run(idle, 90)
    print("\nSection 4, a player who never logs in after day 1:")
    print("  daily Drop on days 1, 30, 60 and 90: %s VU" % [round(rows[d - 1][1]) for d in (1, 30, 60, 90)])
    print("  collected by day 90: %d VU" % round(idle.income_vu))

    daily = dict(typical, login=lambda d: True)
    _, present = long(daily, "present")
    _, away = long(dict(daily, login=lambda d: not (20 <= d <= 33)), "away")
    a = sum(away[d][1] for d in range(1, 61))
    b = sum(present[d][1] for d in range(1, 61))
    print("  absent on days 20 to 33, daily logins otherwise: %.0f%% of a present player's income by day 60, "
          "daily income on day 60 %d against %d VU" % (100 * a / b, away[60][1], present[60][1]))

    print("\nSection 12, days to Utopia by Relics a day:")
    for name, style, rates in (("Ideal", IDEAL, (0.6, 0.9)), ("Strong", STRONG, (0.6, 0.9)), ("Typical", TYPICAL, (0.6, 0.7))):
        for rate in rates:
            p, _, _ = best_of(dict(style, relic_rate=rate), name)
            print("  %-8s at %.1f a day: %s days" % (name, rate, p.utopia_days))

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    load_rules(args[0] if args else None)
    pacing_table()
    if "--all" in sys.argv:
        extras()
