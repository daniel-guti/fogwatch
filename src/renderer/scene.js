// Draws the night sea, fog, boats, the lighthouse and its beam, and effects.
import { beamHeight, LEAD_MS, CATCH_RADIUS, FLASH_COOLDOWN_MS } from '../game/play.js';
import { rng } from '../game/breath.js';

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => `rgb(${c1.map((c, i) => Math.round(lerp(c, c2[i], t))).join(',')})`;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

const HORIZON = 0.86; // sea from 0 (near) up to here; sky above

// Stars, waves and fog are fixed per session so the scene does not flicker.
const rand = rng(7);
const STARS = Array.from({ length: 90 }, () => ({ x: rand(), y: rand() * (1 - HORIZON) * 0.95, r: 0.4 + rand() * 1.2, p: rand() * 6 }));
const WAVES = Array.from({ length: 70 }, () => ({ x: rand(), y: 0.02 + Math.pow(rand(), 0.8) * (HORIZON - 0.04), l: 0.5 + rand(), p: rand() * 6 }));
const FOG = Array.from({ length: 9 }, (_, i) => ({ x: rand(), y: 0.1 + rand() * 0.72, s: 0.7 + rand() * 0.9, sp: 0.006 + rand() * 0.012, near: i % 3 === 0 }));

const COLORS = {
  boat: ['#ffd68a', '#f4a24c', '#fff1d6'],
  ship: ['#fff3b0', '#ffd34d', '#fffbe6'],
  buoy: ['#c9ffb0', '#8ff0a4', '#f0fff0'],
};

