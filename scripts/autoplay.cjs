// Test helper: plays a practice round off screen with a bot that follows the
// guide, then saves screenshots. Never touches the camera.
// Usage: electron scripts/autoplay.cjs <out-dir> [seconds]
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const out = process.argv[2] || 'shots';
const seconds = Number(process.argv[3] || 12);
fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1100,
    height: 700,
    show: false,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true, offscreen: true },
  });
  win.webContents.setFrameRate(60);
  const errors = [];
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  await win.loadFile(path.join(__dirname, '..', 'public', 'index.html'));
  await wait(800);
  fs.writeFileSync(path.join(out, '1-welcome.png'), (await win.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`
    document.getElementById('practice').click();
    window.__frames = 0; (function f(){ window.__frames++; requestAnimationFrame(f); })();
    const kd = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    const ku = () => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    const t0 = performance.now();
    // Hold while the guide rises (first 4 s of each 10 s breath), let go after.
    setInterval(() => ((performance.now() - t0) % 10000 < 3600 ? kd() : ku()), 50);
    true;
  `);
  await wait(seconds * 1000);
  fs.writeFileSync(path.join(out, '2-play.png'), (await win.capturePage()).toPNG());
  const hud = await win.webContents.executeJavaScript(`({
    frames: window.__frames, time: document.getElementById('hud-time').textContent,
    points: document.getElementById('hud-points').textContent, cue: document.getElementById('hud-cue').textContent })`);
  console.log('AUTOPLAY', JSON.stringify({ seconds, ...hud, fps: Math.round(hud.frames / seconds), errors }));
  app.quit();
});
