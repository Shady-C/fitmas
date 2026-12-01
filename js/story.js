// Fitmas story card: a 1080x1920 canvas drawing. Browser-only (canvas + Image); app.js calls it.
// Colours and fonts come from the CSS tokens in css/tokens.css, read off the document.

const W = 1080;
const H = 1920;
const pad2 = (n) => String(n).padStart(2, '0');

// Fallbacks only: this mirrors css/tokens.css (keep in sync). The live values are read from
// the CSS custom properties, so editing tokens.css restyles the card.
const TOKEN_FALLBACK = {
  '--pine': '#123d32',
  '--cream': '#fff7e8',
  '--lime': '#d9f564',
  '--display': '"Barlow Condensed","Arial Narrow","Roboto Condensed",sans-serif',
};

function tokens(el) {
  const cs = getComputedStyle(el || document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim() || TOKEN_FALLBACK[name];
  return { pine: v('--pine'), cream: v('--cream'), lime: v('--lime'), display: v('--display') };
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function drawStory(canvas, { day, phase, streak, streakLabel, rank, title = 'Fitmas', subtitle = 'The Final Push', dateLabel = '' }) {
  if (!canvas || !canvas.getContext) return false;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const t = tokens(canvas);
  const img = await loadImage('assets/ornament.jpg');
  if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch { /* ignore */ } }
  // fonts.ready does not fetch a face nothing on the page uses yet: ask for the canvas face by name.
  if (document.fonts && document.fonts.load) { try { await document.fonts.load(`italic 800 100px ${t.display}`); } catch { /* ignore */ } }

  ctx.fillStyle = t.pine;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';
  const letter = (s, y, size, color) => {
    ctx.fillStyle = color;
    ctx.font = `italic 800 ${size}px ${t.display}`; // the bundled 800 italic face
    ctx.fillText(String(s).toUpperCase(), 85, y, W - 170);
  };

  // Dashed ticket rule under the masthead.
  ctx.strokeStyle = t.cream;
  ctx.lineWidth = 4;
  ctx.setLineDash([18, 14]);
  ctx.beginPath();
  ctx.moveTo(85, 250);
  ctx.lineTo(W - 85, 250);
  ctx.stroke();
  ctx.setLineDash([]);

  letter(title, 205, 90, t.cream);
  letter(`Day ${pad2(day)}`, 530, 235, t.cream);
  letter('Done.', 780, 260, t.lime);

  // Ornament, clipped in a circle with a lime ring.
  const cx = 540;
  const cy = 1075;
  const r = 228;
  ctx.fillStyle = t.lime;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    // Cover-fit the (roughly square) image into the circle's box.
    const s = Math.max((2 * r) / img.width, (2 * r) / img.height);
    const w = img.width * s;
    const h = img.height * s;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = t.cream;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  ctx.restore();

  letter(phase, 1450, 112, t.cream);
  letter(streakLabel || `${streak}-day streak`, 1590, 116, t.lime);
  if (rank) letter(`Rank: ${rank}`, 1700, 72, t.cream);
  letter(`${subtitle}${dateLabel ? `  /  ${dateLabel}` : ''}`, 1830, 48, t.cream);
  return true;
}

// Canvas -> PNG Blob (null if the browser refuses).
export function storyBlob(canvas) {
  return new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); }
  });
}