export function makeScene(canvas) {
  const ctx = canvas.getContext('2d');
  const parts = []; // particles
  const texts = []; // floating "+3"
  const rings = [];
  const stars = []; // shooting stars
  const seen = new Map(); // item id -> last drawn { x, y }
  let w = 0;
  let h = 0;
  let maxDpr = 2;
  let flashAt = -1e9; // page time of the last flash
  let soft = false; // comfort option: no bright flashes
  let textScale = 1; // comfort option: larger words
  let guidedHome = 0;
  let beam = { x: 0, y: 0, a: 0, half: 0.05 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  const colX = () => w * 0.42; // where the beam meets the boats' path
  const yPx = (y) => h * (1 - y);
  const xFor = (due, worldNow) => colX() + ((due - worldNow) / LEAD_MS) * (w * 0.56);
  const lamp = () => ({ x: w * 0.1, y: yPx(0.56) });
  const harbor = () => ({ x: Math.max(w * 0.24, w * 0.1 + 150), y: yPx(0.07) });
  // Far boats (high on screen) look smaller.
  const scaleAt = (y) => lerp(1.25, 0.5, clamp((y - 0.08) / 0.74, 0, 1));
  const unit = () => Math.max(14, h * 0.03);

  function burst(x, y, kind, n, speed = 2.8) {
    const cs = COLORS[kind] || COLORS.boat;
    for (let i = 0; i < n && parts.length < 450; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.6 + Math.random() * speed;
      parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.8, life: 1, decay: 0.012 + Math.random() * 0.018, r: 1.5 + Math.random() * 2.5, c: cs[i % cs.length], g: 0.03 });
    }
  }

  function glow(x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  function skyAndSea(calm, t) {
    const hz = yPx(HORIZON);
    const g = ctx.createLinearGradient(0, 0, 0, hz);
    g.addColorStop(0, mix([12, 16, 40], [24, 22, 66], calm));
    g.addColorStop(1, mix([44, 52, 96], [110, 70, 120], calm));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, hz + 1);
    ctx.fillStyle = '#fff8e8';
    for (const s of STARS) {
      ctx.globalAlpha = clamp(0.3 + 0.35 * Math.sin(t / 900 + s.p), 0, 1);
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Moon and its path on the water.
    const mx = w * 0.8;
    const my = hz * 0.42;
    const mr = Math.min(w, h) * 0.04;
    glow(mx, my, mr * 4, 'rgba(255,240,200,0.16)');
    ctx.fillStyle = 'rgba(255,244,214,0.92)';
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
    const sea = ctx.createLinearGradient(0, hz, 0, h);
    sea.addColorStop(0, mix([40, 52, 92], [86, 64, 110], calm));
    sea.addColorStop(1, mix([8, 14, 32], [20, 18, 46], calm));
    ctx.fillStyle = sea;
    ctx.fillRect(0, hz, w, h - hz);
    ctx.strokeStyle = 'rgba(255,240,200,0.18)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 14; i++) {
      const y = hz + 4 + i * i * ((h - hz) / 230);
      const len = 30 + i * 9 + Math.sin(t / 500 + i) * 8;
      ctx.globalAlpha = 0.9 - i * 0.05;
      ctx.beginPath();
      ctx.moveTo(mx - len / 2 + Math.sin(t / 700 + i * 2) * 6, y);
      ctx.lineTo(mx + len / 2 + Math.sin(t / 700 + i * 2) * 6, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function waves(t) {
    ctx.strokeStyle = 'rgba(190,210,255,0.16)';
    for (const wv of WAVES) {
      const s = scaleAt(wv.y);
      const x = ((((wv.x * w * 1.2 - t * 0.008 * s) % (w * 1.2)) + w * 1.2) % (w * 1.2)) - w * 0.1;
      const y = yPx(wv.y) + Math.sin(t / 800 + wv.p) * 2 * s;
      const L = 14 * wv.l * s;
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(x - L, y);
      ctx.quadraticCurveTo(x, y - 3 * s, x + L, y);
      ctx.stroke();
    }
  }

  function fog(t, near) {
    for (const f of FOG) {
      if (f.near !== near) continue;
      const span = w * 1.6;
      const x = ((((f.x * span - t * f.sp) % span) + span) % span) - w * 0.3;
      const y = yPx(f.y);
      const s = f.s * Math.max(60, h * 0.12);
      const g = ctx.createRadialGradient(x, y, 1, x, y, s * 2.2);
      g.addColorStop(0, `rgba(200,210,235,${near ? 0.13 : 0.1})`);
      g.addColorStop(1, 'rgba(200,210,235,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, s * 2.2, s * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // The rhythm to follow, as faint marker lights on the water.
  function route(path, worldNow, now) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 12]);
    ctx.lineDashOffset = -now * 0.03;
    const grad = ctx.createLinearGradient(colX(), 0, w, 0);
    grad.addColorStop(0, 'rgba(255,240,210,0.45)');
    grad.addColorStop(1, 'rgba(255,240,210,0.06)');
    ctx.strokeStyle = grad;
    ctx.beginPath();
    for (let d = 0; d <= LEAD_MS; d += 70) {
      const x = xFor(worldNow + d, worldNow);
      const y = yPx(beamHeight(path.at(worldNow + d)));
      if (d === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // How much the beam lights a point, 0..1.
  function litAt(x, y) {
    const L = lamp();
    const a = Math.atan2(y - L.y, x - L.x);
    const d = Math.abs(a - beam.a);
    return clamp(1 - d / (beam.half * 1.5), 0, 1);
  }

  function boat(x, y, s, lit, now, id, it) {
    const u = unit() * s * (it.kind === 'ship' ? 1.35 : 1);
    const bob = Math.sin(now / 600 + id) * 2 * s;
    const roll = Math.sin(now / 900 + id * 1.3) * 0.06;
    const found = it.caught;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.rotate(roll);
    // Hull and sail: dark shapes in the fog, warm when the light finds them.
    const hull = found || lit > 0.4 ? '#4a3326' : '#1d2238';
    const sail = found ? '#f6ead0' : mix([70, 78, 110], [240, 232, 212], lit);
    ctx.fillStyle = hull;
    ctx.beginPath();
    ctx.moveTo(-u * 1.1, 0);
    ctx.lineTo(u * 1.1, 0);
    ctx.lineTo(u * 0.75, u * 0.42);
    ctx.lineTo(-u * 0.8, u * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = hull;
    ctx.lineWidth = Math.max(1, u * 0.08);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -u * 1.6);
    if (it.kind === 'ship') {
      ctx.moveTo(-u * 0.6, 0);
      ctx.lineTo(-u * 0.6, -u * 1.15);
    }
    ctx.stroke();
    ctx.fillStyle = sail;
    ctx.beginPath();
    ctx.moveTo(u * 0.06, -u * 1.55);
    ctx.lineTo(u * 0.95, -u * 0.12);
    ctx.lineTo(u * 0.06, -u * 0.12);
    ctx.closePath();
    ctx.fill();
    if (it.kind === 'ship') {
      ctx.beginPath();
      ctx.moveTo(-u * 0.54, -u * 1.1);
      ctx.lineTo(-u * 0.05, -u * 0.15);
      ctx.lineTo(-u * 0.54, -u * 0.15);
      ctx.closePath();
      ctx.fill();
    }
    // Mast lantern: dark until found, then it answers the lighthouse.
    const ly = -u * 1.65;
    if (found) {
      const pulse = it.waiting ? 0.6 + 0.4 * Math.sin(now / 160) : 1;
      glow(0, ly, u * (it.guided ? 2.6 : 1.8) * pulse, it.kind === 'ship' ? 'rgba(255,225,110,0.7)' : 'rgba(255,205,130,0.6)');
      ctx.fillStyle = it.kind === 'ship' ? '#ffe27a' : '#ffd28a';
    } else ctx.fillStyle = `rgba(255,220,160,${0.15 + lit * 0.5})`;
    ctx.beginPath();
    ctx.arc(0, ly, Math.max(2, u * 0.13), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Waiting for your signal: a soft ring that breathes.
    if (it.waiting) {
      const k = (now % 1100) / 1100;
      ctx.strokeStyle = `rgba(255,236,190,${0.7 * (1 - k)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y + ly * 0.5, u * (1.2 + k * 1.4), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function buoy(x, y, s, lit, now, id, found) {
    const u = unit() * s * 0.45;
    const bob = Math.sin(now / 500 + id) * 2 * s;
    const on = found ? 1 : lit;
    if (on > 0.05) glow(x, y - u * 1.6 + bob, u * (2 + on * 2.5), `rgba(170,255,170,${0.18 + on * 0.4})`);
    ctx.fillStyle = '#b23a3a';
    ctx.beginPath();
    ctx.moveTo(x - u, y + bob);
    ctx.lineTo(x + u, y + bob);
    ctx.lineTo(x + u * 0.45, y - u * 1.3 + bob);
    ctx.lineTo(x - u * 0.45, y - u * 1.3 + bob);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = found ? '#e8ffd8' : `rgba(200,255,200,${0.25 + lit * 0.6})`;
    ctx.beginPath();
    ctx.arc(x, y - u * 1.6 + bob, Math.max(1.5, u * 0.4), 0, Math.PI * 2);
    ctx.fill();
  }

  function drawItem(it, worldNow, now) {
    let x;
    let y;
    let s;
    let alpha = 1;
    if (it.caught && it.kind !== 'buoy') {
      // Found: sails to the harbour, faster once guided.
      const H = harbor();
      const p = clamp((worldNow - it.foundAt) / (it.guided ? 4500 : 7500), 0, 1);
      const e = ease(p);
      x = lerp(colX(), H.x, e);
      y = lerp(yPx(it.y), H.y, e);
      s = scaleAt(lerp(it.y, 0.07, e));
      alpha = p > 0.85 ? (1 - p) / 0.15 : 1;
      if (it.guided && Math.random() < 0.5 && parts.length < 450) {
        parts.push({ x: x + 6, y: y + 2, vx: 0.6 + Math.random(), vy: (Math.random() - 0.5) * 0.4, life: 1, decay: 0.03, r: 1.2 + Math.random() * 1.5, c: '#ffe2a6', g: 0 });
      }
      if (p >= 1 && it.guided && !it.home) {
        it.home = true;
        guidedHome++;
      }
    } else {
      x = xFor(it.due, worldNow);
      y = yPx(it.y);
      s = scaleAt(it.y);
      if (it.missed) alpha = 1 - Math.min(1, (worldNow - it.due) / 1500); // fades into the fog
      if (it.caught) alpha = 1 - Math.min(1, (worldNow - it.foundAt) / 2500);
    }
    if (x < -60 || x > w + 60 || alpha <= 0) return;
    seen.set(it.id, { x, y });
    const lit = litAt(x, y);
    ctx.save();
    ctx.globalAlpha = alpha * (it.caught ? 1 : 0.45 + 0.55 * lit);
    if (it.kind === 'buoy') buoy(x, y, s, lit, now, it.id, it.caught);
    else boat(x, y, s, lit, now, it.id, it);
    ctx.restore();
  }

  function harbourLights(now) {
    const H = harbor();
    ctx.fillStyle = '#141a2c';
    ctx.fillRect(H.x - w * 0.02, H.y + 4, w * 0.12, 5);
    for (let i = 0; i < 6; i++) ctx.fillRect(H.x - w * 0.015 + i * w * 0.02, H.y + 4, 3, 14);
    const n = Math.min(12, guidedHome);
    for (let i = 0; i < n; i++) {
      const x = H.x + (i % 6) * w * 0.018;
      const y = H.y - 2 - Math.floor(i / 6) * 8;
      glow(x, y, 9, `rgba(255,214,140,${0.35 + 0.1 * Math.sin(now / 400 + i)})`);
      ctx.fillStyle = '#ffe0a0';
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }

  function lighthouse(now, ready) {
    const L = lamp();
    const u = Math.max(10, h * 0.022);
    const base = h;
    // Rock.
    ctx.fillStyle = '#0d1120';
    ctx.beginPath();
    ctx.moveTo(L.x - u * 6, base);
    ctx.lineTo(L.x - u * 4, yPx(0.1));
    ctx.lineTo(L.x - u * 1.5, yPx(0.13));
    ctx.lineTo(L.x + u * 2.5, yPx(0.11));
    ctx.lineTo(L.x + u * 5.5, base);
    ctx.fill();
    // Tower with stripes.
    const top = L.y + u * 1.6;
    const bottom = yPx(0.11);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(L.x - u * 1.1, top);
    ctx.lineTo(L.x + u * 1.1, top);
    ctx.lineTo(L.x + u * 1.8, bottom);
    ctx.lineTo(L.x - u * 1.8, bottom);
    ctx.closePath();
    ctx.fillStyle = '#d9d4c8';
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = '#a63c3c';
    const band = (bottom - top) / 5;
    for (let i = 1; i < 5; i += 2) ctx.fillRect(L.x - u * 2, top + i * band, u * 4, band);
    ctx.fillStyle = 'rgba(0,0,20,0.35)';
    ctx.fillRect(L.x, top, u * 2, bottom - top);
    ctx.restore();
    // Gallery, lantern room and roof.
    ctx.fillStyle = '#1a1f30';
    ctx.fillRect(L.x - u * 1.6, top - u * 0.3, u * 3.2, u * 0.35);
    const lit = ready ? 1 : 0.45;
    glow(L.x, L.y, u * (3 + lit * 2), `rgba(255,236,180,${0.25 * lit})`);
    ctx.fillStyle = `rgba(255,${Math.round(200 + 40 * lit)},${Math.round(130 + 60 * lit)},${0.6 + 0.4 * lit})`;
    ctx.fillRect(L.x - u * 0.8, L.y - u * 0.9, u * 1.6, u * 1.9);
    ctx.fillStyle = '#1a1f30';
    ctx.beginPath();
    ctx.moveTo(L.x - u * 1.05, L.y - u * 0.9);
    ctx.lineTo(L.x, L.y - u * 2);
    ctx.lineTo(L.x + u * 1.05, L.y - u * 0.9);
    ctx.fill();
  }

  function drawBeam(beamY, now, ready) {
    const L = lamp();
    const tx = colX();
    const ty = yPx(beamY);
    const d = Math.hypot(tx - L.x, ty - L.y);
    const half = Math.atan((CATCH_RADIUS * h) / d);
    const a = Math.atan2(ty - L.y, tx - L.x);
    beam = { x: tx, y: ty, a, half };
    const k = clamp(1 - (now - flashAt) / 700, 0, 1) * (soft ? 0.35 : 1); // flash boost
    const len = w * 1.3;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [spread, alpha] of [[2.4, 0.022], [2.0, 0.028], [1.7, 0.035], [1.4, 0.045], [1.15, 0.06], [0.9, 0.08]]) {
      const hs = half * spread * (1 + k * 0.5);
      const g = ctx.createLinearGradient(L.x, L.y, L.x + Math.cos(a) * len, L.y + Math.sin(a) * len);
      const al = alpha * (ready ? 1 : 0.7) + k * 0.25;
      g.addColorStop(0, `rgba(255,244,210,${al * 2})`);
      g.addColorStop(0.35, `rgba(255,238,200,${al})`);
      g.addColorStop(1, 'rgba(255,238,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(L.x, L.y);
      ctx.lineTo(L.x + Math.cos(a - hs) * len, L.y + Math.sin(a - hs) * len);
      ctx.lineTo(L.x + Math.cos(a + hs) * len, L.y + Math.sin(a + hs) * len);
      ctx.closePath();
      ctx.fill();
    }
    // Where the beam meets the boats' path: a soft pool of light.
    glow(tx, ty, CATCH_RADIUS * h * (1.6 + k), `rgba(255,240,205,${0.16 + k * 0.3})`);
    ctx.restore();
  }

  function effects(dt, now) {
    const k = clamp(dt / 16.7, 0.2, 3);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.vy += p.g * k;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.life -= p.decay * k;
      if (p.life <= 0) {
        parts.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.5 + p.life * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      const t = (now - r.t) / r.dur;
      if (t >= 1) {
        rings.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(${r.rgb},${(1 - t) * 0.9})`;
      ctx.lineWidth = 3 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r0 + t * r.grow, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = stars.length - 1; i >= 0; i--) {
      const s = stars[i];
      const t = (now - s.t) / 1100;
      if (t >= 1) {
        stars.splice(i, 1);
        continue;
      }
      const x = lerp(s.x0, s.x1, t);
      const y = lerp(s.y0, s.y1, t);
      const g = ctx.createLinearGradient(x, y, x - 120, y - 40);
      g.addColorStop(0, `rgba(255,250,230,${1 - t})`);
      g.addColorStop(1, 'rgba(255,250,230,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 120, y - 40);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    for (let i = texts.length - 1; i >= 0; i--) {
      const tx = texts[i];
      const t = (now - tx.t) / tx.dur;
      if (t >= 1) {
        texts.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      ctx.font = `600 ${Math.round(tx.size * textScale)}px Georgia, serif`;
      ctx.fillStyle = tx.color;
      ctx.fillText(tx.text, tx.x, tx.y - t * 40);
    }
    ctx.globalAlpha = 1;
    // The flash itself washes over the whole scene for a moment.
    const f = clamp(1 - (now - flashAt) / 500, 0, 1);
    if (f > 0 && !soft) {
      ctx.fillStyle = `rgba(255,248,225,${0.22 * f})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // While a held breath fills, a ring closes around the lamp; full = flash.
  function chargeRing(charge, now) {
    if (charge < 0.15) return;
    const L = lamp();
    const r = Math.max(10, h * 0.022) * 3.2;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,240,205,0.18)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(L.x, L.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,226,122,${0.6 + 0.3 * Math.sin(now / 120)})`;
    ctx.beginPath();
    ctx.arc(L.x, L.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge);
    ctx.stroke();
    ctx.restore();
  }

  // Breathing orb behind the "Breathe in / out" words: grows as you should
  // breathe in, shrinks as you should breathe out. Real time, no camera delay.
  function orb(cue) {
    const x = w / 2;
    const y = 92;
    const r = 18 + cue * 26;
    glow(x, y, r * 2.2, 'rgba(255,225,170,0.16)');
    ctx.strokeStyle = 'rgba(255,235,200,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  return {
    resize,
    // Light mode leaves the processor free for the camera pipeline.
    setLight(light) {
      maxDpr = light ? 1 : 2;
      resize();
    },
    // Comfort options: soft light (no bright flashes) and larger words.
    setOptions(o) {
      soft = !!o.soft;
      textScale = o.bigText ? 1.3 : 1;
    },
    reset() {
      guidedHome = 0;
      seen.clear();
    },
    // Turns game events into light, sparkles and words.
    handle(e, now) {
      if (e.type === 'catch') {
        const big = e.item.kind === 'ship';
        const x = colX();
        const y = yPx(e.item.y);
        burst(x, y, e.item.kind, big ? 40 : e.item.kind === 'buoy' ? 10 : 22);
        rings.push({ x, y, t: now, dur: big ? 900 : 650, r0: 12, grow: big ? 80 : 50, rgb: big ? '255,230,120' : '255,220,150' });
        texts.push({ x: x + 34, y: y - 30, text: `+${e.points}`, t: now, dur: 900, size: big ? 26 : 18, color: big ? '#ffe27a' : '#fff1d6' });
      } else if (e.type === 'signal' || e.type === 'flash') {
        flashAt = now;
        const L = lamp();
        rings.push({ x: L.x, y: L.y, t: now, dur: 900, r0: 20, grow: Math.max(w, h) * (soft ? 0.15 : 0.5), rgb: '255,248,225' });
        if (e.type === 'signal') {
          for (const it of e.items) {
            const p = seen.get(it.id) || { x: colX(), y: yPx(it.y) };
            rings.push({ x: p.x, y: p.y, t: now, dur: 1000, r0: 10, grow: 70, rgb: '255,226,122' });
            burst(p.x, p.y, 'ship', 26, 3.5);
          }
          texts.push({ x: w / 2, y: h * 0.3, text: `Guided home! +${e.points}`, t: now, dur: 1600, size: 30, color: '#ffe9b8' });
        }
      } else if (e.type === 'milestone') {
        stars.push({ t: now, x0: w * (0.45 + Math.random() * 0.3), y0: h * 0.04, x1: w * (0.75 + Math.random() * 0.2), y1: h * 0.12 });
        texts.push({ x: w / 2, y: h * 0.38, text: `Streak ${e.streak}!  ×${e.multiplier}`, t: now, dur: 1800, size: 34, color: '#ffe9b8' });
      } else if (e.type === 'miss') {
        texts.push({ x: colX() + 30, y: yPx(e.item.y) - 20, text: 'lost in the fog', t: now, dur: 1100, size: 15, color: 'rgba(230,225,255,0.8)' });
      }
    },
    draw({ now, dt, round, world, beamY, calm, cue, worldFlashAt, charge = 0 }) {
      const ready = round ? world - (worldFlashAt ?? -1e9) >= FLASH_COOLDOWN_MS : true;
      skyAndSea(calm, now);
      waves(now);
      fog(now, false);
      if (round) {
        route(round.path, world, now);
        const items = [...round.items].sort((a, b) => b.y - a.y); // far ones first
        for (const it of items) drawItem(it, world, now);
      }
      harbourLights(now);
      fog(now, true);
      drawBeam(beamY, now, ready);
      lighthouse(now, ready);
      chargeRing(charge, now);
      effects(dt, now);
      if (round && cue !== null) orb(cue);
    },
  };
}
