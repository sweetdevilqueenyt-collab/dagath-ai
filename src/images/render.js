// Booster artwork: a glowing name over a dark backdrop with your vanity under
// it. Everything is drawn by the bot — no background uploads, no external API.
//
//   const { renderBanner, renderAvatar } = require('./render');
//   const png = await renderBanner({ text: 'PHANTOM', color: '#1B4DFF', vanity: 'dagath.cc' });

const { createCanvas } = require('@napi-rs/canvas');
const fonts = require('./fonts');

const BANNER = { w: 1500, h: 600 };
const AVATAR = { w: 1024, h: 1024 };

/* ---------- colour helpers ---------- */

function parseHex(input, fallback = '#1B4DFF') {
  let hex = String(input ?? '').trim().replace(/^#/, '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(hex)) hex = fallback.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

const rgba = ([r, g, b], a) => `rgba(${r}, ${g}, ${b}, ${a})`;
/** Pull a colour toward black — used for the ghost text and the backdrop tint. */
const shade = ([r, g, b], k) => [r * k, g * k, b * k].map((v) => Math.round(v));

/* ---------- text helpers ---------- */

/** Largest font size that keeps the text inside maxWidth (and maxHeight). */
function fitFont(ctx, text, family, maxWidth, maxHeight, cap = 400) {
  let size = cap;
  for (let i = 0; i < 40; i++) {
    ctx.font = `${size}px "${family}"`;
    const m = ctx.measureText(text);
    const h = (m.actualBoundingBoxAscent || size * 0.8) + (m.actualBoundingBoxDescent || size * 0.2);
    if (m.width <= maxWidth && h <= maxHeight) break;
    size *= Math.min(maxWidth / m.width, maxHeight / h) * 0.98;
    if (size < 8) break;
  }
  ctx.font = `${size}px "${family}"`;
  return size;
}

/** Draws text letter by letter so we can letter-space it. Returns its width. */
function spacedText(ctx, text, x, y, spacing, { draw = true } = {}) {
  const chars = [...text];
  const width = chars.reduce((w, c) => w + ctx.measureText(c).width + spacing, 0) - spacing;
  if (!draw) return width;
  let cx = x - width / 2;
  for (const c of chars) {
    ctx.fillText(c, cx, y);
    cx += ctx.measureText(c).width + spacing;
  }
  return width;
}

/** fillText a few times with a shrinking shadow — a cheap, warm-looking glow. */
function glowText(ctx, text, x, y, colour, strength = 1) {
  if (strength > 0) {
    for (const [blur, alpha] of [[90, 0.55], [46, 0.6], [18, 0.75]]) {
      ctx.shadowColor = rgba(colour, alpha * strength);
      ctx.shadowBlur = blur * strength;
      ctx.fillStyle = rgba(colour, 1);
      ctx.fillText(text, x, y);
    }
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = rgba(colour, 1);
  ctx.fillText(text, x, y);
}

/* ---------- the scene ---------- */

function backdrop(ctx, W, H, colour) {
  ctx.fillStyle = '#04050a';
  ctx.fillRect(0, 0, W, H);

  // Broad wash of colour from the top, like a light source off-frame.
  const wash = ctx.createRadialGradient(W * 0.5, H * -0.15, 0, W * 0.5, H * 0.1, Math.max(W, H) * 0.95);
  wash.addColorStop(0, rgba(colour, 0.22));
  wash.addColorStop(0.45, rgba(shade(colour, 0.4), 0.07));
  wash.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);

  // A second, tighter pool of light behind where the name sits.
  const pool = ctx.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.46, Math.max(W, H) * 0.42);
  pool.addColorStop(0, rgba(colour, 0.1));
  pool.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, W, H);
}

