// Draws face boxes and labels on a canvas laid over the <video>,
// matching the video's `object-fit: cover` crop.
export const EMOTION_COLORS = {
  happy: '#4ade80', excited: '#22d3ee', surprised: '#facc15', neutral: '#cbd5e1',
  sad: '#60a5fa', angry: '#f87171', unimpressed: '#fb923c', displeased: '#fb923c', worried: '#c084fc',
};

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

  /** faces: [{ box: {x,y,w,h} normalized, label, sub, color }] */
  function draw(faces) {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const vw = video.videoWidth, vh = video.videoHeight;
    ctx.clearRect(0, 0, cw, ch);
    if (!vw || !vh) return;
    const scale = Math.max(cw / vw, ch / vh);
    const ox = (cw - vw * scale) / 2, oy = (ch - vh * scale) / 2;

    for (const f of faces) {
      const color = f.color || '#cbd5e1';
      const x = f.box.x * vw * scale + ox, y = f.box.y * vh * scale + oy;
      const w = f.box.w * vw * scale, h = f.box.h * vh * scale;

      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, w, h);

      // Label above the box, cues below it.
      ctx.font = '700 16px system-ui, sans-serif';
      tag(f.label, x, Math.max(0, y - 26), color, '#0b0d12');
      if (f.sub) {
        ctx.font = '600 13px system-ui, sans-serif';
        tag(f.sub, x, y + h + 4, 'rgba(11,13,18,.8)', color);
      }
    }

    function tag(text, x, y, bg, fg) {
      const tw = ctx.measureText(text).width + 12;
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, tw, 22);
      ctx.fillStyle = fg;
      ctx.fillText(text, x + 6, y + 16);
    }
  }

  return { draw, resize };
}
