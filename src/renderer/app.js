// Fogwatch page: consent, camera check, two calm minutes keeping the light, results.
import { cameraSource, practiceSource, NO_BREATH_HINT } from './source.js';
import { makeScene } from './scene.js';
import { makeAudio } from './audio.js';
import { makeRound, makeBeam, beamHeight, summary, ROUND_MS } from '../game/play.js';
import { guide, estimateLag, makeHoldDetector } from '../game/breath.js';

const $ = (id) => document.getElementById(id);
const canvas = $('sky');
const scene = makeScene(canvas);
const audio = makeAudio();
const beam = makeBeam();
const CAMERA_START_LAG = 1000; // first guess at the camera delay, refined while you play

// Comfort options, kept on this computer only.
const options = { bpm: 6, bigText: false, soft: matchMedia('(prefers-reduced-motion: reduce)').matches };
try {
  Object.assign(options, JSON.parse(localStorage.getItem('fogwatch-options') || '{}'));
} catch {
  /* keep defaults */
}
function applyOptions() {
  options.bpm = [4, 5, 6].includes(Number(options.bpm)) ? Number(options.bpm) : 6;
  document.body.classList.toggle('big', !!options.bigText);
  scene.setOptions(options);
  $('opt-pace').value = String(options.bpm);
  $('opt-big').checked = !!options.bigText;
  $('opt-soft').checked = !!options.soft;
  try {
    localStorage.setItem('fogwatch-options', JSON.stringify(options));
  } catch {
    /* private mode: fine */
  }
}
// Slower breaths have longer, flatter tops, so the held breath that counts
// as a signal is a little longer too.
const holdMsFor = (bpm) => 2500 + (6 - bpm) * 400;

let config = { live: false, apiKey: '', record: false, reason: 'Open Fogwatch with the desktop app to use the camera.' };
let source = null;
let round = null;
let paused = false;
let pausedFor = 0;
let firstRate = null;
let lastRate = null;
let calm = 0;
let last = performance.now();
let lastDraw = 0;
let capped = false; // draw at 30 fps when the camera pipeline needs the processor
let lastEvent = 0;
let history = []; // { t, v } every 100 ms, for the camera delay
let lags = [];
let lastSample = -1e9;
let lastEstimate = 0;
let roundLog = null;
let signals = []; // [round ms, 'blink' | 'key', flashed]
let tips = 0; // how many times the signal tip was shown
let hold = makeHoldDetector();
let charge = 0;
let upsideDown = 0; // estimates in a row that say the beam moves the wrong way
let autoFlipped = false;
let noticeUntil = 0;

// The player's signal: hold the breath for a moment, blink twice, or press
// F / Enter (and Space with the camera) as a switch for anyone who prefers it.
function signal(from) {
  if (!round || paused) return;
  const flashed = round.signal(from);
  signals.push([Math.round(round.state.elapsed), from, flashed]);
}

function show(id) {
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.id !== id;
  document.body.dataset.screen = id;
}

function setText(id, text) {
  const e = $(id);
  if (e && e.textContent !== text) e.textContent = text;
}

async function loadConfig() {
  if (window.fogwatch?.config) {
    try {
      config = await window.fogwatch.config();
    } catch {
      /* keep defaults */
    }
  }
  $('use-camera').disabled = !config.live;
  setText('camera-note', config.live ? '' : config.reason);
  $('record-note').hidden = !config.record;
}

