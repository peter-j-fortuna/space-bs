// Runs the real schema in an in-process Postgres (PGlite). Time moves only through dev_warp.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function boot() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant usage on schema public to anon, authenticated;
  `);
  await db.exec(readFileSync(join(root, 'supabase', 'schema.sql'), 'utf8'));
  await db.exec(`set sbs.strict = 'on'`);   // in tests a failing event must fail the test, not be skipped
  const call = async (role, uid, name, args = {}) => {
    const keys = Object.keys(args);
    const sql = `select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
    const vals = keys.map(k => (args[k] !== null && typeof args[k] === 'object') ? JSON.stringify(args[k]) : args[k]);
    await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
    try { return (await db.query(sql, vals)).rows[0].r; }
    finally { await db.exec('reset role'); }
  };
  const as = (uid) => ({ uid, rpc: (name, args) => call('authenticated', uid, name, args) });
  const anon = { rpc: (name, args) => call('anon', null, name, args) };
  const sql = async (q, p) => (await db.query(q, p)).rows;
  const sqlAs = async (role, q) => { await db.exec(`set role ${role}`); try { return (await db.query(q)).rows; } finally { await db.exec('reset role'); } };
  // Creates n signed-in users and a started sandbox galaxy with one planet each.
  const galaxy = async (types = ['forge', 'tide', 'bloom'], opts = {}) => {
    const users = types.map(() => as(randomUUID()));
    for (const u of users) await u.rpc('whoami');
    const { galaxy: g, code } = await users[0].rpc('create_galaxy', { name: 'Test ' + Math.random().toString(36).slice(2, 7), sandbox: true });
    for (const u of users.slice(1)) await u.rpc('join_galaxy', { code });
    for (let i = 0; i < users.length; i++) await users[i].rpc('pick_planet', { g, seat: null, ptype: types[i], pname_: 'World' + i + Math.random().toString(36).slice(2, 6), color: i });
    if (opts.start !== false) await users[0].rpc('start_galaxy', { g });
    const st = [];
    for (const u of users) { u.g = g; u.state = () => u.rpc('get_state', { g }); const s = opts.start === false ? null : await u.state(); u.id = s?.me.id; u.planet = s?.me.home_planet; st.push(s); }
    return { g, code, users, warp: (hours) => users[0].rpc('dev_warp', { g, hours }) };
  };
  return { db, as, anon, sql, sqlAs, galaxy };
}

export async function fails(promise, code) {
  try { await promise; } catch (e) { if (code && !String(e.message).includes(code)) throw new Error(`expected ${code}, got ${e.message}`); return e; }
  throw new Error(`expected failure ${code ?? ''}`);
}
