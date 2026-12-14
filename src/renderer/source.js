// Where the breathing comes from: the camera (SmartSpectra) or practice keys.
import { SmartSpectraSDK, breathingMetrics, MetricType, ValidationCode, SmartSpectraErrorCode } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { makeBreathMeter, makePlayhead, latestRate } from '../game/breath.js';

const toMs = (ts) => (ts && typeof ts === 'object' && ts.toNumber ? ts.toNumber() : Number(ts)) / 1000;

const HINTS = {
  [ValidationCode.kNoFaceFound]: 'I can’t see a face. Sit in front of the camera.',
  [ValidationCode.kMultipleFacesFound]: 'Only one keeper at a time, please.',
  [ValidationCode.kFaceNotCentered]: 'Move to the middle of the picture.',
  [ValidationCode.kFaceSizeOutOfRange]: 'Move a little closer or farther.',
  [ValidationCode.kTooDark]: 'It’s too dark. Turn on a light in front of you.',
  [ValidationCode.kTooBright]: 'It’s too bright behind or on you.',
  [ValidationCode.kChestNotVisible]: 'Lean back so your shoulders and chest show.',
  [ValidationCode.kCameraTuning]: 'Camera is adjusting…',
  [ValidationCode.kFrameRateTooLow]: 'The camera is running slowly. Close other apps.',
  [ValidationCode.kExcessiveMotion]: 'Hold still. Only your breath moves the light.',
  [ValidationCode.kFaceTooClose]: 'Move back a little.',
  [ValidationCode.kFaceTooFar]: 'Move a little closer.',
  [ValidationCode.kFaceTooHigh]: 'Lower the camera or sit up straighter.',
  [ValidationCode.kFaceTooLow]: 'Raise the camera or sit a little taller.',
  [ValidationCode.kFaceNotForward]: 'Face the screen.',
};

// Shown when neither the chest nor the belly trace looks like breathing.
export const NO_BREATH_HINT =
  'I can’t see your breathing. Loose clothes hide it: smooth your shirt against you or wear something more fitted, sit back so your shoulders and chest show, and add light in front of you.';
const BLINK_SLOW_MS = 350; // eyes closed at least this long = a deliberate signal (rarely reported)
const BLINK_DOUBLE_MS = 900; // or two blinks this close together