async function useCamera() {
  show('check');
  autoFlipped = false;
  scene.setLight(true);
  capped = false;
  $('start-watch').disabled = true;
  source = cameraSource({
    apiKey: config.apiKey,
    record: !!config.record,
    onStream(stream) {
      for (const v of document.querySelectorAll('video.me')) v.srcObject = stream;
    },
    onSignal: (from) => signal(from),
    onUpdate(info) {
      const reading = info.samples > 30 ? (info.weak ? NO_BREATH_HINT : 'I can see you breathing. Ready when you are.') : 'Reading your breathing…';
      setText('check-hint', info.error || info.hint || reading);
      const clear = info.samples > 300 ? `Breath signal: ${Math.round(info.clarity * 100)}% clear (${info.trace === 'belly' ? 'belly' : 'chest'})` : '';
      setText('check-signal', [clear, info.blinkData ? 'Blinks: seen' : ''].filter(Boolean).join(' · '));
      const parts = [info.camera && `Camera: ${info.camera}`, info.sentFps != null && `reaching SmartSpectra: ${info.sentFps} fps`];
      setText('check-camera', parts.filter(Boolean).join(' · '));
      $('retry').hidden = !info.canRetry;
      if (info.sentFps != null && info.sentFps < 22) capped = true;
    },
  });
  try {
    await source.start();
  } catch (e) {
    setText('check-hint', `The camera could not start: ${e.message || e}`);
  }
}

function practice() {
  audio.unlock();
  source = practiceSource(canvas);
  scene.setLight(false);
  begin();
}

function begin() {
  audio.unlock();
  const lag = source.kind === 'camera' ? CAMERA_START_LAG : 0;
  round = makeRound({ bpm: options.bpm });
  hold = makeHoldDetector({ holdMs: holdMsFor(options.bpm) });
  charge = 0;
  upsideDown = 0;
  round.setLag(lag);
  round.state.lag = lag;
  firstRate = null;
  lastRate = null;
  paused = false;
  pausedFor = 0;
  lastEvent = 0;
  history = [];
  lags = [];
  lastSample = -1e9;
  lastEstimate = 0;
  roundLog = config.record ? [] : null;
  signals = [];
  tips = 0;
  scene.reset();
  document.body.dataset.mode = source.kind;
  show('play');
  canvas.focus();
}

function saveRecording(reason) {
  if (!config.record || !source?.log || !window.fogwatch?.saveTrace) return;
  const data = { reason, savedAt: new Date().toISOString(), trace: source.log, blinks: source.blinks ?? null, signals, round: roundLog };
  window.fogwatch.saveTrace(data).then((file) => console.log('Recording saved:', file)).catch(() => {});
}

function end() {
  const s = summary(round.state);
  setText('end-title', s.title);
  setText('end-points', `${s.score} points · ${s.caught} of ${s.total} found in the fog`);
  setText('end-guided', s.guided ? `${s.guided} of ${s.boatsFound} boats guided home with your signal` : 'Tip: when a boat waits in your light, breathe in and hold for a moment to guide it home.');
  setText('end-calm', `${s.calmPct}% of the time in rhythm`);
  setText('end-streak', `Longest streak: ${s.bestStreak}`);
  const rates = firstRate && lastRate ? `Breathing pace: ${firstRate.toFixed(1)} → ${lastRate.toFixed(1)} breaths a minute.` : '';
  setText('end-rates', rates);
  saveRecording('round-end');
  round = null;
  show('end');
  source.rest?.('The camera is off between rounds.');
}

// Turns the camera back on after a rest or an SDK error. Always the player's
// choice: Presage asks apps not to restart on their own.
let retrying = false;
async function retry() {
  if (retrying || !source?.retry) return;
  retrying = true;
  $('retry').hidden = true;
  $('paused-retry').hidden = true;
  try {
    await source.retry();
  } catch (e) {
    source.info.error = `The camera could not restart: ${e.message || e}`;
    source.info.canRetry = true;
    setText('check-hint', source.info.error);
    $('retry').hidden = false;
  }
  retrying = false;
}

// A minimized or covered window freezes the game, so the camera should not
// stay on behind it.
let hiddenTimer = 0;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  if (!document.hidden) return;
  hiddenTimer = setTimeout(() => {
    if (document.hidden && source?.rest && !source.resting) {
      source.rest('The camera turned off while this window was hidden.');
    }
  }, 5000);
});

