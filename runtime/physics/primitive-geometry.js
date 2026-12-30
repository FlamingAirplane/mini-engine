// Points and triangles of the built-in primitives, in entity space.
// Same sizes as runtime/scene-view.js, so hull and trimesh colliders work without three.js.

const cache = new Map();

function pack(positions, indices) {
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function cube() {
  const h = 0.5;
  return pack(
    [-h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h, -h, -h, h, h, -h, h, h, h, h, -h, h, h],
    [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
  );
}

// Flat on the ground, facing up.
function plane() {
  return pack([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], [0, 2, 1, 0, 3, 2]);
}

function sphere(radius = 0.5, around = 32, down = 16) {
  const positions = [0, radius, 0];
  const indices = [];
  for (let row = 1; row < down; row += 1) {
    const v = (row / down) * Math.PI;
    for (let i = 0; i < around; i += 1) {
      const u = (i / around) * Math.PI * 2;
      positions.push(-radius * Math.cos(u) * Math.sin(v), radius * Math.cos(v), radius * Math.sin(u) * Math.sin(v));
    }
  }
  const last = positions.length / 3;
  positions.push(0, -radius, 0);
  const at = (row, i) => 1 + (row - 1) * around + (i % around);
  for (let i = 0; i < around; i += 1) {
    indices.push(0, at(1, i), at(1, i + 1));
    for (let row = 1; row < down - 1; row += 1) {
      indices.push(at(row, i), at(row + 1, i), at(row + 1, i + 1), at(row, i), at(row + 1, i + 1), at(row, i + 1));
    }
    indices.push(at(down - 1, i), last, at(down - 1, i + 1));
  }
  return pack(positions, indices);
}

function cylinder(topRadius, bottomRadius = 0.5, height = 1, around = 24) {
  const positions = [];
  const indices = [];
  const h = height / 2;
  const cone = topRadius === 0;
  for (let i = 0; i < around; i += 1) {
    const u = (i / around) * Math.PI * 2;
    positions.push(bottomRadius * Math.sin(u), -h, bottomRadius * Math.cos(u));
  }
  if (cone) positions.push(0, h, 0);
  else {
    for (let i = 0; i < around; i += 1) {
      const u = (i / around) * Math.PI * 2;
      positions.push(topRadius * Math.sin(u), h, topRadius * Math.cos(u));
    }
  }
  for (let i = 0; i < around; i += 1) {
    const next = (i + 1) % around;
    if (cone) indices.push(i, next, around);
    else indices.push(i, next, around + next, i, around + next, around + i);
    if (i > 0 && i < around - 1) {
      indices.push(0, next, i);
      if (!cone) indices.push(around, around + i, around + next);
    }
  }
  return pack(positions, indices);
}

// A ring standing up in the XY plane.
function torus(radius = 0.5, tube = 0.18, radial = 12, tubular = 32) {
  const positions = [];
  const indices = [];
  for (let j = 0; j < radial; j += 1) {
    const v = (j / radial) * Math.PI * 2;
    for (let i = 0; i < tubular; i += 1) {
      const u = (i / tubular) * Math.PI * 2;
      const ring = radius + tube * Math.cos(v);
      positions.push(ring * Math.cos(u), ring * Math.sin(u), tube * Math.sin(v));
    }
  }
  for (let j = 0; j < radial; j += 1) {
    for (let i = 0; i < tubular; i += 1) {
      const a = j * tubular + i;
      const b = j * tubular + ((i + 1) % tubular);
      const c = ((j + 1) % radial) * tubular + ((i + 1) % tubular);
      const d = ((j + 1) % radial) * tubular + i;
      indices.push(a, b, c, a, c, d);
    }
  }
  return pack(positions, indices);
}

const MAKERS = {
  cube,
  plane,
  sphere: () => sphere(),
  cylinder: () => cylinder(0.5),
  cone: () => cylinder(0),
  torus: () => torus(),
};

/** { positions, indices } of a built-in primitive, or null for an unknown name. Shared: do not change it. */
export function primitiveGeometry(name) {
  if (!Object.hasOwn(MAKERS, name)) return null;
  if (!cache.has(name)) cache.set(name, MAKERS[name]());
  return cache.get(name);
}
