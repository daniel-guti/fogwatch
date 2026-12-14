import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBreathMeter, makePlayhead, makeBreathPath, estimateLag, guide, latestRate, rng, periodicity, makeHoldDetector } from '../src/game/breath.js';
import { makeRound, makeBeam, beamHeight, summary, ROUND_MS, SIGNAL_MS } from '../src/game/play.js';

const wave = (t, amp = 2, periodMs = 10000) => 5 + amp * Math.sin((2 * Math.PI * t) / periodMs);

test('meter maps full breaths to the whole 0..1 range', () => {
  const m = makeBreathMeter();
  let top = 0;
  let bottom = 1;
  for (let t = 0; t < 30000; t += 33) {
    m.push(t, wave(t)); // any unit, any offset
    if (t > 12000) {
      const v = m.read();
      top = Math.max(top, v);
      bottom = Math.min(bottom, v);
    }
  }
  assert.ok(top > 0.99 && bottom < 0.01, `range ${bottom}..${top}`);
});

test('meter keeps the beam calm when breathing stops', () => {
  const m = makeBreathMeter();
  const noise = rng(3);
  let t = 0;
  for (; t < 30000; t += 33) {
    m.push(t, wave(t));
    m.read(); // the game reads every frame
  }
  // Breathing stops: only noise 5% of a breath remains.
  let lo = 1;
  let hi = 0;
  for (; t < 60000; t += 33) {
    m.push(t, 5 + (noise() - 0.5) * 0.2);
    const v = m.read();
    if (t > 52000) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  assert.ok(hi - lo < 0.25, `noise moved the beam ${lo}..${hi}`);
});

test('meter shrugs off a shift in the chair', () => {
  // Recorded play: moving in the chair jumps the trace ~10x a breath and it
  // creeps back over a few seconds. The breaths after it must still swing.
  const m = makeBreathMeter();
  let t = 0;
  for (; t < 30000; t += 33) m.push(t, wave(t));
  for (; t < 31000; t += 33) m.push(t, wave(t) - ((t - 30000) / 1000) * 40); // sudden drop
  for (; t < 36000; t += 33) m.push(t, wave(t) - 40 + ((t - 31000) / 5000) * 40); // slow way back
  let lo = 1;
  let hi = 0;
  for (; t < 50000; t += 33) {
    m.push(t, wave(t));
    if (t > 40000) {
      lo = Math.min(lo, m.read());
      hi = Math.max(hi, m.read());
    }
  }
  assert.ok(hi - lo > 0.7, `breaths after the move only reach ${lo}..${hi}`);
});

test('meter ignores bad, repeated and old samples', () => {
  const m = makeBreathMeter({ windowMs: 1000 });
  m.push(0, 1);
  m.push(0, 99);
  m.push(NaN, 3);
  m.push(10, Infinity);
  assert.equal(m.count, 1);
  m.push(2000, 2);
  assert.equal(m.count, 1, 'old sample dropped');
  const e = makeBreathMeter();
  assert.equal(e.read(), 0.5, 'holds the middle with no data');
});

test('playhead glides between bursts of samples', () => {
  const p = makePlayhead();
  const seen = [];
  let now = 0;
  for (let batch = 1; batch <= 20; batch++) {
    const until = now + 500;
    p.onBatch(batch * 500, now); // a batch every 0.5 s
    for (; now < until; now += 16) seen.push(p.at(now));
  }
  const tail = seen.slice(200);
  const steps = tail.slice(1).map((v, i) => v - tail[i]);
  assert.ok(Math.max(...steps) < 40, `jumped ${Math.max(...steps)} ms`);
  assert.ok(Math.min(...steps) >= 0, 'never goes backwards');
});

test('breath path varies but stays in 0..1 and is continuous', () => {
  const a = makeBreathPath({ seed: 1 });
  const b = makeBreathPath({ seed: 2 });
  let differ = false;
  let prev = a.at(0);
  for (let t = 0; t < ROUND_MS; t += 50) {
    const v = a.at(t);
    assert.ok(v >= 0 && v <= 1);
    assert.ok(Math.abs(v - prev) < 0.05, `jump at ${t}`);
    prev = v;
    if (Math.abs(v - b.at(t)) > 0.2) differ = true;
  }
  assert.ok(differ, 'different seeds give different rounds');
  assert.deepEqual([a.at(31234), a.at(31234)], [makeBreathPath({ seed: 1 }).at(31234), a.at(31234)]);
});

test('estimateLag finds the camera delay', () => {
  const path = makeBreathPath({ seed: 4 });
  const history = [];
  for (let t = 0; t < 25000; t += 100) history.push({ t, v: path.at(t - 2300) });
  const found = estimateLag(history, path.at);
  assert.ok(found && Math.abs(found.lag - 2300) <= 100, JSON.stringify(found));
  const flat = history.map((h) => ({ t: h.t, v: 0.5 }));
  assert.equal(estimateLag(flat, path.at), null);
});

test('guide is a slow 0..1 wave at the requested pace', () => {
  assert.ok(Math.abs(guide(0, 6)) < 1e-9);
  assert.ok(Math.abs(guide(4000, 6) - 1) < 1e-9, 'top after a 4 s inhale');
  assert.ok(Math.abs(guide(10000, 6)) < 1e-9, 'back down after 10 s');
});

test('latestRate reads the newest usable value', () => {
  assert.equal(latestRate([]), null);
  assert.equal(latestRate([{ value: 0 }]), null);
  assert.deepEqual(latestRate([{ value: 14 }, { value: 9.5, stable: true }]), { value: 9.5, stable: true });
});

function play(seed, lungsAt, lag = 0) {
  const r = makeRound({ bpm: 6, seed });
  r.setLag(lag);
  const beam = makeBeam();
  let t = 0;
  while (!r.state.over) {
    t += 16;
    beam.step(16, beamHeight(lungsAt(t, r.state)));
    r.step(16, beam.y);
  }
  return summary(r.state);
}

test('following the rhythm catches almost everything', () => {
  for (const seed of [1, 2, 3]) {
    const s = play(seed, (t, st) => st.path.at(t));
    assert.ok(s.total >= 35, `items ${s.total}`);
    assert.ok(s.caught / s.total > 0.9, `seed ${seed}: caught ${s.caught}/${s.total}`);
    assert.ok(s.calmPct > 85);
    assert.equal(s.title, 'Keeper of the light');
  }
});

test('a camera delay is fair once the round knows it', () => {
  // The player breathes on time; the camera reports it 2 s late.
  const s = play(5, (t, st) => st.path.at(t - 2000), 2000);
  assert.ok(s.caught / s.total > 0.85, `caught ${s.caught}/${s.total}`);
});

test('holding still catches few and the round still ends', () => {
  const s = play(1, () => 1);
  assert.ok(s.caught / s.total < 0.4, `caught ${s.caught}/${s.total}`);
});

test('beam spring settles without overshoot', () => {
  const k = makeBeam({ y: 0.2 });
  let max = 0;
  for (let i = 0; i < 120; i++) max = Math.max(max, k.step(16, 0.8));
  assert.ok(Math.abs(k.y - 0.8) < 0.01 && max <= 0.8001, `y ${k.y} max ${max}`);
});

test('clarity: a breathing trace scores high, drift and noise score low', () => {
  const mk = (f) => {
    const a = [];
    for (let t = 0; t < 20000; t += 33) a.push({ t, v: f(t) });
    return a;
  };
  const R = rng(9);
  assert.ok(periodicity(mk((t) => Math.sin((t / 8000) * 2 * Math.PI) + (R() - 0.5) * 0.8)) > 0.6);
  assert.ok(periodicity(mk((t) => t / 1000)) < 0.1);
  assert.ok(periodicity(mk(() => R())) < 0.35);
  assert.equal(periodicity([]), 0);
});

test('signal: a slow blink guides the boats waiting in the light', () => {
  const r = makeRound({ seed: 4 });
  const beam = makeBeam();
  let found = null;
  for (let t = 0; t < 30000 && !found; t += 16) {
    r.step(16, beam.step(16, beamHeight(r.state.path.at(r.world()))));
    found = r.state.items.find((it) => it.waiting);
  }
  assert.ok(found, 'a boat was found');
  const before = r.state.score;
  assert.equal(r.signal('blink'), true);
  assert.equal(found.guided, true);
  assert.ok(r.state.score > before);
  assert.equal(r.signal('blink'), false, 'the lamp needs to recharge');
});

test('signal: an unanswered boat sails home after a while, no penalty', () => {
  const r = makeRound({ seed: 5 });
  const beam = makeBeam();
  let found = null;
  for (let t = 0; t < 30000 && !found; t += 16) {
    r.step(16, beam.step(16, beamHeight(r.state.path.at(r.world()))));
    found = r.state.items.find((it) => it.waiting);
  }
  const score = r.state.score;
  for (let t = 0; t < SIGNAL_MS + 100; t += 16) r.step(16, 0.5);
  assert.equal(found.waiting, false);
  assert.equal(found.guided, false);
  assert.ok(r.state.score >= score);
});

test('a held breath fires the signal; breathing with the rhythm does not', () => {
  // Breathing along with the guide for two minutes at each pace: no signal.
  for (const [bpm, holdMs] of [[6, 2500], [5, 2900]]) {
    const p = makeBreathPath({ bpm, seed: 3 });
    const m = makeBreathMeter();
    const d = makeHoldDetector({ holdMs });
    let fired = 0;
    for (let t = 0; t < 120000; t += 33) {
      m.push(t, 3 + 8 * p.at(t));
      if (d.step(t, m.levelAt(t))) fired++;
    }
    assert.equal(fired, 0, `${bpm} bpm fired ${fired} times`);
  }
  // Breathe in and hold for 3 s: one signal, then none until the next breath out.
  const m = makeBreathMeter();
  const d = makeHoldDetector();
  let t = 0;
  const fires = [];
  for (; t < 32500; t += 33) m.push(t, wave(t));
  const top = wave(32500);
  for (; t < 37000; t += 33) {
    m.push(t, top);
    if (d.step(t, m.levelAt(t))) fires.push(t);
  }
  assert.equal(fires.length, 1, `fired at ${fires}`);
  assert.ok(m.levelAt(t) > 0.8, 'the beam stays up while the breath is held');
});

test('estimateLag notices a beam that moves the wrong way', () => {
  const path = makeBreathPath({ seed: 4 });
  const history = [];
  for (let t = 0; t < 25000; t += 100) history.push({ t, v: 1 - path.at(t - 800) });
  const found = estimateLag(history, path.at);
  assert.ok(found && found.sign === -1 && Math.abs(found.lag - 800) <= 100, JSON.stringify(found));
});
