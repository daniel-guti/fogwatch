// Turns a raw breathing trace into a 0..1 "lungs" value the beam can follow,
// and makes the breathing rhythm the boats follow.
// Pure logic, no DOM: tested in tests/breath.test.js.

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Small seeded random generator (mulberry32), so a round can be replayed.
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted, p) {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

// Keeps the last `windowMs` of samples and maps a value into 0..1.
// The SmartSpectra chest trace has no fixed unit, so the scale comes from the
// player's own recent breaths:
//  - the usual size of the recent breaths sets the scale, with a little gain so
//    a full exhale reaches the bottom and a full inhale the top;
//  - the size of the player's real breaths is remembered for about half a minute,
//    so when they stop breathing, small noise stays small and the beam rests
//    in the middle instead of swinging on its own.
//
// Recorded play showed two things that break a plain min..max scale: a shift
// in the chair moves the trace 10x more than a breath, and slow posture drift
// shifts its middle. So the meter
//  - subtracts a slow baseline (about 4 s), which keeps breaths and drops drift;
//  - spots sudden moves (far faster than the player's usual breathing) and,
//    for about a second, lets the baseline catch up at once instead of
//    treating the jump as a huge breath;
//  - sizes breaths from what is left, without the moves.
export function makeBreathMeter({ windowMs = 20000, gain = 0.6, floor = 0.6, memoryMs = 30000, baseMs = 4000 } = {}) {
  let samples = []; // { t, v } with v = trace minus its slow baseline
  let base = null;
  let motionUntil = -Infinity;
  let recent = []; // last ~300 ms of raw samples, for the speed of change
  let speeds = []; // { t, s } usual speed of change, moves left out
  let sizes = []; // { t, a } |v| outside moves
  let stats = null;
  let dirty = true;
  let amp = 0; // remembered breath size
  let ampAt = 0;

  function update() {
    if (!dirty) return stats;
    dirty = false;
    if (sizes.length < 8) return (stats = null);
    const sorted = sizes.map((s) => s.a).sort((a, b) => a - b);
    const size = percentile(sorted, 0.8);
    const t = samples[samples.length - 1].t;
    const covered = t - sizes[0].t;
    amp *= Math.pow(0.5, Math.max(0, t - ampAt) / memoryMs);
    ampAt = t;
    // Only trust the size as "a breath" once the window holds a few seconds.
    if (covered > 5000) amp = Math.max(amp, size);
    return (stats = { mid: 0, span: Math.max(size, floor * amp, 1e-9) });
  }

  function filter(t, raw, dt) {
    if (base === null) base = raw;
    recent.push({ t, v: raw });
    while (recent[0].t < t - 300) recent.shift();
    const secs = (t - recent[0].t) / 1000;
    const speed = secs > 0.1 ? Math.abs(raw - recent[0].v) / secs : 0;
    if (speeds.length > 90) {
      const usual = percentile(speeds.map((s) => s.s).sort((a, b) => a - b), 0.8);
      if (speed > 5 * usual) motionUntil = t + 1000;
    }
    const moving = t < motionUntil;
    // Holding the breath in: the trace goes flat above its middle. Keep the
    // baseline there, so the beam stays up for as long as the breath is held.
    const usualNow = speeds.length > 90 ? percentile(speeds.map((s) => s.s).sort((a, b) => a - b), 0.5) : 0;
    const held = !moving && usualNow > 0 && speed < 0.3 * usualNow && raw > base;
    base += (raw - base) * (1 - Math.exp(-dt / (moving ? 200 : held ? 30000 : baseMs)));
    const v = raw - base;
    if (!moving) {
      speeds.push({ t, s: speed });
      sizes.push({ t, a: Math.abs(v) });
      const cut = t - windowMs;
      while (speeds.length && speeds[0].t < cut) speeds.shift();
      while (sizes.length && sizes[0].t < cut + 5000) sizes.shift();
    }
    return v;
  }

  function valueAt(t) {
    const n = samples.length;
    if (!n) return NaN;
    if (t >= samples[n - 1].t) return samples[n - 1].v;
    if (t <= samples[0].t) return samples[0].v;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (samples[m].t <= t) lo = m;
      else hi = m;
    }
    const a = samples[lo];
    const b = samples[hi];
    return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
  }

  return {
    // t in ms, v = raw trace value. Samples may arrive out of order or twice.
    push(t, v) {
      if (!Number.isFinite(t) || !Number.isFinite(v)) return;
      const last = samples[samples.length - 1];
      if (last && t <= last.t) return;
      samples.push({ t, v: filter(t, v, last ? Math.min(500, t - last.t) : 33) });
      const cut = t - windowMs;
      let k = 0;
      while (k < samples.length && samples[k].t < cut) k++;
      if (k) samples = samples.slice(k);
      dirty = true;
    },
    // 0..1 at sample time t (interpolated); 0.5 until there is enough data.
    readAt(t) {
      const s = update();
      if (!s) return 0.5;
      return clamp01(0.5 + ((valueAt(t) - s.mid) / s.span) * gain);
    },
    // Same scale without the 0..1 clamp, so a held breath is not confused
    // with a big breath pinned at the top.
    levelAt(t) {
      const s = update();
      if (!s) return 0.5;
      return 0.5 + ((valueAt(t) - s.mid) / s.span) * gain;
    },
    // 0..1 for the newest sample.
    read() {
      return this.readAt(this.latest);
    },
    get latest() {
      return samples.length ? samples[samples.length - 1].t : 0;
    },
    get count() {
      return samples.length;
    },
    // How clearly the window looks like breathing, 0..1 (see periodicity).
    quality() {
      return periodicity(samples);
    },
    reset() {
      samples = [];
      base = null;
      motionUntil = -Infinity;
      recent = [];
      speeds = [];
      sizes = [];
      stats = null;
      dirty = true;
      amp = 0;
      ampAt = 0;
    },
  };
}

