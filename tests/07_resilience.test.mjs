// A single broken event must not stop a galaxy. Tests run strict; this file switches strict off, as in production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, fails } from './harness.mjs';
import { randomUUID } from 'node:crypto';

test('a failing arrival is skipped, reported in public, and the galaxy keeps ticking', async () => {
  const t = await boot();
  const { g, users, warp } = await t.galaxy();
  const [a] = users;
  await t.db.exec(`set sbs.strict = 'off'`);
  // a fleet whose target cannot be read: its arrival handler will raise
  const now = (await t.sql(`select game_now($1) as n`, [g]))[0].n;
  const fid = (await t.sql(`insert into fleets (galaxy_id, owner_player, ships, status, origin, target, mission, depart_at, arrive_at)
    values ($1, $2, '{"hauler":1}', 'outbound', '{"x":0,"y":0}', '{"kind":"planet","id":"not-a-uuid","x":1,"y":1}', 'gather', $3::timestamptz, $3::timestamptz + interval '1 hour') returning id`, [g, a.id, now]))[0].id;
  await t.sql(`insert into timeline (galaxy_id, due_at, kind, ref) values ($1, $2::timestamptz + interval '1 hour', 'fleet_arrive', $3)`, [g, now, fid]);
  await warp(30);
  const s = await a.state();
  assert.equal(s.galaxy.day, 2, 'the Drop after the broken event still happened');
  assert.equal(s.me.crates.length, 2);
  assert.ok(s.news.some(n => n.kind === 'glitch'), 'the skip is announced');
  assert.equal((await t.sql(`select count(*)::int as n from timeline where galaxy_id = $1 and done_at is null and due_at <= game_now($1)`, [g]))[0].n, 0);
  // strict mode, as used by every other test, raises instead
  await t.db.exec(`set sbs.strict = 'on'`);
  await t.sql(`insert into timeline (galaxy_id, due_at, kind, ref) values ($1, game_now($1), 'fleet_arrive', $2)`, [g, fid]);
  await t.sql(`update fleets set arrive_at = (select max(due_at) from timeline where ref = $1) where id = $1`, [fid]);
  await assert.rejects(a.state());
});

test('lobby: roster shows only locked-in commanders; leaving and ending', async () => {
  const t = await boot();
  const { g, code, users: [a, b, c] } = await t.galaxy(['forge', 'tide', 'bloom'], { start: false });
  const d = t.as(randomUUID()); await d.rpc('whoami'); await d.rpc('join_galaxy', { code });
  let pk = await a.rpc('peek_galaxy', { code });
  assert.equal(pk.players.length, 3);            // d has joined but not locked in
  await d.rpc('pick_planet', { g, seat: null, ptype: 'forge', pname_: 'Fourth', color: 7 });
  assert.equal((await a.rpc('peek_galaxy', { code })).players.length, 4);
  await d.rpc('leave_lobby', { g });
  assert.equal((await a.rpc('peek_galaxy', { code })).players.length, 3);
  await fails(b.rpc('end_galaxy', { g }), 'BAD_TARGET');   // only the host
  assert.deepEqual(await a.rpc('end_galaxy', { g }), { removed: true });
  await fails(b.rpc('peek_galaxy', { code }), 'BAD_TARGET');
  assert.equal((await b.rpc('my_galaxies')).length, 0);
  // a running season ends at once and stays readable
  const live = await t.galaxy();
  assert.deepEqual(await live.users[0].rpc('end_galaxy', { g: live.g }), { ended: true });
  const s = await live.users[1].state();
  assert.equal(s.galaxy.status, 'ended'); assert.ok(s.galaxy.winner);
});
