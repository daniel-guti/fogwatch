# Fogwatch

Keep a lighthouse on a foggy night with your breath. Breathe in and the beam reaches far out to sea; breathe out and it sweeps the near water. When the beam finds a lost boat, hold your breath for a moment: a gold ring closes around the lamp, it flashes, and the boat follows the light home.

A round lasts two minutes. Once it starts, you need no hands, no wearable and no microphone: only a webcam.

![A lighthouse beam crossing a foggy night sea, with two small boats](docs/fogwatch.png)

Fogwatch is a desktop game (Electron) built for the Presage SmartSpectra SDK Challenge, Round Two.

## How it uses SmartSpectra

| Signal | What it does in the game |
|---|---|
| Chest and belly breathing traces (`breathing.upperTrace`, `breathing.lowerTrace`) | Aim the beam. The game follows whichever trace looks more like breathing, because a loose shirt can hide one of them. |
| A held breath (found in the same trace) | Flashes the lamp and guides waiting boats home. |
| Blinks (`face.blinking`) | A double blink also flashes the lamp. |
| Breathing rate (`breathing.rate`) | Shown during play; the results compare the start and the end of the round. |
| Pulse rate (`cardio.pulseRate`) | Shown during play. |
| Validation status | Becomes plain hints ("Move a little closer", "It's too dark"). If the camera loses you, the game pauses instead of punishing you. |

Between the raw trace and the beam (`src/game/breath.js`):

- **Posture filter.** Shifting in a chair moves the trace about ten times more than a breath. The meter subtracts a slow baseline and ignores sudden moves, so one shift does not freeze the beam.
- **Personal scale.** The trace has no fixed unit, so the size of your own recent breaths sets the scale.
- **Camera delay.** The game compares your breathing with the rhythm, estimates how late the camera reports it, and makes the boats wait by that much.
- **Direction.** If the trace clearly runs upside down for you, the beam turns itself around once and tells you.

The SDK runs in Electron's main process through `bindSmartSpectraIpc`; the page uses `@smartspectra/node-sdk/renderer`. Signals are read in `src/renderer/source.js`, rules are in `src/game/`, and drawing is in `src/renderer/scene.js`.

## Run it

You need Node.js 20 or newer, a webcam and a SmartSpectra API key from https://physiology.presagetech.com. The SDK supports Windows x64, macOS on Apple Silicon, and Linux (glibc 2.35 or newer). Fogwatch has been tested on Windows 11.

1. Install:

       npm install

2. Create a plain text file called `apikey.txt` next to `package.json` with your key in it, or set the `SMARTSPECTRA_API_KEY` environment variable.

3. Play:

       npm start

   The first start also downloads Electron, so it can take a few minutes.

No key or no camera? `npm run practice` plays the same game with the keyboard: hold Space (or a mouse button) to breathe in, and press F to flash the lamp.

Tests: `npm test`.

**For a clear signal:** sit still with your face, shoulders and chest in view, put a light in front of you, and wear something fairly fitted.

## Consent and data handling

- The camera turns on only after you click "I agree, use my camera" on a screen that explains what happens. It turns off between rounds, when the window is hidden, and when you go back home or close the app.
- Fogwatch does not record, store, upload or share video, images or vital signs. Readings live in memory and disappear when the app closes. There are no accounts, analytics, cookies or AI services.
- The only thing kept on your computer is your comfort settings (pace, text size, soft light).
- `enableTelemetry: false` turns off Presage's optional SDK telemetry. The SDK still checks the API key with Presage; that request is tied to the developer's account. Presage describes the vitals as computed on the device.
- Developer option: `npm start -- --record` saves breathing and blink numbers (never video or images) to a local `recordings/` folder for tuning. It is off by default, and the welcome screen says so when it is on.
- The API key stays in `apikey.txt` or an environment variable. `.gitignore` excludes it.
- The window gives camera permission only to the app's own page, and blocks navigation to other sites.
- Fogwatch is a game. It is not a medical device and makes no health claims. Breathe comfortably, never strain to hold your breath, and stop if you feel dizzy.

## Accessibility

- A whole round can be played without hands: breath aims, a held breath signals.
- Other ways to signal: a double blink, or F, Enter or Space as a single switch.
- Three paces: 4, 5 or 6 breaths a minute.
- Larger text, and a soft light mode without bright flashes (on by default if your system asks for reduced motion).
- No fail state. A boat you don't signal still sails home, and a missed one only ends a streak.

Starting a round and leaving it still need a click or a key.

## Credits

Built with the Presage SmartSpectra Node.js SDK 3.5.0 and Electron. Code written with AI assistance (Claude). All art and sound are made in code; no third-party assets.

License: MIT for Fogwatch's own code (see `LICENSE`). The SmartSpectra SDK has its own license.