// How much a trace looks like breathing, 0..1: a repeating rise and fall with
// a 1.5..12 s period. Slow drift, a still body and random noise score low.
// Loose clothes hide the chest; the score lets the game pick the trace
// (chest or belly) that shows the breath best, and tell the player when
// neither does.
export function periodicity(samples, { step = 100, minLag = 1500, maxLag = 12000 } = {}) {
  if (samples.length < 20) return 0;
  const t0 = samples[0].t;
  const t1 = samples[samples.length - 1].t;
  if (t1 - t0 < minLag * 2) return 0;
  const n = Math.floor((t1 - t0) / step) + 1;
  const x = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i * step;
    while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j];
    const b = samples[j + 1];
    x[i] = a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
  }
  // Remove the straight-line trend, so a slow lean does not count.
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i; sy += x[i]; sxx += i * i; sxy += i * x[i];
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  const icpt = (sy - slope * sx) / n;
  for (let i = 0; i < n; i++) x[i] -= icpt + slope * i;
  const maxL = Math.min(Math.round(maxLag / step), Math.floor(n * 0.6));
  const r = new Float64Array(maxL + 2);
  for (let L = 1; L <= maxL + 1 && L < n; L++) {
    let s = 0, a = 0, b = 0;
    for (let i = 0; i + L < n; i++) {
      s += x[i] * x[i + L];
      a += x[i] * x[i];
      b += x[i + L] * x[i + L];
    }
    r[L] = s / (Math.sqrt(a * b) || 1);
  }
  // A real rhythm makes the correlation dip and come back up: score the
  // height of the first good peak above the dip before it.
  let low = 1;
  let best = 0;
  for (let L = 1; L <= maxL; L++) {
    low = Math.min(low, r[L]);
    const peak = r[L] >= r[L - 1] && r[L] >= r[L + 1];
    if (peak && L * step >= minLag) best = Math.max(best, (r[L] - low) / 2);
  }
  return clamp01(best);
}

// The trace arrives in bursts (a batch of samples every so often). Reading the
// newest sample makes the beam jump once per batch. The playhead instead
// replays the trace a little behind real time, at a steady speed, so the beam
// glides between batches. Times: `sampleT` in trace ms, `now` in page ms.
export function makePlayhead() {
  let newest = null;
  let pos = null;
  let lastNow = null;
  let lastBatchAt = null;
  let gap = 300; // typical time between batches

  return {
    onBatch(newestT, now) {
      if (lastBatchAt !== null) gap += (Math.min(2000, now - lastBatchAt) - gap) * 0.2;
      lastBatchAt = now;
      newest = newestT;
      if (pos === null || newestT - pos > 4000 || pos > newestT) pos = newestT - this.delay;
    },
    get delay() {
      return Math.min(1500, Math.max(120, gap * 1.2 + 60));
    },
    at(now) {
      if (newest === null) return 0;
      if (lastNow === null) lastNow = now;
      const dt = Math.max(0, Math.min(250, now - lastNow));
      lastNow = now;
      // Speed up or slow down a little to stay `delay` behind the newest sample.
      const err = newest - this.delay - pos;
      const rate = 1 + Math.max(-0.35, Math.min(0.35, err / 1500));
      pos = Math.min(newest, pos + dt * rate);
      return pos;
    },
  };
}

