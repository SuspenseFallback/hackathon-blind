// Tiny counters: how often each model runs and how long it takes.
// In the browser console: __modelStats.report() (runs per second, ms per second).
const stats = new Map(); // name -> { runs, ms }
let since = performance.now();

export function timed(name, fn) {
  const t0 = performance.now();
  const out = fn();
  const add = () => {
    const s = stats.get(name) ?? { runs: 0, ms: 0 };
    s.runs++;
    s.ms += performance.now() - t0;
    stats.set(name, s);
  };
  if (out && typeof out.then === 'function') return out.finally(add);
  add();
  return out;
}

export function report({ reset = true } = {}) {
  const secs = (performance.now() - since) / 1000;
  const rows = {};
  let totalMs = 0;
  for (const [name, s] of stats) {
    rows[name] = { 'runs/s': +(s.runs / secs).toFixed(1), 'ms/s': Math.round(s.ms / secs), 'ms each': +(s.ms / s.runs).toFixed(1) };
    totalMs += s.ms;
  }
  rows.TOTAL = { 'runs/s': '', 'ms/s': Math.round(totalMs / secs), 'ms each': '' };
  if (reset) { stats.clear(); since = performance.now(); }
  return rows;
}

globalThis.__modelStats = { report };
