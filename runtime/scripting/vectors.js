// The x/y/z values scripts read and write, and the ways a script may write a vector.

/** Reads three numbers, [x, y, z], {x, y, z}, or anything with a position, into `out`. */
export function readVector(out, a, b, c, what) {
  let x = a;
  let y = b;
  let z = c;
  if (a !== null && typeof a === 'object') {
    if (Array.isArray(a)) {
      x = a[0];
      y = a[1];
      z = a[2];
    } else {
      x = a.x;
      y = a.y;
      z = a.z;
    }
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new TypeError(`${what} needs three numbers, like [0, 1, 0]`);
  }
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

const scratch = { x: 0, y: 0, z: 0 };

/**
 * A vector that tells its owner about reads and writes.
 * owner.refreshVector(kind, vector) runs before a read, owner.vectorChanged(kind) after a write.
 */
export class LiveVector {
  #owner;
  #kind;
  #label;
  #x;
  #y;
  #z;

  constructor(owner, kind, label, x = 0, y = 0, z = 0) {
    this.#owner = owner;
    this.#kind = kind;
    this.#label = label;
    this.#x = x;
    this.#y = y;
    this.#z = z;
  }

  /** For the engine: change the values without telling the owner. */
  static load(vector, x, y, z) {
    vector.#x = x;
    vector.#y = y;
    vector.#z = z;
  }

  /** For the engine: copy the values without asking the owner. */
  static peek(vector, out) {
    out.x = vector.#x;
    out.y = vector.#y;
    out.z = vector.#z;
    return out;
  }

  #check(value, axis) {
    if (!Number.isFinite(value)) throw new TypeError(`${this.#label}.${axis} must be a number, got ${String(value)}`);
  }

  get x() { this.#owner.refreshVector(this.#kind, this); return this.#x; }
  get y() { this.#owner.refreshVector(this.#kind, this); return this.#y; }
  get z() { this.#owner.refreshVector(this.#kind, this); return this.#z; }

  set x(value) {
    this.#check(value, 'x');
    this.#owner.refreshVector(this.#kind, this);
    this.#x = value;
    this.#owner.vectorChanged(this.#kind, this);
  }

  set y(value) {
    this.#check(value, 'y');
    this.#owner.refreshVector(this.#kind, this);
    this.#y = value;
    this.#owner.vectorChanged(this.#kind, this);
  }

  set z(value) {
    this.#check(value, 'z');
    this.#owner.refreshVector(this.#kind, this);
    this.#z = value;
    this.#owner.vectorChanged(this.#kind, this);
  }

  set(x, y, z) {
    readVector(scratch, x, y, z, this.#label);
    this.#x = scratch.x;
    this.#y = scratch.y;
    this.#z = scratch.z;
    this.#owner.vectorChanged(this.#kind, this);
    return this;
  }

  copy(vector) {
    return this.set(vector);
  }

  add(x, y, z) {
    readVector(scratch, x, y, z, this.#label);
    this.#owner.refreshVector(this.#kind, this);
    this.#x += scratch.x;
    this.#y += scratch.y;
    this.#z += scratch.z;
    this.#owner.vectorChanged(this.#kind, this);
    return this;
  }

  distanceTo(x, y, z) {
    readVector(scratch, x, y, z, 'distanceTo');
    this.#owner.refreshVector(this.#kind, this);
    return Math.hypot(this.#x - scratch.x, this.#y - scratch.y, this.#z - scratch.z);
  }

  length() {
    this.#owner.refreshVector(this.#kind, this);
    return Math.hypot(this.#x, this.#y, this.#z);
  }

  toArray() {
    return [this.x, this.y, this.z];
  }

  toJSON() {
    return this.toArray();
  }

  toString() {
    return `(${this.toArray().map((n) => Number(n.toFixed(3))).join(', ')})`;
  }
}
