// Offline practice mode: the real schema.sql running in the browser on PGlite. No Supabase project needed.
// Used when config.js is empty or the URL carries ?local. Several "seats" on one device stand in for several players.
export async function start() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite('idb://space-bs-practice');
  const ready = await db.query(`select to_regclass('public.rules') as t`);
  if (!ready.rows[0].t) {
    await db.exec(`
      do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
      create schema if not exists auth;
      create or replace function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated; grant usage on schema public to anon, authenticated;`);
  }
  await db.exec(await (await fetch('supabase/schema.sql', { cache: 'no-store' })).text());
  const seats = JSON.parse(localStorage.getItem('sbs.seats') || 'null') || [crypto.randomUUID()];
  let seat = Math.min(Number(localStorage.getItem('sbs.seat') || 0), seats.length - 1);
  const save = () => { localStorage.setItem('sbs.seats', JSON.stringify(seats)); localStorage.setItem('sbs.seat', String(seat)); };
  save();
  let queue = Promise.resolve();
  const bc = 'BroadcastChannel' in self ? new BroadcastChannel('sbs-poke') : null;
  const rpc = (name, args) => (queue = queue.catch(() => {}).then(async () => {
    const keys = Object.keys(args);
    const vals = keys.map(k => (args[k] !== null && typeof args[k] === 'object') ? JSON.stringify(args[k]) : args[k]);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${seats[seat]}', false);`);
    try { return (await db.query(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, vals)).rows[0].r; }
    finally { await db.exec('reset role'); }
  }));
  return {
    rpc,
    listen: (g, cb) => { if (bc) bc.onmessage = cb; return { poke: () => bc?.postMessage(g), unsubscribe: () => { if (bc) bc.onmessage = null; } }; },
    seats: () => seats.length, seat: () => seat,
    setSeat: (i) => { while (seats.length <= i) seats.push(crypto.randomUUID()); seat = i; save(); },
    reset: async () => { indexedDB.deleteDatabase('/pglite/space-bs-practice'); localStorage.removeItem('sbs.seats'); localStorage.removeItem('sbs.seat'); location.reload(); },
  };
}