// The gentle rhythm the boats follow. Each breath gets its own pace and
// depth (around `bpm`), so no two rounds look the same. 0..1.
export function makeBreathPath({ bpm = 6, seed = 1 } = {}) {
  const r = rng(seed);
  const breaths = []; // { start, inhale, hold, exhale, from, top, to }
  let end = 0;
  let level = 0.04;

  function grow(until) {
    while (end <= until) {
      const period = 60000 / (bpm * (0.86 + r() * 0.28));
      const deep = r() < 0.18;
      const top = deep ? 1 : 0.72 + r() * 0.26;
      const to = deep ? 0 : r() * 0.14;
      const hold = deep ? 500 : 0;
      const inhale = (period - hold) * (0.38 + r() * 0.07);
      const exhale = period - hold - inhale;
      breaths.push({ start: end, inhale, hold, exhale, from: level, top, to });
      end += period;
      level = to;
    }
  }
  const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);

  function at(t) {
    if (t < 0) return breaths.length ? breaths[0].from : level;
    grow(t);
    let lo = 0;
    let hi = breaths.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (breaths[m].start <= t) lo = m;
      else hi = m - 1;
    }
    const b = breaths[lo];
    const u = t - b.start;
    if (u < b.inhale) return b.from + (b.top - b.from) * ease(u / b.inhale);
    if (u < b.inhale + b.hold) return b.top;
    return b.top + (b.to - b.top) * ease((u - b.inhale - b.hold) / b.exhale);
  }

  return {
    at,
    // +1 while breathing in, -1 while breathing out, 0 while holding.
    direction(t) {
      const d = at(t + 150) - at(t - 150);
      return Math.abs(d) < 0.004 ? 0 : Math.sign(d);
    },
  };
}

// The camera reports your breathing a moment after you breathe. Finds that
// delay by sliding the player's recent "lungs" history against the rhythm.
// It also notices a beam that moves the wrong way (a strong match with the
// rhythm turned upside down): `sign` is then -1.
// history: [{ t, v }] in round ms, evenly spaced; pathAt(t) -> 0..1.
// Returns { lag, score, sign } (score = |correlation| 0..1), or null if unsure.
export function estimateLag(history, pathAt, { maxLag = 3000, step = 100, min = 0.5 } = {}) {
  if (history.length < 60) return null;
  const vs = history.map((h) => h.v);
  const mv = vs.reduce((a, b) => a + b, 0) / vs.length;
  const dv = vs.map((v) => v - mv);
  const sv = Math.sqrt(dv.reduce((a, b) => a + b * b, 0));
  if (sv < 1e-6) return null;
  let best = null;
  for (let lag = 0; lag <= maxLag; lag += step) {
    const gs = history.map((h) => pathAt(h.t - lag));
    const mg = gs.reduce((a, b) => a + b, 0) / gs.length;
    let num = 0;
    let sg = 0;
    for (let i = 0; i < gs.length; i++) {
      const d = gs[i] - mg;
      num += dv[i] * d;
      sg += d * d;
    }
    const corr = num / (sv * Math.sqrt(sg) || 1);
    if (!best || Math.abs(corr) > best.score) best = { lag, score: Math.abs(corr), sign: corr < 0 ? -1 : 1 };
  }
  // A best match at the edge of the search usually means "no real match".
  if (!best || best.lag >= maxLag - step) return null;
  return best.score > min ? best : null;
}

// Holding the breath for a moment is the signal that guides boats home.
// Feed it what the beam shows (0..1). It fills `charge` 0..1 while the beam
// stays still above the middle, fires once when full, then waits for the
// next breath out before it can fire again.
export function makeHoldDetector({ holdMs = 2500, high = 0.55, still = 0.1, rearm = 0.45 } = {}) {
  let start = null;
  let lo = 0;
  let hi = 0;
  let armed = true;
  let charge = 0;
  return {
    get charge() {
      return charge;
    },
    step(t, v) {
      if (!armed && v < rearm) armed = true;
      if (!armed || v < high) {
        start = null;
        charge = 0;
        return false;
      }
      if (start === null || Math.max(hi, v) - Math.min(lo, v) > still) {
        start = t;
        lo = hi = v;
      }
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      charge = Math.min(1, (t - start) / holdMs);
      if (charge < 1) return false;
      armed = false;
      start = null;
      charge = 0;
      return true;
    },
    reset() {
      start = null;
      armed = true;
      charge = 0;
    },
  };
}

// The steady rhythm used on the menus: `bpm` breaths a minute, 0..1.
export function guide(tMs, bpm = 6) {
  const period = 60000 / bpm;
  const p = (((tMs % period) + period) % period) / period;
  const inhale = 0.4;
  const x = p < inhale ? p / inhale : 1 - (p - inhale) / (1 - inhale);
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

// Breaths per minute from the newest value of a rate list, if it is usable.
export function latestRate(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const m = list[list.length - 1];
  const v = Number(m?.value);
  if (!Number.isFinite(v) || v <= 0) return null;
  return { value: v, stable: !!m.stable };
}
