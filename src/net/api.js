// The only door to the server: RPC wrappers, named errors, the poke channel.
import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

export const isLocal = new URLSearchParams(location.search).has('local') || !SUPABASE_URL || !SUPABASE_KEY;
let sb = null, local = null, channel = null;

export const COPY = {
  NOT_SIGNED_IN: 'The galaxy does not know who you are. Reload.',
  NOT_A_PLAYER: 'You are not in this galaxy.',
  CATCHING_UP: 'The galaxy is catching up on what it missed.',
  INSUFFICIENT: 'Not enough in the warehouse for that.',
  LOCKED: 'Not available yet. Check the Catalog for a hint.',
  CAPPED: 'That is as far as it goes for now.',
  NO_SLOT: 'No free slot. Something is already in the way.',
  TOO_EARLY: 'Too early. Patience is a resource too.',
  BONDED_CORE: 'Core is bonded: only its producers may hand it over.',
  EMBARGOED: 'There is an embargo between you two. Lawyers are involved.',
  PACT: 'You promised not to. In writing.',
  BAD_TARGET: 'That is not a valid target.',
  BAD_INPUT: 'That does not look right. Check the form.',
  RATE_LIMITED: 'Slow down. Even bureaucracy has limits.',
  GALAXY_ENDED: 'This season is over.',
};

export async function init() {
  if (isLocal) { local = await (await import('./local.js')).start(); return; }
  const { createClient } = await import('@supabase/supabase-js');
  sb = createClient(SUPABASE_URL, SUPABASE_KEY);
  const { data } = await sb.auth.getSession();
  if (!data.session) { const { error } = await sb.auth.signInAnonymously(); if (error) throw new Error(error.message); }
}

function fail(message) {
  const code = Object.keys(COPY).find(k => String(message).includes(k));
  const e = new Error(code ? COPY[code] : 'The galaxy is not answering. (' + message + ')');
  e.code = code ?? 'NETWORK';
  return e;
}

export async function rpc(name, args = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      if (local) return await local.rpc(name, args);
      const { data, error } = await sb.rpc(name, args);
      if (error) throw new Error(error.message);
      return data;
    } catch (err) {
      const e = fail(err.message);
      if (e.code === 'CATCHING_UP' && attempt < 40 && args.g) {   // let the world catch up in batches, then retry
        try { while ((await (local ? local.rpc('tick_only', { g: args.g }) : sb.rpc('tick_only', { g: args.g }).then(r => r.data)))?.more); } catch { /* retry below */ }
        continue;
      }
      throw e;
    }
  }
}

// Realtime carries only "something changed". No game data travels in a broadcast.
export function listen(g, cb) {
  if (channel) { channel.unsubscribe?.(); channel = null; }
  if (local) { channel = local.listen(g, cb); return; }
  channel = sb.channel('galaxy:' + g, { config: { broadcast: { self: false } } });
  channel.on('broadcast', { event: 'poke' }, cb).subscribe();
}
export function poke() { try { local ? channel?.poke() : channel?.send({ type: 'broadcast', event: 'poke', payload: {} }); } catch { /* best effort */ } }
export const localTools = () => local;
