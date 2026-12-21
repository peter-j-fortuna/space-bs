# Space BS (Buy/Sell)

An asynchronous sci-fi trading and conquest game for 3 to 12 friends. Everyone gets a Daily Drop of resources, every planet type has a monopoly on one core resource, anything can be traded for anything, and a season ends by Utopia, by Hegemony, or on day 90.

- **Client:** a static site. No build step. three.js for the toy galaxy, Preact + htm for the pixel interface.
- **Server:** one Supabase project. Every rule lives in SQL functions; the browser can only call them.
- **Hosting:** GitHub Pages and the Supabase free plan.

## Try it in two minutes (no server)

```
npm install
npx serve .
```

Open the address it prints. With `config.js` empty, the game starts in **offline practice mode**: the real `supabase/schema.sql` runs inside your browser on PGlite. Create a sandbox galaxy, add two bots, press Start, and use **SET > Sandbox tools** to warp the clock. The four **practice seats** let you play several commanders on one device. Practice data lives in that browser only.

Add `?local` to the address to force practice mode even when `config.js` is filled in.

## Going live

1. Create a Supabase project on the free plan and note its project URL.
2. In **Authentication > Sign In / Providers**, allow **anonymous sign-ins**.
3. Open the **SQL editor**, paste all of `supabase/schema.sql` and run it. It is safe to run again after an update.
4. In **Project Settings > API keys**, copy the **publishable** key. It starts with `sb_publishable_`.
5. Put the URL and the key in `config.js`. Both are safe to publish: the key can do nothing except call the game's functions.
6. Push the repo to GitHub as a public repository and turn on **GitHub Pages** for the main branch root.
7. Open the Pages URL, create a **sandbox** galaxy and run the checks below.
8. Create the real galaxy, send the invite link, and press **Start** at the hour the group wants its Daily Drop.

### Fifteen-minute check in a sandbox galaxy

1. Create a sandbox galaxy, add two bots and start it.
2. Open a crate, upgrade the Capitol, then the Mine, warp, and see the builds finish.
3. Send the Hauler to the asteroid belt, warp 24 hours, and see it return with Ore.
4. Warp three days and take a Steward offer from a bot.
5. Reach Mine 3 and Refinery 3 and see the Smelter Loop combo.
6. Light a burner and see its multiplier in the next crate.
7. Raid a bot planet and watch the battle replay in Comms > Reports.
8. From a second browser profile, send a trap, open it, and see the effect.

### Optional extras

| Extra | What it does | How |
| --- | --- | --- |
| Scheduled tick | Processes arrivals and Drops every 5 minutes, so reports are ready before anyone opens the game | Enable `pg_cron` in the project and run `supabase/optional_cron.sql` |
| Keep-alive | One API request a day, so a quiet week cannot pause the free project | `.github/workflows/keepalive.yml`. Add the repository variables `SUPABASE_URL` and `SUPABASE_KEY` (the publishable key). |
| Sign-in hardening | Stops strangers minting accounts if the link leaks | Turn on CAPTCHA for sign-ins in the Supabase Authentication settings |

GitHub switches off scheduled workflows in a public repository after 60 days without activity. A season can run 90 days, so push any commit around the midpoint or re-enable the workflow.

## Running a season

- The invite link works all season: the Pages URL with `?g=CODE`. Latecomers see the standings and the free colours before they join, and arrive with a catch-up crate and a few days of shelter.
- There are no passwords. Each player has a 12-character **Commander Key** (SET > Settings). Ask everyone to write it down on day 1; typing it on another device carries the account over. A lost key can be read in the `profiles` table of the Supabase dashboard.
- One project can host any number of galaxies, so sandbox tests and real seasons can share it.
- A finished galaxy stays readable. Start a new one for the next season.
- Do not edit the `rules` row during a season. Costs and yields would change under the players' feet.
- If the BS Times ever prints a `GLITCH` headline, one event failed and was skipped so the galaxy could carry on. The row in the `news` table holds the error text.

## Working on the repo

| Command | Does |
| --- | --- |
| `npm test` | Rebuilds `schema.sql`, then runs every SQL test and the three scripted seasons in PGlite (about two minutes) |
| `npm run sim` | Prints the pacing table from `supabase/rules.json`. Add `-- --all` for the supporting numbers. |
| `npm run build:schema` | Concatenates `supabase/sql/*.sql` and `rules.json` into `supabase/schema.sql` |
| `npx serve .` | Serves the site locally. ES modules need http, not a file path. |
| `?still` on the address | Stops the frame loop. `stage.step(ms)` in the console then advances the game clock by hand, which is how the animations were filmed frame by frame. |

Edit the files in `supabase/sql/` and `supabase/rules.json`, never `schema.sql` itself.

```
index.html, config.js, css/ui.css
src/main.js            boot, identity, routing, glue between state, screens and world
src/net/               api.js (the only door to the server), local.js (practice mode on PGlite)
src/state/             store.js (the state document), forecast.js (travel and battle forecasts)
src/ui/                the screens: home, hud, planet, exchange, fleets, comms, more; kit.js;
                       art.js and pix.js (the pixel icons), juice.js (banners, stamps, confetti, the Exile crack)
src/gfx/               stage (renderer, camera, picking), map (the World), planets, ships, space,
                       materials (toy look, baking, textures, sparkles), clock and tween (one steppable clock),
                       shows (every one-shot animation), fx (which show plays when the state changes)
src/audio/sfx.js       nineteen synthesized effects
supabase/rules.json    every number in the game
supabase/sql/          tables, helpers, lobby, tick and Drop, economy, fleets, combat, exchange, social, state, grants
tests/                 PGlite harness and seven test files
tools/                 build-schema.mjs, sim.mjs, balance_sim.py (the reference the simulator was ported from)
```

## How it stays honest

- Row level security is on for every table and there are no policies. The browser cannot read or write a table.
- Every action is a `security definer` function that works out who is calling from the session, checks the rules and changes the data. `get_state` builds a different document for each player, so nobody receives what they should not see.
- The anonymous role can run exactly one function, `ping()`.
- All player text (names, notes, messages, billboards) is rendered as text, never as HTML.
- Realtime carries only "something changed". No game data travels in a broadcast.

See `DECISIONS.md` for where the build departs from the spec, how the world is drawn and what it costs, and what was not verified.
