// Game rules for Fogwatch, the lighthouse game. Pure logic, no DOM: tested in
// tests/breath.test.js.
//
// Your breath aims the lighthouse beam: breathe in and it reaches far out to
// sea, breathe out and it sweeps back to the near water. Boats lost in the fog
// cross the beam's path; when the beam is on a boat as it passes, you find it.
// A found boat waits a few seconds for your signal: a slow blink (or a key)
// flashes the lamp and guides it home for bonus points.
import { makeBreathPath, rng } from './breath.js';

export const ROUND_MS = 120000; // a round is two calm minutes
export const CATCH_RADIUS = 0.085; // in 0..1 screen-height units
export const LEAD_MS = 4000; // boats come into view this far ahead of the beam
export const SIGNAL_MS = 6000; // a found boat waits this long for your signal (time to breathe in and hold)
export const FLASH_COOLDOWN_MS = 1200; // the lamp needs a moment to recharge
const START_MS = 3000; // a moment to settle before the first boat
const EARLY_MS = 180; // window around a boat's moment
const LATE_MS = 320;

// Beam height in 0..1 (0 = near water, 1 = far horizon) for a 0..1 lungs value.
export const beamHeight = (lungs) => 0.18 + 0.64 * Math.min(1, Math.max(0, lungs));

// A critically damped spring: the beam glides to where your breath points,
// without jitter and without overshooting. `v` is in units per second.
export function makeBeam({ omega = 11, y = beamHeight(0.5) } = {}) {
  const k = { y, v: 0 };
  k.step = (dtMs, target) => {
    const dt = Math.max(0, Math.min(dtMs, 100)) / 1000;
    const a = omega * omega * (target - k.y) - 2 * omega * k.v;
    k.v += a * dt;
    k.y += k.v * dt;
    return k.y;
  };
  return k;
}

// What drifts through the fog.
export const KINDS = {
  boat: { points: 1, bonus: 2, r: CATCH_RADIUS },
  ship: { points: 3, bonus: 4, r: CATCH_RADIUS * 0.9 },
  buoy: { points: 1, bonus: 0, r: CATCH_RADIUS }, // a line of buoys: one long, smooth breath
};

export function makeRound({ bpm = 6, seed = (Math.random() * 2 ** 31) | 0 } = {}) {
  const r = rng(seed ^ 0x5bd1e995);
  const path = makeBreathPath({ bpm, seed });
  const state = {
    bpm,
    path,
    elapsed: 0,
    lag: 0, // camera delay: the world runs this far behind the clock
    items: [], // { id, kind, due, y, r, points, bonus, caught, missed, foundAt, guided, waiting }
    events: [], // { id, type: 'catch' | 'miss' | 'milestone' | 'signal' | 'flash', ... }
    nextAt: START_MS,
    caught: 0,
    missed: 0,
    guided: 0,
    boatsFound: 0,
    score: 0,
    streak: 0,
    bestStreak: 0,
    calmMs: 0,
    flashAt: -1e9, // world time of the last flash
    over: false,
  };
  let ids = 0;
  let eventIds = 0;
  let lagTarget = 0;

  const world = () => state.elapsed - state.lag;
  const multiplier = () => 1 + Math.min(2, Math.floor(state.streak / 5));
  const emit = (e) => {
    state.events.push({ id: ++eventIds, at: state.elapsed, ...e });
    if (state.events.length > 60) state.events.shift();
  };
  const add = (kind, due, jitter = 0) => {
    const y = beamHeight(path.at(due)) + jitter;
    state.items.push({
      id: ++ids,
      kind,
      due,
      y: Math.min(0.8, Math.max(0.2, y)),
      ...KINDS[kind],
      caught: false,
      missed: false,
      foundAt: null,
      guided: false,
      waiting: false,
    });
  };

  // Boats come at uneven gaps; now and then a big ship, or a line of buoys
  // that rewards one long, smooth breath.
  function spawn(due) {
    const roll = r();
    if (roll < 0.17) {
      const n = 4 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) add('buoy', due + i * 300);
      return due + n * 300 + 900 + r() * 900;
    }
    add(roll < 0.3 ? 'ship' : 'boat', due, (r() - 0.5) * 0.05);
    return due + 1500 + r() * 1700;
  }

  // The player's signal (a held breath, a double blink, or a key). Guides every boat that is
  // waiting in the light. Returns true if the lamp flashed.
  function signal(source = 'key') {
    if (state.over) return false;
    const w = world();
    if (w - state.flashAt < FLASH_COOLDOWN_MS) return false;
    state.flashAt = w;
    const home = state.items.filter((it) => it.waiting);
    let points = 0;
    for (const it of home) {
      it.waiting = false;
      it.guided = true;
      state.guided++;
      points += it.bonus * multiplier();
    }
    state.score += points;
    emit(home.length ? { type: 'signal', items: home, points, source } : { type: 'flash', source });
    return true;
  }

  function step(dtMs, beamY) {
    if (state.over) return state;
    const dt = Math.max(0, Math.min(dtMs, 250));
    state.elapsed += dt;
    // Move toward a new camera delay slowly, so the boats never jump.
    const room = dt * 0.15;
    state.lag += Math.max(-room, Math.min(room, lagTarget - state.lag));

    const w = world();
    while (state.nextAt <= w + LEAD_MS && state.nextAt < ROUND_MS - 1000) state.nextAt = spawn(state.nextAt);

    if (Math.abs(beamY - beamHeight(path.at(w))) < 0.12) state.calmMs += dt;

    for (const it of state.items) {
      if (it.waiting && w - it.foundAt > SIGNAL_MS) it.waiting = false; // sails home on its own
      if (it.caught || it.missed || it.due - EARLY_MS > w) continue;
      if (Math.abs(it.y - beamY) <= it.r) {
        it.caught = true;
        it.foundAt = w;
        it.waiting = it.bonus > 0;
        state.caught++;
        if (it.kind !== 'buoy') state.boatsFound++;
        state.streak++;
        state.bestStreak = Math.max(state.bestStreak, state.streak);
        const points = it.points * multiplier();
        state.score += points;
        emit({ type: 'catch', item: it, points, streak: state.streak });
        if (state.streak % 5 === 0) emit({ type: 'milestone', streak: state.streak, multiplier: multiplier() });
      } else if (w - it.due > LATE_MS) {
        it.missed = true;
        state.missed++;
        if (state.streak >= 3) emit({ type: 'miss', item: it, lost: state.streak });
        state.streak = 0;
      }
    }
    // Found boats stay on screen while they sail home.
    state.items = state.items.filter((it) => (it.caught ? w - it.foundAt < 8000 : w - it.due < 3000));
    if (state.elapsed >= ROUND_MS) state.over = true;
    return state;
  }

  return {
    state,
    step,
    world,
    signal,
    setLag(ms) {
      lagTarget = Math.max(0, Math.min(3000, ms));
    },
  };
}

export function summary(state) {
  const total = state.caught + state.missed;
  const calmPct = state.elapsed ? Math.round((100 * state.calmMs) / state.elapsed) : 0;
  let title = 'Night watch';
  if (calmPct >= 70 && total && state.caught / total >= 0.7) title = 'Keeper of the light';
  else if (calmPct >= 45) title = 'Steady keeper';
  return {
    caught: state.caught,
    total,
    score: state.score,
    bestStreak: state.bestStreak,
    calmPct,
    guided: state.guided,
    boatsFound: state.boatsFound,
    title,
  };
}
