// Every sound is synthesized: bright, bell-like chimes, rising arpeggios for rewards, soft noise for whooshes and thuds.
let ctx = null, muted = localStorage.getItem('sbs.mute') === '1';
export const isMuted = () => muted;
export function setMuted(m) { muted = m; localStorage.setItem('sbs.mute', m ? '1' : '0'); }
function ac() { if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } } if (ctx.state === 'suspended') ctx.resume(); return ctx; }

function tone(freq, t0, dur, type = 'sine', gain = 0.12) {
  const c = ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, c.currentTime + t0);
  g.gain.setValueAtTime(0, c.currentTime + t0);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0005, c.currentTime + t0 + dur);
  o.connect(g).connect(c.destination); o.start(c.currentTime + t0); o.stop(c.currentTime + t0 + dur + 0.02);
}
function noise(t0, dur, f0, f1, gain = 0.08) {
  const c = ctx, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(), flt = c.createBiquadFilter(), g = c.createGain();
  src.buffer = buf; flt.type = 'bandpass'; flt.Q.value = 1.2;
  flt.frequency.setValueAtTime(f0, c.currentTime + t0); flt.frequency.exponentialRampToValueAtTime(f1, c.currentTime + t0 + dur);
  g.gain.setValueAtTime(gain, c.currentTime + t0); g.gain.exponentialRampToValueAtTime(0.0005, c.currentTime + t0 + dur);
  src.connect(flt).connect(g).connect(c.destination); src.start(c.currentTime + t0);
}
const arp = (notes, step, dur, type) => notes.forEach((f, i) => tone(f, i * step, dur, type));

const FX = {
  tap: () => tone(880, 0, 0.06, 'triangle', 0.06),
  confirm: () => arp([660, 990], 0.07, 0.16, 'sine'),
  deny: () => arp([220, 165], 0.09, 0.18, 'triangle'),
  crate: () => { noise(0, 0.12, 300, 1200); arp([784, 1175, 1568], 0.06, 0.25, 'sine'); },
  coins: () => arp([1319, 1568, 2093, 2637], 0.045, 0.14, 'triangle'),
  stamp: () => { noise(0, 0.18, 900, 90, 0.2); tone(110, 0, 0.2, 'triangle', 0.2); },
  launch: () => { noise(0, 0.5, 200, 2400, 0.07); tone(330, 0, 0.4, 'sine', 0.05); },
  arrival: () => arp([523, 659, 784], 0.08, 0.3, 'sine'),
  zap: () => { tone(1760, 0, 0.09, 'triangle', 0.07); tone(1320, 0.04, 0.09, 'triangle', 0.06); },
  pop: () => { noise(0, 0.14, 1600, 300, 0.12); tone(520, 0, 0.12, 'sine', 0.08); },
  unlock: () => arp([784, 988, 1319, 1568], 0.07, 0.4, 'sine'),
  combo: () => arp([523, 659, 784, 1047, 1319, 1568], 0.06, 0.5, 'sine'),
  thud: () => { noise(0, 0.1, 500, 120, 0.12); tone(150, 0, 0.14, 'sine', 0.14); },
  whoosh: () => noise(0, 0.42, 300, 2600, 0.06),
  blip: () => tone(1175, 0, 0.07, 'sine', 0.05),
  boom: () => { noise(0, 0.5, 700, 60, 0.2); tone(82, 0, 0.45, 'sine', 0.2); },
  firework: () => { noise(0, 0.3, 2400, 500, 0.05); arp([1568, 2093, 2637], 0.04, 0.2, 'sine'); },
  flip: () => { noise(0, 0.05, 1800, 900, 0.05); tone(660, 0.03, 0.05, 'triangle', 0.04); },
  crack: () => { noise(0, 0.35, 3000, 200, 0.2); arp([330, 247, 185], 0.09, 0.3, 'triangle'); },
};
export function sfx(name) { if (muted || !ac()) return; try { FX[name]?.(); } catch { /* sound is optional */ } }
