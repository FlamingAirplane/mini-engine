// Small number helpers for physics. No three.js and no Rapier here.

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

/** Reads {x,y,z} or [x,y,z] into out[at..at+2]. False when a part is not a finite number. */
export function readVec(v, out, at = 0) {
  if (v === null || v === undefined) return false;
  let x;
  let y;
  let z;
  if (typeof v.x === 'number') { x = v.x; y = v.y; z = v.z; } else { x = v[0]; y = v[1]; z = v[2]; }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
  out[at] = x; out[at + 1] = y; out[at + 2] = z;
  return true;
}

/** Reads {x,y,z,w} or [x,y,z,w], normalized, into out[at..at+3]. False when unusable. */
export function readQuat(q, out, at = 0) {
  if (q === null || q === undefined) return false;
  let x;
  let y;
  let z;
  let w;
  if (typeof q.x === 'number') { x = q.x; y = q.y; z = q.z; w = q.w; } else { x = q[0]; y = q[1]; z = q[2]; w = q[3]; }
  const length = Math.sqrt(x * x + y * y + z * z + w * w);
  if (!Number.isFinite(length) || length < 1e-9) return false;
  out[at] = x / length; out[at + 1] = y / length; out[at + 2] = z / length; out[at + 3] = w / length;
  return true;
}

/** Writes into {x,y,z} or an array and returns it. Makes a new object when out is missing. */
export function writeVec(out, x, y, z) {
  if (!out) return { x, y, z };
  if (typeof out.x === 'number') { out.x = x; out.y = y; out.z = z; } else { out[0] = x; out[1] = y; out[2] = z; }
  return out;
}

export function writeQuat(out, x, y, z, w) {
  if (!out) return { x, y, z, w };
  if (typeof out.x !== 'number') {
    out[0] = x; out[1] = y; out[2] = z; out[3] = w;
  } else if (typeof out.set === 'function') {
    out.set(x, y, z, w);
  } else {
    out.x = x; out.y = y; out.z = z; out.w = w;
  }
  return out;
}

/** Euler XYZ in degrees (the scene format) to a quaternion [x,y,z,w]. */
export function quatFromEuler(rotation) {
  const x = rotation[0] * DEG2RAD / 2;
  const y = rotation[1] * DEG2RAD / 2;
  const z = rotation[2] * DEG2RAD / 2;
  const c1 = Math.cos(x);
  const c2 = Math.cos(y);
  const c3 = Math.cos(z);
  const s1 = Math.sin(x);
  const s2 = Math.sin(y);
  const s3 = Math.sin(z);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

/** Quaternion [x,y,z,w] to Euler XYZ in degrees, the same convention as three.js. */
export function eulerFromQuat([x, y, z, w]) {
  const m13 = 2 * (x * z + w * y);
  const ry = Math.asin(Math.max(-1, Math.min(1, m13)));
  let rx;
  let rz;
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-2 * (y * z - w * x), 1 - 2 * (x * x + y * y));
    rz = Math.atan2(-2 * (x * y - w * z), 1 - 2 * (y * y + z * z));
  } else {
    rx = Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z));
    rz = 0;
  }
  return [rx * RAD2DEG, ry * RAD2DEG, rz * RAD2DEG];
}
