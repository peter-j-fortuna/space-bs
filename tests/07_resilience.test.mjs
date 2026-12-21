// A single broken event must not stop a galaxy. Tests run strict; this file switches strict off, as in production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './harness.mjs';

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