function vignette(ctx, W, H) {
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.5)');
  g.addColorStop(1, 'rgba(0,0,0,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

/** Huge near-black copies of the name bleeding off the edges. */
function ghosts(ctx, text, family, W, H, colour, layout) {
  const ghost = rgba(shade(colour, 0.28), 0.45);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ghost;
  for (const g of layout) {
    ctx.save();
    ctx.translate(W * g.x, H * g.y);
    ctx.scale(g.scale, g.scale);
    ctx.font = `${g.size}px "${family}"`;
    ctx.globalAlpha = g.alpha;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/** The vanity line: letter-spaced, with a line struck through it. */
function vanityLine(ctx, vanity, x, y, size, colour, { strike = true } = {}) {
  if (!vanity) return;
  const text = vanity.toUpperCase();
  ctx.save();
  ctx.font = `${size}px "${fonts.uiFont()}"`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const spacing = size * 0.16;

  ctx.shadowColor = rgba(colour, 0.9);
  ctx.shadowBlur = size * 0.9;
  ctx.fillStyle = rgba(colour, 1);
  spacedText(ctx, text, x, y, spacing);
  ctx.shadowBlur = 0;
  ctx.fillStyle = rgba(colour, 1);
  const width = spacedText(ctx, text, x, y, spacing);

  if (strike) {
    ctx.strokeStyle = rgba(colour, 0.95);
    ctx.lineWidth = Math.max(2, size * 0.075);
    ctx.shadowColor = rgba(colour, 0.8);
    ctx.shadowBlur = size * 0.6;
    ctx.beginPath();
    ctx.moveTo(x - width / 2 - size * 0.12, y);
    ctx.lineTo(x + width / 2 + size * 0.12, y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * @param {object} o
 * @param {string} o.text     the name
 * @param {string} [o.color]  hex, e.g. #1B4DFF
 * @param {string} [o.vanity] small line under the name (your invite / domain)
 * @param {string} [o.font]   family name from assets/fonts
 * @param {number} [o.glow]   0–2, glow strength (default 1)
 * @param {boolean} [o.strike] strike through the vanity line (default true)
 * @param {number} [o.tilt]   rotate the text this many degrees (default 0)
 */
function scene(kind, o = {}) {
  const { w: W, h: H } = kind === 'avatar' ? AVATAR : BANNER;
  const text = String(o.text ?? '').trim().slice(0, 24) || 'NAME';
  const colour = parseHex(o.color);
  const family = fonts.resolve(o.font);
  const glow = Math.max(0, Math.min(2, o.glow ?? 1));
  const vanity = String(o.vanity ?? '').trim().slice(0, 32);
  // Tilt is clamped: past about 40° the text runs out of the frame at any size
  // that is still readable.
  const tilt = Math.max(-40, Math.min(40, Number(o.tilt) || 0));

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  backdrop(ctx, W, H, colour);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const nameY = vanity ? H * (kind === 'avatar' ? 0.47 : 0.44) : H * 0.5;
  const tiltRoom = 1 - Math.abs(tilt) / 90; // narrower box so the rotated corners stay inside
  const maxW = W * (kind === 'avatar' ? 0.72 : 0.62) * tiltRoom;
  const maxH = H * (kind === 'avatar' ? 0.3 : 0.34);
  const size = fitFont(ctx, text, family, maxW, maxH, kind === 'avatar' ? 320 : 300);

  ghosts(
    ctx,
    text,
    family,
    W,
    H,
    colour,
    kind === 'avatar'
      ? [{ x: 0.5, y: 0.47, scale: 2.0, size, alpha: 0.5 }]
      : [
          { x: 0.14, y: 0.44, scale: 1.85, size, alpha: 0.55 },
          { x: 0.88, y: 0.46, scale: 1.85, size, alpha: 0.55 },
        ]
  );

  // The name and its vanity line rotate together, around the point the name
  // sits at — rotating the whole canvas would take the backdrop with it.
  ctx.save();
  if (tilt) {
    ctx.translate(W / 2, nameY);
    ctx.rotate((tilt * Math.PI) / 180);
    ctx.translate(-W / 2, -nameY);
  }

  ctx.font = `${size}px "${family}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  glowText(ctx, text, W / 2, nameY, colour, glow);

  vanityLine(ctx, vanity, W / 2, nameY + size * 0.86, Math.max(16, size * 0.15), colour, {
    strike: o.strike !== false,
  });
  ctx.restore();

  vignette(ctx, W, H);
  return canvas;
}

const renderBanner = async (o) => scene('banner', o).encode('png');
const renderAvatar = async (o) => scene('avatar', o).encode('png');

module.exports = { renderBanner, renderAvatar, parseHex, BANNER, AVATAR };
