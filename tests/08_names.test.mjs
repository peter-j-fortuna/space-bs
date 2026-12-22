import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, fails } from './harness.mjs';

const t = await boot();

test('renaming reaches lobbies and running seasons, not finished ones', async () => {
  const live = await t.galaxy();
  const [a] = live.users;
  const lobby = await t.galaxy(['forge', 'tide', 'bloom'], { start: false });
  await a.rpc('join_galaxy', { code: lobby.code });
  const done = await t.galaxy();
  await done.users[0].rpc('end_galaxy', { g: done.g });
  const doneBefore = (await t.sql(`select handle from players where galaxy_id = $1 and profile_id = (select profile_id from players where galaxy_id = $1 order by handle limit 1)`, [done.g]))[0];

  await fails(a.rpc('set_handle', { h: 'x' }), 'BAD_INPUT');
  await a.rpc('set_handle', { h: '  Starlord  ' });
  assert.equal((await a.rpc('whoami')).handle, 'Starlord');
  const s = await a.rpc('get_state', { g: live.g });
  assert.equal(s.players.find(p => p.id === a.id).handle, 'Starlord');
  const mine = await t.sql(`select p.handle, g.status from players p join galaxies g on g.id = p.galaxy_id
    where p.profile_id = (select profile_id from players where id = $1)`, [a.id]);
  assert.ok(mine.length >= 2);
  for (const r of mine) assert.equal(r.handle, 'Starlord');

  await done.users[0].rpc('set_handle', { h: 'Retired' });
  const after = await t.sql(`select handle from players where galaxy_id = $1 and handle = 'Retired'`, [done.g]);
  assert.equal(after.length, 0, 'a finished season keeps the old name');
  assert.ok(doneBefore);
});