// Live camera source. Emits nothing to the game except numbers.
export function cameraSource({ apiKey, onStream, onUpdate, onSignal, record = false }) {
  // Two traces: chest (upper) and belly (lower). A loose shirt can hide one of
  // them, so the game follows whichever shows the breath more clearly.
  const meters = { chest: makeBreathMeter(), belly: makeBreathMeter() };
  let use = 'chest';
  const clarity = { chest: 0, belly: 0 };
  let better = 0; // checks in a row where the other trace looked clearer
  let lastClarityAt = 0;
  let weakSince = null;
  const playhead = makePlayhead();
  // Blinks: a slow blink (or a quick double blink) lights the lighthouse.
  let closedAt = null;
  let lastBlinkAt = -1e9;
  let lastBlinkTs = 0;
  const blinks = record ? [] : null;
  const pulses = []; // last readings, shown as a median so one bad reading does not jump
  const log = record ? [] : null; // numbers only, for tuning (developer --record mode)
  const info = { breathsPerMin: null, pulse: null, ok: false, hint: 'Starting the camera…', samples: 0, error: '', trace: 'chest', clarity: 0, weak: false, blinkData: false };
  let flip = false;
  let at = 0; // trace time the beam shows
  let lastOkAt = 0;

  const requestedMetrics = [...breathingMetrics, MetricType.PULSE_RATE, MetricType.BLINKING].filter((m) => Number.isInteger(m));
  // Telemetry off: the game sends Presage nothing beyond what the key check needs.
  const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics, enableTelemetry: false });

  function checkClarity(now) {
    if (now - lastClarityAt < 1000) return;
    lastClarityAt = now;
    for (const k of ['chest', 'belly']) clarity[k] += (meters[k].quality() - clarity[k]) * 0.35;
    const other = use === 'chest' ? 'belly' : 'chest';
    better = clarity[other] > clarity[use] + 0.12 ? better + 1 : 0;
    if (better >= 4) {
      use = other;
      better = 0;
    }
    info.trace = use;
    info.clarity = Math.max(clarity.chest, clarity.belly);
    // Warn only after a while, so a held breath or a slow start is not blamed.
    const seen = meters[use].count > 300;
    if (seen && info.clarity < 0.35) weakSince ??= now;
    else weakSince = null;
    info.weak = weakSince !== null && now - weakSince > 8000;
  }

  function readBlinks(list, now) {
    for (const b of list ?? []) {
      const ts = toMs(b.timestamp);
      if (!(ts > lastBlinkTs)) continue;
      lastBlinkTs = ts;
      info.blinkData = true;
      if (b.detected && closedAt === null) closedAt = ts;
      else if (!b.detected && closedAt !== null) {
        const held = ts - closedAt;
        const slow = held >= BLINK_SLOW_MS;
        const double = closedAt - lastBlinkAt < BLINK_DOUBLE_MS;
        blinks?.push([Math.round(now), Math.round(closedAt), Math.round(held)]);
        if (slow || double) {
          onSignal?.('blink');
          lastBlinkAt = -1e9; // a third blink starts a new pair
        } else lastBlinkAt = ts;
        closedAt = null;
      }
    }
  }

  sdk.on('streamAvailable', (stream) => onStream?.(stream));
  sdk.on('validationStatus', (code, _ts, hint) => {
    if (code === ValidationCode.kOk) {
      lastOkAt = performance.now();
      info.hint = '';
    } else {
      info.hint = HINTS[code] || hint || 'Adjusting…';
    }
    onUpdate?.(info);
  });
  sdk.on('metrics', (buf) => {
    let m;
    try {
      m = decodeMetrics(buf);
    } catch {
      return;
    }
    const now = performance.now();
    const before = Math.max(meters.chest.latest, meters.belly.latest);
    for (const [k, list] of [['chest', m.breathing?.upperTrace], ['belly', m.breathing?.lowerTrace]]) {
      for (const s of list ?? []) {
        const t = toMs(s.timestamp);
        meters[k].push(t, Number(s.value));
        if (log && log.length < 300000) log.push([Math.round(now), Math.round(t), Number(s.value), k === 'chest' ? 0 : 1]);
      }
    }
    const newest = meters[use].latest || Math.max(meters.chest.latest, meters.belly.latest);
    if (newest > before) playhead.onBatch(newest, now);
    readBlinks(m.face?.blinking, now);
    checkClarity(now);
    const rate = latestRate(m.breathing?.rate);
    if (rate) info.breathsPerMin = rate;
    const pulse = latestRate(m.cardio?.pulseRate);
    if (pulse) {
      pulses.push(pulse.value);
      if (pulses.length > 15) pulses.shift();
      const sorted = [...pulses].sort((a, b) => a - b);
      info.pulse = { value: sorted[sorted.length >> 1], stable: pulse.stable };
    }
    info.samples = meters[use].count;
    onUpdate?.(info);
  });
  // Frames per second that actually reach SmartSpectra (shown on screen).
  let sent = 0;
  let sentSince = performance.now();
  sdk.on('frameSentThrough', (ok) => {
    if (ok) sent++;
    const now = performance.now();
    if (now - sentSince >= 1000) {
      info.sentFps = Math.round((sent * 1000) / (now - sentSince));
      sent = 0;
      sentSince = now;
      onUpdate?.(info);
    }
  });

  sdk.on('error', (code, message, retryable) => {
    // Presage asks hosts not to restart on their own: show a "Try again" button.
    info.canRetry = !!retryable;
    info.error =
      code === SmartSpectraErrorCode.kSustainedLowFrameRate
        ? 'The camera is sending too few frames. Turn on a light in front of you, close other apps that use the camera, then press Try again.'
        : `${message || 'Camera error'} (code ${code})`;
    onUpdate?.(info);
  });

  // Ask for a lighter stream than the SDK default (1280x720): every frame
  // crosses into the main process, and smaller frames keep the rate up.
  let stream = null;
  let opened = false;
  let resting = null; // settles when the camera has finished turning off
  async function openCamera() {
    if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live')) return;
    closeCamera(); // unplugged, or taken by another app: ask for it again
    const tries = [
      { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, min: 20 } },
      { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    ];
    for (const video of tries) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        break;
      } catch {
        /* try the next, looser setting */
      }
    }
    if (!stream) {
      // The first time, let the SDK open its default camera instead. Later it
      // still holds our old, ended stream, so say it plainly.
      if (!opened) return;
      throw new Error('it is not available right now. Wait a moment and try again.');
    }
    opened = true;
    const mine = stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (stream !== mine) return; // we turned it off ourselves
      info.error = 'The camera stopped. Check that no other app is using it, then turn it on again.';
      info.canRetry = true;
      lastOkAt = -1e9;
      onUpdate?.(info);
    });
    sdk.useMediaStream(stream);
    const s = stream.getVideoTracks()[0]?.getSettings?.() ?? {};
    info.camera = s.width ? `${s.width}×${s.height} at ${Math.round(s.frameRate || 0)} fps` : '';
    onStream?.(stream);
  }
  function closeCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  return {
    kind: 'camera',
    info,
    async start() {
      await openCamera();
      await sdk.start();
    },
    async retry() {
      info.error = '';
      info.canRetry = false;
      onUpdate?.(info);
      meters.chest.reset();
      meters.belly.reset();
      clarity.chest = clarity.belly = 0;
      weakSince = null;
      await resting; // a camera still shutting down must finish first
      // Always rebuild: a hidden window starves the SDK of frames, which ends
      // its session with an error that only reset() clears.
      await sdk.reset();
      await openCamera(); // does nothing if it is still on
      await sdk.start();
    },
    // Turns the camera off between rounds or while the window is hidden.
    // The player turns it back on with a button, which calls retry().
    async rest(message) {
      info.error = message;
      info.canRetry = true;
      lastOkAt = -1e9;
      onUpdate?.(info);
      resting = sdk.stop().catch(() => {}).then(closeCamera);
      await resting;
    },
    get resting() {
      return !stream;
    },
    async stop() {
      await sdk.stop().catch(() => {});
      closeCamera();
    },
    destroy() {
      sdk.destroy();
      closeCamera();
    },
    flip() {
      flip = !flip;
      return flip;
    },
    // A face was seen recently and the trace is flowing.
    get ready() {
      info.ok = meters[use].count > 30 && performance.now() - lastOkAt < 2500;
      return info.ok;
    },
    log,
    blinks,
    get smoothing() {
      return playhead.delay;
    },
    lungs() {
      at = playhead.at(performance.now());
      const v = meters[use].readAt(at);
      return flip ? 1 - v : v;
    },
    // The same reading without the 0..1 clamp (for spotting a held breath).
    level() {
      const v = meters[use].levelAt(at);
      return flip ? 1 - v : v;
    },
    get flipped() {
      return flip;
    },
  };
}

// Practice source: hold Space, a mouse button or a finger to breathe in.
export function practiceSource(target) {
  let held = false;
  let level = 0.3;
  let last = performance.now();
  const down = (e) => {
    if (e.type === 'keydown' && e.code !== 'Space') return;
    if (e.type === 'keydown') e.preventDefault();
    held = true;
  };
  const up = (e) => {
    if (e.type === 'keyup' && e.code !== 'Space') return;
    held = false;
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  target.addEventListener('pointerdown', down);
  window.addEventListener('pointerup', up);
  window.addEventListener('blur', up);

  return {
    kind: 'practice',
    info: { breathsPerMin: null, pulse: null, ok: true, hint: '', samples: 0, error: '' },
    start: async () => {},
    stop: async () => {},
    destroy() {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      target.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', up);
    },
    flip: () => false,
    flipped: false,
    ready: true,
    level: () => level,
    lungs() {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // A full breath in takes about 4 s, a full breath out about 6 s.
      level += held ? dt / 4 : -dt / 6;
      level = Math.min(1, Math.max(0, level));
      return level;
    },
  };
}