async function quit() {
  if (round) saveRecording('quit');
  round = null;
  if (source) {
    await source.stop();
    source.destroy();
    source = null;
  }
  for (const v of document.querySelectorAll('video.me')) v.srcObject = null;
  show('welcome');
}

function hud() {
  const st = round.state;
  const left = Math.max(0, Math.ceil((ROUND_MS - st.elapsed) / 1000));
  setText('hud-time', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  setText('hud-points', String(st.score));
  setText('hud-guided', String(st.guided));
  // Teach the signal on the first few waiting boats, then get out of the way.
  const waiting = st.items.some((it) => it.waiting);
  if (waiting && tips < 4 && $('hud-signal').textContent === '') tips++;
  const how = source.kind === 'camera' ? 'Breathe in and hold until the ring closes (or blink twice, or press F)' : 'Hold Space until the ring closes, or press F';
  const notice = performance.now() < noticeUntil ? 'The beam was moving the wrong way for you, so I turned it around.' : '';
  setText('hud-signal', notice || (waiting && tips <= 4 && st.guided < 3 ? `A boat waits in your light. ${how}.` : ''));
  setText('hud-warn', source.kind === 'camera' && source.info.weak ? NO_BREATH_HINT : '');
  const mult = 1 + Math.min(2, Math.floor(st.streak / 5));
  setText('hud-streak', st.streak > 1 ? `streak ${st.streak}${mult > 1 ? ` ×${mult}` : ''}` : '');
  const info = source.info;
  setText('hud-breath', info.breathsPerMin ? `${info.breathsPerMin.value.toFixed(1)}` : '–');
  setText('hud-pulse', info.pulse ? `${Math.round(info.pulse.value)}` : '–');
  setText('hud-lag', `${(st.lag / 1000).toFixed(1)} s`);
  const dir = st.path.direction(st.elapsed + 200);
  setText('hud-cue', dir > 0 ? 'Breathe in' : dir < 0 ? 'Breathe out' : 'Hold softly');
}

// Learn the camera delay from how your beam lags the rhythm.
function learnLag(lungs) {
  const st = round.state;
  if (st.elapsed - lastSample >= 100) {
    lastSample = st.elapsed;
    history.push({ t: st.elapsed, v: lungs });
    if (history.length > 250) history.shift();
    roundLog?.push([Math.round(st.elapsed), +lungs.toFixed(3), +beam.y.toFixed(3), +st.path.at(st.elapsed).toFixed(3), Math.round(st.lag)]);
  }
  if (source.kind !== 'camera' || st.elapsed - lastEstimate < 2000) return;
  // A muddy trace gives a made-up delay: only learn from clear breathing.
  if ((source.info.clarity ?? 1) < 0.35) return;
  lastEstimate = st.elapsed;
  const found = estimateLag(history, st.path.at, { min: 0.4 });
  if (!found) return;
  // The chest trace goes up on a breath in for most people, down for some.
  // Three clear, upside-down matches in a row: turn the beam around, once.
  upsideDown = found.sign < 0 ? upsideDown + 1 : 0;
  if (upsideDown >= 3 && !autoFlipped && source.flip) {
    autoFlipped = true;
    upsideDown = 0;
    $('flip').setAttribute('aria-pressed', source.flip() ? 'true' : 'false');
    noticeUntil = performance.now() + 6000;
    history = [];
    lags = [];
    return;
  }
  if (found.sign < 0 || found.score < 0.5) return;
  lags.push(found.lag);
  if (lags.length > 5) lags.shift();
  const sorted = [...lags].sort((a, b) => a - b);
  round.setLag(sorted[sorted.length >> 1]);
}

function frame(now) {
  const dt = Math.min(100, now - last);
  last = now;
  const screen = document.body.dataset.screen;
  let lungs = guide(now, options.bpm);
  if (source && (round || screen === 'check')) lungs = source.lungs();
  if (screen === 'check') $('start-watch').disabled = !source?.ready;

  if (round) {
    // Pause fairly if the camera loses you for a moment.
    const lost = source.kind === 'camera' && !source.ready;
    pausedFor = lost ? pausedFor + dt : 0;
    paused = pausedFor > 1200;
    $('paused').hidden = !paused;
    beam.step(dt, beamHeight(lungs));
    if (paused) {
      const fps = source.info.sentFps != null ? ` (camera: ${source.info.sentFps} fps)` : '';
      setText('paused-hint', source.info.error || (source.info.hint || 'Waiting for your breathing…') + fps);
      $('paused-retry').hidden = retrying || !source.info.canRetry;
    } else {
      round.step(dt, beam.y);
      learnLag(lungs);
      // A held breath guides the boats waiting in the light.
      if (round.state.items.some((it) => it.waiting)) {
        if (hold.step(round.state.elapsed, source.level())) signal('hold');
      } else hold.reset();
      charge = hold.charge;
    }
    const st = round.state;
    for (const e of st.events) {
      if (e.id <= lastEvent) continue;
      lastEvent = e.id;
      scene.handle(e, now);
      if (e.type === 'catch') audio.catch(e.item.kind, e.streak);
      else if (e.type === 'signal' || e.type === 'flash') audio.signal(e.type === 'signal');
      else if (e.type === 'milestone') audio.milestone();
      else if (e.type === 'miss') audio.miss();
    }
    const rate = source.info.breathsPerMin?.value;
    if (rate) {
      if (firstRate === null) firstRate = rate;
      lastRate = rate;
    }
    const target = st.elapsed ? st.calmMs / st.elapsed : 0;
    calm += (target - calm) * 0.01;
    hud();
    if (st.over) {
      end();
      requestAnimationFrame(frame);
      return;
    }
  } else {
    beam.step(dt, beamHeight(lungs));
  }

  if (!capped || now - lastDraw >= 31) {
    const st = round?.state ?? null;
    scene.draw({
      now,
      dt: now - (lastDraw || now - dt),
      round: st,
      world: round ? round.world() : 0,
      beamY: beam.y,
      beamV: beam.v,
      calm,
      paused,
      cue: st ? st.path.at(st.elapsed) : null,
      streak: st?.streak ?? 0,
      worldFlashAt: st?.flashAt,
      charge: round && !paused ? charge : 0,
    });
    lastDraw = now;
  }
  requestAnimationFrame(frame);
}

$('use-camera').addEventListener('click', useCamera);
$('practice').addEventListener('click', practice);
$('start-watch').addEventListener('click', begin);
$('retry').addEventListener('click', retry);
$('paused-retry').addEventListener('click', () => {
  canvas.focus();
  retry();
});
$('check-back').addEventListener('click', quit);
$('again').addEventListener('click', () => {
  if (source?.kind !== 'camera') return begin();
  show('check');
  retry();
});
$('home').addEventListener('click', quit);
for (const [id, key, read] of [
  ['opt-pace', 'bpm', (e) => Number(e.value)],
  ['opt-big', 'bigText', (e) => e.checked],
  ['opt-soft', 'soft', (e) => e.checked],
]) {
  $(id).addEventListener('change', (ev) => {
    options[key] = read(ev.target);
    applyOptions();
  });
}
$('flip').addEventListener('click', () => {
  const on = source?.flip?.();
  $('flip').setAttribute('aria-pressed', on ? 'true' : 'false');
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && round) quit();
  const flashKey = e.key === 'f' || e.key === 'F' || e.key === 'Enter' || (e.code === 'Space' && source?.kind === 'camera');
  if (flashKey && round && !e.repeat) {
    e.preventDefault();
    signal('key');
  }
  if (e.key === 'm' || e.key === 'M') setText('sound-note', audio.toggle() ? 'Sound off (M)' : 'Sound on (M)');
});

applyOptions();
show('welcome');
loadConfig();
requestAnimationFrame(frame);
