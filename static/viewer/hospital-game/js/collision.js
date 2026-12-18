// Collision helpers: 2D circle vs AABB boxes and 3D ray vs AABB boxes.
export function resolveCircle(pos, radius, boxes) {
  // pos = {x, z}. Push the circle out of every box. Returns true if pushed.
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const nx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const nz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
      let dx = pos.x - nx;
      let dz = pos.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      hit = true;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const push = radius - d + 0.0005;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      } else {
        // Centre is inside the box: push out through the nearest face.
        const dl = pos.x - b.minX;
        const dr = b.maxX - pos.x;
        const dn = pos.z - b.minZ;
        const df = b.maxZ - pos.z;
        const m = Math.min(dl, dr, dn, df);
        if (m === dl) pos.x = b.minX - radius - 0.0005;
        else if (m === dr) pos.x = b.maxX + radius + 0.0005;
        else if (m === dn) pos.z = b.minZ - radius - 0.0005;
        else pos.z = b.maxZ + radius + 0.0005;
      }
    }
  }
  return hit;
}

export function circleHitsBoxes(x, z, radius, boxes) {
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const nx = Math.max(b.minX, Math.min(x, b.maxX));
    const nz = Math.max(b.minZ, Math.min(z, b.maxZ));
    const dx = x - nx;
    const dz = z - nz;
    if (dx * dx + dz * dz < radius * radius) return b;
  }
  return null;
}

// Ray (origin + dir * t, 0 <= t <= maxDist) against 3D AABBs. Returns nearest hit t or maxDist.
export function rayBoxes(origin, dir, maxDist, boxes) {
  let best = maxDist;
  const ox = origin.x, oy = origin.y, oz = origin.z;
  const dx = dir.x, dy = dir.y, dz = dir.z;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    let tmin = 0;
    let tmax = best;
    // X slab
    if (Math.abs(dx) < 1e-8) {
      if (ox < b.minX || ox > b.maxX) continue;
    } else {
      let t1 = (b.minX - ox) / dx;
      let t2 = (b.maxX - ox) / dx;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Y slab
    if (Math.abs(dy) < 1e-8) {
      if (oy < b.minY || oy > b.maxY) continue;
    } else {
      let t1 = (b.minY - oy) / dy;
      let t2 = (b.maxY - oy) / dy;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Z slab
    if (Math.abs(dz) < 1e-8) {
      if (oz < b.minZ || oz > b.maxZ) continue;
    } else {
      let t1 = (b.minZ - oz) / dz;
      let t2 = (b.maxZ - oz) / dz;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best;
}

export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function dampAngle(current, target, lambda, dt) {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-lambda * dt));
}
