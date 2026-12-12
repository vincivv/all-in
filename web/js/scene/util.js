// Small helpers shared by the scene modules.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TABLE_Y = 0.8;      // height of the felt
export const TABLE_R = 1.2;      // radius of the felt
export const SEAT_R = 1.72;      // how far the characters sit from the table centre

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export const ease = {
  linear: (t) => t,
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  backOut: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
};

export function mulberry(seed) {
  let a = (seed | 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Cheap smooth noise in time, range -1..1.
export function wobble(t, seed = 0) {
  return (
    Math.sin(t * 1.0 + seed * 12.9) * 0.5 +
    Math.sin(t * 2.3 + seed * 4.1) * 0.3 +
    Math.sin(t * 4.7 + seed * 7.7) * 0.2
  );
}

// Tweens that can be replaced by key, so a new call safely interrupts an old one.
export class Tweens {
  constructor() {
    this.list = [];
  }
  add(o) {
    if (o.key != null) this.cancel(o.key);
    const tw = {
      key: o.key, dur: Math.max(1e-4, o.dur ?? 0.3), delay: o.delay ?? 0,
      ease: o.ease ?? ease.out, update: o.update, done: o.done, t: 0, dead: false,
    };
    this.list.push(tw);
    return tw;
  }
  cancel(key) {
    for (const tw of this.list) if (tw.key === key) tw.dead = true;
  }
  cancelPrefix(prefix) {
    for (const tw of this.list) if (typeof tw.key === 'string' && tw.key.startsWith(prefix)) tw.dead = true;
  }
  update(dt) {
    const snapshot = this.list.slice();
    for (const tw of snapshot) {
      if (tw.dead) continue;
      tw.t += dt;
      if (tw.t < tw.delay) continue;
      const k = clamp((tw.t - tw.delay) / tw.dur, 0, 1);
      try { tw.update && tw.update(tw.ease(k), k); } catch (e) { tw.dead = true; console.warn('[scene] tween', e); }
      if (k >= 1 && !tw.dead) {
        tw.dead = true;
        try { tw.done && tw.done(); } catch (e) { console.warn('[scene] tween done', e); }
      }
    }
    this.list = this.list.filter((tw) => !tw.dead);
  }
}

// Table geometry helpers. A seat is described by its unit direction from the table centre.
export const SEAT_DIRS = [
  new THREE.Vector3(0, 0, 1),                      // 0: camera side
  new THREE.Vector3(-0.898, 0, -0.439).normalize(), // 1: left
  new THREE.Vector3(0, 0, -1),                     // 2: across
  new THREE.Vector3(0.898, 0, -0.439).normalize(),  // 3: right
];

// The player's right-hand direction when facing the table centre.
export function seatRight(i) {
  const d = SEAT_DIRS[i];
  return new THREE.Vector3(d.z, 0, -d.x);
}

// A point on the table: `out` metres from the centre toward the seat, `side` metres to the player's right.
export function tablePoint(i, out, side = 0, up = 0) {
  const d = SEAT_DIRS[i];
  const r = seatRight(i);
  return new THREE.Vector3(d.x * out + r.x * side, TABLE_Y + up, d.z * out + r.z * side);
}

export function seatYaw(i) {
  const d = SEAT_DIRS[i];
  return Math.atan2(d.x, d.z);
}

// Fold the plain meshes directly under a group into one mesh per material, to cut draw calls.
// Anything animated on its own is marked userData.keep and left alone.
export function mergeMeshes(group) {
  const buckets = new Map();
  for (const child of group.children.slice()) {
    if (!child.isMesh || child.isInstancedMesh || Array.isArray(child.material) || child.children.length || child.userData.keep) continue;
    const key = child.material.uuid + (child.castShadow ? 'c' : '-') + (child.receiveShadow ? 'r' : '-');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(child);
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = [];
    for (const m of list) {
      m.updateMatrix();
      let geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      geo.applyMatrix4(m.matrix);
      for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
      geos.push(geo);
    }
    let merged = null;
    try { merged = mergeGeometries(geos, false); } catch (e) { merged = null; }
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    for (const m of list) group.remove(m);
    group.add(mesh);
  }
}

export function mergeTree(root) {
  const groups = [];
  root.traverse((o) => { if (o.isGroup || o === root) groups.push(o); });
  for (const g of groups) mergeMeshes(g);
}
