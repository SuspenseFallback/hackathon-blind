// Keeps a stable identity for each person across frames, so we know *who*
// changed expression, and when someone appears or leaves.
// Pure logic, no browser APIs.
import { TRACK_CONFIRM_MS, TRACK_LOST_MS, TRACK_GRACE_MS } from '../constants.js';

let nextId = 1;

// confirmMs: how long someone must be seen before they count as a person.
// graceMs: a not-yet-confirmed face may drop out for this long (detector flicker,
//          common for distant faces) without losing its progress.
export function createTracker({ confirmMs = TRACK_CONFIRM_MS, lostMs = TRACK_LOST_MS, graceMs = TRACK_GRACE_MS } = {}) {
  let tracks = [];

  /**
   * detections: [{ box: {x,y,w,h} (normalized), ...anything }]
   * Returns { visible: confirmed tracks seen this frame, events: [{type, track}] }
   */
  function update(detections, now) {
    const events = [];
    const unmatched = new Set(detections.map((_, i) => i));

    // Greedy match: closest centers first.
    const pairs = [];
    for (const t of tracks) {
      detections.forEach((d, i) => {
        const dist = centerDist(t.box, d.box);
        const limit = Math.max(t.box.w, d.box.w) * 0.9;
        if (dist < limit) pairs.push({ t, i, dist });
      });
    }
    pairs.sort((a, b) => a.dist - b.dist);
    const matchedTracks = new Set();
    for (const { t, i } of pairs) {
      if (matchedTracks.has(t) || !unmatched.has(i)) continue;
      matchedTracks.add(t);
      unmatched.delete(i);
      t.box = smoothBox(t.box, detections[i].box, 0.5);
      t.det = detections[i];
      t.lastSeen = now;
    }

    for (const i of unmatched) {
      tracks.push({
        id: nextId++,
        box: detections[i].box,
        det: detections[i],
        firstSeen: now,
        lastSeen: now,
        confirmed: false,
        state: {}, // free space for other modules (emotion, cues, announcer)
      });
    }

    const kept = [];
    for (const t of tracks) {
      if (!t.confirmed && t.lastSeen === now && now - t.firstSeen >= confirmMs) {
        t.confirmed = true;
        events.push({ type: 'appeared', track: t });
      }
      if (now - t.lastSeen > lostMs) {
        if (t.confirmed) events.push({ type: 'left', track: t });
        continue;
      }
      if (!t.confirmed && now - t.lastSeen > graceMs) continue; // never really there
      kept.push(t);
    }
    tracks = kept;

    const visible = tracks.filter((t) => t.confirmed && t.lastSeen === now);
    return { visible, events };
  }

  return { update, get all() { return tracks; } };
}

function centerDist(a, b) {
  const dx = a.x + a.w / 2 - (b.x + b.w / 2);
  const dy = a.y + a.h / 2 - (b.y + b.h / 2);
  return Math.hypot(dx, dy);
}

function smoothBox(a, b, k) {
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k };
}
