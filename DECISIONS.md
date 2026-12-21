# Decisions

Where the build departs from the spec, fills a gap the spec left open, or simplifies something. The spec remains the reference for the rules; `supabase/rules.json` holds every number.

## Rules and server

| Decision | Why |
| --- | --- |
| The second item of the first-session checklist is "upgrade the Capitol to level 2", not "upgrade the Mine" | Nothing may exceed the Capitol's level, so on day 1 the Mine cannot be upgraded first. The rule was kept and the tutorial changed. |
| Wonders are stored as a count on the planet (`planets.wonders`) plus an `offline` map, not in a table of their own | They are always built in order, so a count is the whole truth. |
| Prices and build times reach the client inside `get_state` (`planet.quotes`). `get_rules()` returns the rules row for everything else. | One source for every price the interface shows, including discounts and multipliers. The client never recomputes a cost. |
| Seats are rotated by the galaxy seed but not jittered | Travel times stay exact and easy to reason about. `map.jitter` is unused. |
| Edicts start and end at the start of a Drop | Keeps "three days" equal to three Drops. |
| A Vault at level 0 protects nothing | The spec gives the protection per level only. |
| `link_device` answers `{ok:false}` on a wrong key instead of raising | A raised error would roll back the row that counts failed attempts. |
| Unread counts are computed in the browser | They are per device, and the server needs no extra state. |
| The tick skips an event that raises, prints a public `GLITCH` headline and stores the error in `news.data` | One broken arrival must not stop the galaxy for everyone. Drops and the season end are not skipped. Tests run with `sbs.strict = on`, where any failure fails the test. |
| The Utopian scripted season also sells core for Bux at 3 Bux a core, and ends on day 39 | Within the spec's window of day 28 to 40. |
| Edicts are switched off in `tests/04_fleets_combat.test.mjs` | Seeded edicts (Solar Flare, Amnesty) changed travel times and Unrest under the assertions. Edicts are covered in `tests/05`. |

## Client

| Decision | Why |
| --- | --- |
| **Offline practice mode** (`src/net/local.js`), not in the spec | With `config.js` empty, the same `schema.sql` runs in the browser on PGlite, with four seats on one device. It lets anyone try the game before creating a Supabase project, and it is how the interface was tested. PGlite is loaded only in this mode. |
| Icons live in `src/ui/art.js`, not in `pix.js`, and are drawn to one small image each instead of one atlas | 78 hand-drawn 14 x 14 sprites on one palette: every resource, structure, station, ship, Wonder, gift, trap and combo, the tabs and the status marks. `pix.js` centres each in a 16 x 16 cell and adds a dark outline. A glyph generated from the name remains only as a fallback for a key without art. |
| A planet's layout is fixed: the Capitol on the pole, five buildings in a ring round it, five more further down, four Wonders on the equator and the fifth floating over the pole | Every building has room, nothing hangs from the underside, and Wonders break the outline where the map can see them. |
| A planet shows everything when it is selected, on the Planet screen, or when the camera closes to within 150 units of it. Otherwise it shows its Capitol, Wonders, stations and ring. | The spec's "the other buildings appear when the camera flies in", without needing a tap first. The buildings pop in one after another. |
| At most eight crates circle the home planet | The tray on the Planet screen shows the true count. Fourteen crates hid the planet. |
| A dormant site is not drawn | It was a ghost at 18% opacity that read as a rendering fault. It appears when somebody settles near it. |
| A Steward lot's chips fly from the taker's planet to the Exchange and back | A Steward lot has a bot's planet behind it or none; the trade still deserves its chips. |
| A Wonder the commander has not unlocked shows as "???" with a lock on the Planet screen too | The catalog already hid it. |
| The fall into Exile plays once per fall, also for a commander who was conquered while away | The spec describes the moment; most commanders are not watching when it happens. |
| The season end is a ten-second show with a "SHOW THE RESULTS" button, then the result screen | The orbit and the fireworks need the screen to themselves. |
| The stock bar wraps to two rows on a phone | Seven counters with six-digit numbers do not fit 412 px in one row. |
| A sheet shifts the 3D view instead of dimming it | On a phone the sheet covers the lower part of the screen; the camera's view offset keeps the subject in the part that is free. |
| The camera returns to where it was when you leave the Planet tab | |
| Identical Steward lots from one player share a row on the Exchange board | A bot that is away for three weeks would otherwise fill the board. |
| The Low graphics step keeps the tone and colour pass and drops only the bloom. Medium and High draw into a multisampled target (2x and 4x). | Without the colour pass the sky and every glow came out too dark. Without multisampling the rings and toy edges were jagged. |

