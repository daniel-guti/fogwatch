// Soft synthesized chimes: no sound files, nothing downloaded. M mutes.
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]; // major pentatonic

export function makeAudio() {
  let ctx = null;
  let out = null;
  let muted = false;

  function unlock() {
    if (ctx) return ctx.state === 'suspended' ? ctx.resume() : undefined;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = 0.22;
    // A short echo makes the chimes feel like they ring across the water.
    const echo = ctx.createDelay();
    echo.delayTime.value = 0.28;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    out.connect(ctx.destination);
    out.connect(echo);
    echo.connect(fb);
    fb.connect(echo);
    fb.connect(ctx.destination);
  }

  function tone(semis, { at = 0, dur = 1.2, vol = 0.5, type = 'sine' } = {}) {
    if (!ctx || muted) return;
    const t = ctx.currentTime + at;
    const f = 523.25 * Math.pow(2, semis / 12); // from C5
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    g.connect(out);
    for (const [mult, v] of [[1, 1], [2.01, 0.25]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      const og = ctx.createGain();
      og.gain.value = v;
      o.connect(og);
      og.connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  return {
    unlock,
    toggle() {
      muted = !muted;
      return muted;
    },
    get muted() {
      return muted;
    },
    // The note climbs with the streak, so a good run sounds like a melody.
    catch(kind, streak) {
      const n = SCALE[Math.min(SCALE.length - 1, (streak - 1) % 8)];
      if (kind === 'ship') {
        tone(n, { vol: 0.45 });
        tone(n + 7, { at: 0.08, vol: 0.35 });
        tone(n + 12, { at: 0.16, vol: 0.3, dur: 1.6 });
      } else if (kind === 'buoy') {
        tone(n + 12, { vol: 0.22, dur: 0.5, type: 'triangle' });
      } else {
        tone(n, { vol: 0.4 });
      }
    },
    milestone() {
      [0, 4, 7, 12].forEach((n, i) => tone(n + 12, { at: i * 0.09, vol: 0.28, dur: 1.4 }));
    },
    // The lamp flashes: a low warm swell, and bells when boats are guided home.
    signal(guided) {
      tone(-12, { vol: 0.3, dur: 1.4, type: 'triangle' });
      if (guided) [7, 12, 16].forEach((n, i) => tone(n, { at: 0.1 + i * 0.1, vol: 0.3, dur: 1.5 }));
    },
    miss() {
      tone(-5, { vol: 0.12, dur: 0.6, type: 'triangle' });
    },
  };
}
