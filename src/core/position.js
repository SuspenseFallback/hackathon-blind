// Pure logic, no browser APIs (portable to React Native later).

/** Box is normalized: { x, y, w, h } in 0..1 of the camera frame. */
export function horizontalZone(box) {
  const cx = box.x + box.w / 2;
  if (cx < 0.38) return 'left';
  if (cx > 0.62) return 'right';
  return 'center';
}

/** Rough distance from face width relative to the frame. */
export function distanceBand(box) {
  if (box.w > 0.22) return 'close';
  if (box.w > 0.1) return 'nearby';
  return 'further away';
}

export function zonePhrase(zone) {
  return zone === 'center' ? 'in front of you' : `on your ${zone}`;
}

/** Normalized bounding box from a list of normalized landmarks. */
export function boxFromLandmarks(landmarks) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