## How the world is drawn

The spec asks for instancing of stars, rocks, trees, ships and particles. The build reaches the same end with three tools in `src/gfx/materials.js`:

- **Baking.** A toy is a handful of primitives. Everything in it that stands still is merged into one mesh, with colour, glow, gloss and rim light written into each vertex, so a building or a hull is one draw call and looks exactly as its parts did. Moving parts (a flag, a radar ear, a drill wheel) stay separate.
- **Merged scenery.** A planet's volcanoes, islands, clouds or trees are one mesh per planet, built once per level of detail and cached.
- **Instancing.** Belt boulders, the crates in orbit, and every ship on the map: one instanced mesh per ship class and owner colour, however many fleets are flying. All routes are one set of line segments.

Far planets use lighter scenery and a frozen single mesh per Wonder; belts swap to 20-triangle boulders when the map is zoomed out; a fleet seen from very far away shows half its hulls.

Measured in headless Chrome (scene pass only, 1280 x 800):

| Scene | Draw calls | Triangles |
| --- | --- | --- |
| Three commanders, day 53, one or two Wonders each: home view | 43 | 19,000 |
| The same galaxy zoomed all the way out | 86 | 40,000 |
| The same, own planet close up | 62 | 24,000 |
| Stress: six planets with every building at 10, five Wonders and all stations, 24 fleets of twelve hulls, zoomed all the way out | 191 | 100,000 |

The spec's budget is 150 draw calls and 80,000 triangles. Ordinary play is well inside it; the stress case is about a quarter over. Before the batching work the home view of the first galaxy cost 441 draw calls and 111,000 triangles, and the close-up 339 and 90,000.

Ship hulls have 84 (Corvette) to 412 (Dreadnought) triangles, against the spec's 40 to 150: Probe 252, Hauler 244, Frigate 276, Dropship 360, Corsair 116.

## The animation list of section 17

Every row of the list plays. Where the build differs from the wording:

| Moment | Difference |
| --- | --- |
| Daily Drop | At most eight pods fall, however many crates were banked. |
| Battle replay | Militia are shown as a line of small guard craft. Defense platforms and outposts fight in the numbers but are not drawn in the replay. Attackers always enter from the left of the screen. |
| Golden Age | The count of Drops is on the planet's label ("GOLDEN AGE 3/7") and in the banner bar. |
| Embargo | The chain is a pixel-art chain in magenta, not a dashed red line. |
| Gather | Nuggets hop aboard at every kind of site, tinted by the site. There are no separate wisps for a nebula. |
| Exchange station | The sixteen lanterns no longer pulse one by one; they twinkle with sparkles. |
| Derelict | The three pieces tumble as one wreck round a beacon that blinks with a sparkle. |
| Interface flourishes | They run on the page's clock (CSS and the Web Animations API), the world on the game clock. Reduced motion turns both into plain banners and instant changes. |
| Sound | Seven effects were added to the twelve: thud, whoosh, blip, boom, firework, flip, crack. |

Animations that outlive a rebuild of the object they play on (a shield bubble, the ring wipe, a combo arc) are marked as guests and move to the new object; see `World.swap` in `src/gfx/map.js`.

## Not verified here

- **A real Supabase project.** The SQL was run and tested on PGlite (Postgres in WebAssembly), and the interface was driven end to end in headless Chrome against that same SQL in practice mode. The Supabase path (anonymous sign-in, PostgREST calls, the Realtime poke channel) is written to the documented APIs but was not run against a live project. Run the fifteen-minute check in the README after setup.
- **Real phones, real GPUs and frame rates.** Screens were checked at 412 x 880 and 1280 x 800 in headless Chrome with a software renderer. Every animation was filmed there with a stepped clock and looked at frame by frame, which shows what plays but not how smoothly. The quality step-down and the fps cap are in place but were not measured on devices. Pinch and drag were not exercised.
- **Fonts.** Press Start 2P and Pixelify Sans load from Google Fonts. The test environment could not reach them, so screenshots used the monospace fallback.
- **Sound.** The effects are synthesized with WebAudio and were not listened to.
