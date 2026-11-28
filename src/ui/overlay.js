// Draws face frames and labels on a canvas laid over the <video>,
// matching the video's `object-fit: cover` crop.

const FONT = '"Atkinson Hyperlegible", system-ui, -apple-system, sans-serif';
const INK = '#0a0c14';

export function createOverlay(canvas, video) {
  const ctx = canvas.getContext('2d');

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  /** faces: [{ box: {x,y,w,h} normalized, letter, label, sub, color }] */
  function draw(faces) {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const vw = video.videoWidth, vh = video.videoHeight;
    ctx.clearRect(0, 0, cw, ch);
    if (!vw || !vh) return;
    const scale = Math.max(cw / vw, ch / vh);
    const ox = (cw - vw * scale) / 2, oy = (ch - vh * scale) / 2;
    // Labels scale a little with the screen, so they stay readable on a laptop and a phone.
    const size = Math.round(Math.min(22, Math.max(16, Math.min(cw, ch) / 34)));

    for (const f of faces) {
      const color = f.color || '#cbd5e1';
      const x = f.box.x * vw * scale + ox, y = f.box.y * vh * scale + oy;
      const w = f.box.w * vw * scale, h = f.box.h * vh * scale;

      frame(x, y, w, h, color);

      // Name tag above the face (inside the top edge if there's no room above).
      const tagH = size * 1.9;
      const tagY = y - tagH - 8 >= 4 ? y - tagH - 8 : y + 8;
      nameTag(f, x, tagY, tagH, color, size, cw);

      // Gesture cues below the face.
      if (f.sub) {
        const subH = size * 1.55;
        const subY = Math.min(y + h + 8, ch - subH - 4);
        pill(f.sub, x, subY, subH, Math.round(size * 0.85), 'rgba(10,12,20,.82)', color, cw, color);
      }
    }
  }

  /** Soft-cornered brackets with a faint tint, instead of a hard box. */
  function frame(x, y, w, h, color) {
    const r = Math.min(18, w * 0.18, h * 0.18);
    const arm = Math.min(w, h) * 0.28;
    ctx.save();
    ctx.fillStyle = withAlpha(color, 0.08);
    roundRect(x, y, w, h, r);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = withAlpha(color, 0.35);
    ctx.stroke();

    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.shadowColor = 'rgba(0,0,0,.45)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    // top-left
    ctx.moveTo(x, y + arm); ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.lineTo(x + arm, y);
    // top-right
    ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r); ctx.lineTo(x + w, y + arm);
    // bottom-right
    ctx.moveTo(x + w, y + h - arm); ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r); ctx.lineTo(x + w - arm, y + h);
    // bottom-left
    ctx.moveTo(x + arm, y + h); ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r); ctx.lineTo(x, y + h - arm);
    ctx.stroke();
    ctx.restore();
  }

  /** [ (A)  Happy 82% ]: a coloured pill with the person's letter in a dark disc. */
  function nameTag(f, x, y, h, color, size, cw) {
    ctx.font = `700 ${size}px ${FONT}`;
    const pad = h * 0.18;
    const disc = h - pad * 2;
    const text = f.label || '';
    const tw = ctx.measureText(text).width;
    const hasLetter = Boolean(f.letter);
    const width = (hasLetter ? disc + pad * 2.2 : pad * 3) + tw + pad * 2.4;
    const left = clampX(x, width, cw);

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.4)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = color;
    roundRect(left, y, width, h, h / 2);
    ctx.fill();
    ctx.restore();

    let tx = left + pad * 3;
    if (hasLetter) {
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(left + pad + disc / 2, y + h / 2, disc / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(f.letter, left + pad + disc / 2, y + h / 2 + 1);
      tx = left + disc + pad * 2.2;
    }
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, tx, y + h / 2 + 1);
  }

  function pill(text, x, y, h, size, bg, fg, cw, border) {
    ctx.font = `700 ${size}px ${FONT}`;
    const width = ctx.measureText(text).width + h * 0.9;
    const left = clampX(x, width, cw);
    ctx.fillStyle = bg;
    roundRect(left, y, width, h, h / 2);
    ctx.fill();
    if (border) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = withAlpha(border, 0.6);
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + h * 0.45, y + h / 2 + 1);
  }

  const clampX = (x, width, cw) => Math.max(4, Math.min(x, cw - width - 4));

  // Own rounded-rect path (CanvasRenderingContext2D.roundRect is missing on older Safari).
  function roundRect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  return { draw, resize };
}

/** '#4ade80' -> 'rgba(74,222,128,a)'. Other colour formats are returned unchanged. */
function withAlpha(hex, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
