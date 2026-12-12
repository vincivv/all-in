// The four people at the table, built from primitives, and the code that keeps them alive:
// breathing, blinking, looking around, talking, losing their temper.
import * as THREE from 'three';
import { TABLE_Y, mulberry, hash3, wobble, damp, clamp, mergeTree } from './util.js';
import { glowTexture, jumperTexture } from './textures.js';

let GLOW = null;
const glow = () => (GLOW ||= glowTexture());
const UP = new THREE.Vector3(0, 1, 0);

function fur(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, flatShading: true, ...o });
}

function lumpGeo(r, detail, amt, seed) {
  const geo = new THREE.IcosahedronGeometry(r, detail);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (hash3(Math.round(x * 400) + seed * 13, Math.round(y * 400), Math.round(z * 400)) - 0.5) * 2 * amt;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

function add(parent, geo, mat, pos, rot, scale) {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) m.scale.set(scale[0], scale[1], scale[2]);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function limb(parent, a, b, r0, r1, mat, seg = 6) {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, seg), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, vb.clone().sub(va).normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function makeEye(parent, x, y, z, r, color) {
  const mat = new THREE.MeshBasicMaterial({ fog: false });
  mat.color.copy(color);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 6, 5), mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glow(), color: color.clone(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
  }));
  sprite.scale.setScalar(r * 7);
  sprite.position.set(x, y, z + r * 0.9);
  parent.add(sprite);
  return { mesh, mat, sprite, base: r * 7 };
}

function icicles(parent, mat, list) {
  for (const [x, y, z, h, r] of list) {
    const m = add(parent, new THREE.ConeGeometry(r ?? 0.018, h, 4), mat, [x, y - h / 2, z], [Math.PI, 0, 0]);
    m.castShadow = false;
  }
}

// ------------------------------------------------------------------ yeti
function buildYeti() {
  const rnd = mulberry(11);
  const root = new THREE.Group();
  const furA = fur(0xd2d6cf);
  const furB = fur(0xa3acb0);
  const furD = fur(0x7f888e);
  const skin = fur(0x3d4652, { roughness: 0.8 });
  const ivory = fur(0xd9d0b4, { roughness: 0.5 });
  const ice = new THREE.MeshStandardMaterial({
    color: 0xc4e8ff, emissive: 0x3478b4, emissiveIntensity: 0.7, roughness: 0.15, transparent: true, opacity: 0.88, flatShading: true,
  });

  const body = new THREE.Group();
  body.position.set(0, 0.72, -0.12);
  root.add(body);
  const chest = new THREE.Group();
  body.add(chest);
  add(chest, lumpGeo(0.62, 1, 0.1, 1), furA, [0, 0.5, 0], null, [1.22, 1.02, 0.95]);
  add(chest, lumpGeo(0.42, 1, 0.12, 2), furB, [0, 0.98, -0.24], null, [1.5, 0.9, 1.0]);
  add(chest, lumpGeo(0.36, 1, 0.12, 3), furA, [-0.62, 0.88, 0.04]);
  add(chest, lumpGeo(0.36, 1, 0.12, 4), furA, [0.62, 0.88, 0.04]);
  add(chest, lumpGeo(0.45, 1, 0.1, 5), furB, [0, 0.2, 0.16], null, [1.15, 0.8, 0.8]);
  const tuft = new THREE.ConeGeometry(0.09, 0.34, 4);
  // matted clumps that hang down along the body instead of sticking out of it
  const dirV = new THREE.Vector3();
  for (let i = 0; i < 30; i++) {
    const a = rnd() * Math.PI * 2;
    const yy = 0.3 + rnd() * 0.75;
    const hh = (yy - 0.5) / 0.64;
    const f = Math.sqrt(Math.max(0.05, 1 - hh * hh)) * 0.93;
    const m = add(chest, tuft, rnd() < 0.5 ? furB : furD, [Math.cos(a) * 0.76 * f, yy, Math.sin(a) * 0.59 * f]);
    dirV.set(Math.cos(a) * 0.3, -1, Math.sin(a) * 0.3).normalize();
    m.quaternion.setFromUnitVectors(UP, dirV);
    m.scale.set(1.3 + rnd() * 0.8, 0.8 + rnd() * 0.6, 1.3 + rnd() * 0.8);
  }
  icicles(chest, ice, [[-0.78, 0.72, 0.16, 0.2], [-0.6, 0.62, 0.3, 0.14], [0.74, 0.7, 0.2, 0.22], [0.56, 0.6, 0.32, 0.12], [0.2, 0.34, 0.52, 0.12]]);

  const head = new THREE.Group();
  head.position.set(0, 0.9, 0.4);
  body.add(head);
  add(head, lumpGeo(0.33, 1, 0.1, 6), furA, [0, 0.1, 0], null, [1.08, 0.98, 1.0]);
  add(head, lumpGeo(0.21, 1, 0.07, 7), skin, [0, 0.05, 0.22], null, [1.0, 0.92, 0.55]);
  add(head, new THREE.BoxGeometry(0.2, 0.08, 0.12), furD, [-0.11, 0.215, 0.27], [0.2, 0, -0.28]);
  add(head, new THREE.BoxGeometry(0.2, 0.08, 0.12), furD, [0.11, 0.215, 0.27], [0.2, 0, 0.28]);
  add(head, new THREE.BoxGeometry(0.1, 0.06, 0.07), fur(0x14181e), [0, 0.03, 0.34]);
  add(head, new THREE.BoxGeometry(0.2, 0.05, 0.05), fur(0x0b0a0c), [0, -0.06, 0.29]);
  const eyeColor = new THREE.Color(0.35, 0.85, 1.6);
  const eyes = [makeEye(head, -0.1, 0.1, 0.345, 0.03, eyeColor), makeEye(head, 0.1, 0.1, 0.345, 0.03, eyeColor)];
  for (let i = 0; i < 14; i++) {
    const a = -0.6 + (i / 13) * (Math.PI + 1.2);
    const m = add(head, tuft, i % 2 ? furB : furD, [Math.cos(a) * 0.3, 0.08 + Math.sin(a) * 0.24, -0.04 + rnd() * 0.1]);
    m.rotation.set(Math.PI + (rnd() - 0.5) * 0.3, rnd() * 3, -Math.cos(a) * 0.5);
    m.scale.set(1.1, 0.6 + rnd() * 0.3, 1.1);
  }
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.05, 0.1);
  head.add(jaw);
  add(jaw, lumpGeo(0.2, 1, 0.08, 8), furB, [0, -0.08, 0.08], null, [1.08, 0.5, 0.95]);
  add(jaw, lumpGeo(0.15, 0, 0.05, 9), skin, [0, -0.04, 0.19], null, [1.0, 0.36, 0.6]);
  add(jaw, new THREE.ConeGeometry(0.028, 0.11, 4), ivory, [-0.1, 0.03, 0.25]);
  add(jaw, new THREE.ConeGeometry(0.028, 0.11, 4), ivory, [0.1, 0.03, 0.25]);
  icicles(jaw, ice, [[-0.08, -0.12, 0.2, 0.16], [0, -0.14, 0.22, 0.22, 0.022], [0.09, -0.12, 0.2, 0.13]]);
  icicles(head, ice, [[-0.3, 0.0, 0.1, 0.18], [0.31, 0.02, 0.1, 0.14]]);

  // the hat that does not fit
  const hat = new THREE.Group();
  hat.position.set(0.15, 0.4, 0.02);
  hat.rotation.set(0.1, 0, -0.5);
  head.add(hat);
  const red = fur(0xb3161c);
  const white = fur(0xe6e2d6);
  add(hat, new THREE.CylinderGeometry(0.05, 0.1, 0.14, 7), red, [0, 0.08, 0]);
  add(hat, new THREE.ConeGeometry(0.05, 0.16, 7), red, [0.04, 0.2, 0], [0, 0, -0.8]);
  add(hat, new THREE.TorusGeometry(0.1, 0.036, 5, 9), white, [0, 0.01, 0], [Math.PI / 2, 0, 0]);
  add(hat, new THREE.IcosahedronGeometry(0.045, 0), white, [0.11, 0.25, 0]);

  const arm = (side) => {
    const g = new THREE.Group();
    g.position.set(side * 0.72, 0.9, 0.05);
    body.add(g);
    add(g, lumpGeo(0.27, 1, 0.1, 10 + side), furA, [side * 0.08, -0.26, 0.12], [0.45, 0, 0], [1.0, 1.45, 1.0]);
    add(g, lumpGeo(0.23, 1, 0.1, 12 + side), furB, [side * 0.02, -0.56, 0.36], [1.05, 0, 0], [0.95, 1.5, 0.95]);
    add(g, lumpGeo(0.19, 1, 0.08, 14 + side), skin, [side * -0.06, -0.72, 0.6], null, [1.15, 0.62, 1.1]);
    for (let f = 0; f < 4; f++) {
      add(g, new THREE.BoxGeometry(0.075, 0.07, 0.15), skin, [side * -0.06 + (f - 1.5) * 0.09, -0.75, 0.76], [0.25, 0, 0]);
    }
    for (let i = 0; i < 7; i++) {
      const m = add(g, tuft, i % 2 ? furB : furD, [side * 0.05 + (rnd() - 0.5) * 0.22, -0.3 - rnd() * 0.3, 0.1 + rnd() * 0.3]);
      m.rotation.set(Math.PI + (rnd() - 0.5) * 0.3, rnd() * 3, (rnd() - 0.5) * 0.3);
      m.scale.set(1.2, 0.6 + rnd() * 0.3, 1.2);
    }
    icicles(g, ice, [[side * 0.1, -0.62, 0.3, 0.14], [side * -0.08, -0.6, 0.45, 0.1]]);
    return g;
  };
  const armL = arm(-1);
  const armR = arm(1);

  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0.6, 0);
  head.add(anchor);
  body.scale.setScalar(0.86);
  body.position.y = 0.75;
  return { kind: 'yeti', root, body, chest, head, jaw, armL, armR, eyes, eyeColor, eyeBase: 1.0, eyeGain: 2.2, jawMax: 0.45, anchor, seatR: 1.8, topAbove: 0.56 };
}

// ------------------------------------------------------------------ krampus
function horn(parent, side, mats) {
  const pts = [
    [0.09, 0.22, -0.02], [0.2, 0.45, -0.1], [0.36, 0.6, -0.13], [0.5, 0.63, -0.03], [0.57, 0.53, 0.1], [0.55, 0.42, 0.18],
  ].map((p) => new THREE.Vector3(p[0] * side, p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(pts);
  const N = 11;
  let prev = curve.getPoint(0);
  for (let i = 1; i <= N; i++) {
    const p = curve.getPoint(i / N);
    const t = (i - 0.5) / N;
    const r = 0.075 * (1 - t) + 0.012 * t;
    const k = i % 2 ? 1.14 : 1.0;
    limb(parent, [prev.x, prev.y, prev.z], [p.x, p.y, p.z], r * k, r * 0.86 * k, t > 0.7 ? mats[1] : mats[0], 6);
    prev = p;
  }
}

function buildKrampus() {
  const rnd = mulberry(23);
  const root = new THREE.Group();
  const furK = fur(0x3a2a22);
  const furK2 = fur(0x52392c);
  const skinK = fur(0x7a5a4c, { roughness: 0.75 });
  const dark = fur(0x0c0908);
  const boneD = fur(0x7a6850, { roughness: 0.6 });
  const bone = fur(0xc9b894, { roughness: 0.55 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x55504a, metalness: 0.85, roughness: 0.4, flatShading: true });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc79a34, metalness: 0.9, roughness: 0.3, emissive: 0x3a2400, emissiveIntensity: 0.6, flatShading: true });

  const body = new THREE.Group();
  body.position.set(0, 0.72, -0.1);
  root.add(body);
  const chest = new THREE.Group();
  body.add(chest);
  add(chest, lumpGeo(0.36, 1, 0.08, 21), furK, [0, 0.45, 0], null, [1.22, 1.42, 0.85]);
  add(chest, lumpGeo(0.22, 1, 0.1, 22), furK2, [-0.4, 0.84, 0]);
  add(chest, lumpGeo(0.22, 1, 0.1, 23), furK2, [0.4, 0.84, 0]);
  add(chest, lumpGeo(0.2, 1, 0.1, 24), furK, [0, 0.9, -0.12], null, [1.6, 0.9, 1]);
  const tuft = new THREE.ConeGeometry(0.06, 0.26, 4);
  for (let i = 0; i < 30; i++) {
    const a = rnd() * Math.PI * 2;
    const yy = 0.25 + rnd() * 0.75;
    const rr = 0.34 + rnd() * 0.14;
    const m = add(chest, tuft, rnd() < 0.5 ? furK2 : furK, [Math.cos(a) * rr * 1.25, yy, Math.sin(a) * rr * 0.8]);
    m.rotation.set(Math.PI + (rnd() - 0.5) * 0.7, rnd() * 3, (rnd() - 0.5) * 0.7);
    m.scale.setScalar(0.7 + rnd() * 0.7);
  }
  limb(chest, [0, 0.86, 0.02], [0, 1.02, 0.1], 0.1, 0.085, furK);

  // chain with bells
  const link = new THREE.TorusGeometry(0.034, 0.011, 4, 7);
  const LN = 18;
  for (let i = 0; i < LN; i++) {
    const a = (i / LN) * Math.PI * 2;
    const k = (1 - Math.cos(a)) / 2;
    const m = add(chest, link, iron, [0.31 * Math.sin(a), 0.94 - 0.44 * k, -0.14 + 0.47 * k]);
    m.rotation.set(i % 2 ? 0 : Math.PI / 2, a, i % 2 ? Math.PI / 2 : 0);
    m.castShadow = false;
  }
  const bells = [];
  for (const da of [-0.5, 0, 0.5]) {
    const a = Math.PI + da;
    const k = (1 - Math.cos(a)) / 2;
    const b = add(chest, new THREE.IcosahedronGeometry(0.055, 1), gold, [0.31 * Math.sin(a), 0.94 - 0.44 * k - 0.075, -0.14 + 0.47 * k + 0.02]);
    b.userData.keep = true;
    bells.push(b);
  }

  // birch twigs over the shoulder
  const birch = new THREE.Group();
  birch.position.set(-0.3, 0.84, -0.24);
  birch.rotation.set(-0.2, 0, 0.42);
  chest.add(birch);
  const twigMat = fur(0xcfc6ac);
  for (let i = 0; i < 11; i++) {
    const h = 0.55 + rnd() * 0.3;
    const bx = (rnd() - 0.5) * 0.04;
    const bz = (rnd() - 0.5) * 0.04;
    limb(birch, [bx, 0, bz], [bx + (rnd() - 0.5) * 0.34 * h, h, bz + (rnd() - 0.5) * 0.34 * h], 0.012, 0.004, twigMat, 4);
  }
  add(birch, new THREE.TorusGeometry(0.035, 0.014, 4, 7), fur(0xa3161c), [0, 0.12, 0], [Math.PI / 2, 0, 0]);

  const head = new THREE.Group();
  head.position.set(0, 1.0, 0.14);
  body.add(head);
  add(head, lumpGeo(0.19, 1, 0.06, 25), furK, [0, 0.11, -0.01], null, [0.98, 1.12, 1.0]);
  add(head, lumpGeo(0.14, 1, 0.05, 26), skinK, [0, -0.01, 0.13], null, [0.82, 1.55, 0.9]);
  add(head, new THREE.BoxGeometry(0.15, 0.055, 0.1), dark, [-0.085, 0.135, 0.19], [0.35, 0, -0.42]);
  add(head, new THREE.BoxGeometry(0.15, 0.055, 0.1), dark, [0.085, 0.135, 0.19], [0.35, 0, 0.42]);
  add(head, new THREE.BoxGeometry(0.075, 0.05, 0.05), dark, [0, -0.1, 0.255]);
  add(head, new THREE.BoxGeometry(0.13, 0.045, 0.05), fur(0x050303), [0, -0.165, 0.2]);
  add(head, new THREE.ConeGeometry(0.05, 0.24, 4), furK2, [-0.23, 0.12, -0.03], [0, 0, 1.25], [1, 1, 0.5]);
  add(head, new THREE.ConeGeometry(0.05, 0.24, 4), furK2, [0.23, 0.12, -0.03], [0, 0, -1.25], [1, 1, 0.5]);
  add(head, new THREE.ConeGeometry(0.014, 0.06, 4), bone, [-0.045, -0.165, 0.225], [Math.PI, 0, 0]);
  add(head, new THREE.ConeGeometry(0.014, 0.06, 4), bone, [0.045, -0.165, 0.225], [Math.PI, 0, 0]);
  horn(head, -1, [boneD, bone]);
  horn(head, 1, [boneD, bone]);
  const eyeColor = new THREE.Color(1.9, 0.62, 0.08);
  const eyes = [makeEye(head, -0.075, 0.075, 0.215, 0.024, eyeColor), makeEye(head, 0.075, 0.075, 0.215, 0.024, eyeColor)];
  for (let i = 0; i < 8; i++) {
    const a = 0.2 + (i / 7) * (Math.PI - 0.4);
    const m = add(head, tuft, furK2, [Math.cos(a) * 0.2, 0.12 + Math.sin(a) * 0.16, -0.08]);
    m.rotation.set(Math.PI - 0.5, 0, -Math.cos(a) * 0.8);
    m.scale.setScalar(0.7);
  }
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.15, 0.05);
  head.add(jaw);
  add(jaw, lumpGeo(0.1, 1, 0.05, 27), skinK, [0, -0.07, 0.1], null, [0.78, 0.9, 0.95]);
  add(jaw, new THREE.ConeGeometry(0.06, 0.3, 4), furK, [0, -0.27, 0.11], [Math.PI + 0.12, 0, 0]);
  add(jaw, new THREE.ConeGeometry(0.012, 0.05, 4), bone, [-0.035, -0.0, 0.17]);
  add(jaw, new THREE.ConeGeometry(0.012, 0.05, 4), bone, [0.035, -0.0, 0.17]);
  const tongue = add(jaw, new THREE.BoxGeometry(0.045, 0.016, 0.2), new THREE.MeshStandardMaterial({ color: 0xa3141c, emissive: 0x3a0508, roughness: 0.5, flatShading: true }), [0.012, -0.09, 0.2], [1.15, 0, 0.1]);
  tongue.userData.keep = true;

  const arm = (side) => {
    const g = new THREE.Group();
    g.position.set(side * 0.44, 0.82, 0.02);
    body.add(g);
    const elbow = [side * 0.2, -0.3, -0.02];
    const wrist = [side * -0.08, -0.67, 0.5];
    limb(g, [0, 0, 0], elbow, 0.1, 0.075, furK);
    limb(g, elbow, wrist, 0.075, 0.05, furK2);
    add(g, lumpGeo(0.085, 0, 0.1, 30), furK, elbow);
    add(g, new THREE.BoxGeometry(0.11, 0.045, 0.12), skinK, [wrist[0], wrist[1] - 0.005, wrist[2] + 0.05], [0.15, 0, 0]);
    for (let f = 0; f < 4; f++) {
      const fx = wrist[0] + (f - 1.5) * 0.034;
      const spread = (f - 1.5) * 0.14;
      limb(g, [fx, wrist[1], wrist[2] + 0.1], [fx + spread * 0.12, wrist[1] + 0.035, wrist[2] + 0.17], 0.016, 0.014, skinK, 4);
      limb(g, [fx + spread * 0.12, wrist[1] + 0.035, wrist[2] + 0.17], [fx + spread * 0.2, wrist[1] - 0.035, wrist[2] + 0.25], 0.014, 0.004, bone, 4);
    }
    for (let i = 0; i < 6; i++) {
      const t = 0.15 + i * 0.13;
      const m = add(g, tuft, furK2, [elbow[0] + (wrist[0] - elbow[0]) * t, elbow[1] + (wrist[1] - elbow[1]) * t - 0.03, elbow[2] + (wrist[2] - elbow[2]) * t]);
      m.rotation.set(Math.PI + 0.3, rnd() * 3, (rnd() - 0.5) * 0.5);
      m.scale.setScalar(0.55);
    }
    return g;
  };
  const armL = arm(-1);
  const armR = arm(1);

  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0.5, 0);
  head.add(anchor);
  body.scale.setScalar(1.22);
  body.position.y = 0.69;
  return {
    kind: 'krampus', root, body, chest, head, jaw, armL, armR, eyes, eyeColor, eyeBase: 1.15, eyeGain: 2.6, jawMax: 0.5, anchor, seatR: 1.92, topAbove: 0.78,
    extra(t, actor) {
      const sw = Math.sin(t * 3.1) * 0.03 * (1 + actor.tilt * 2) + actor.cur.shake * Math.sin(t * 30) * 0.1;
      bells.forEach((b, i) => { b.rotation.z = sw * (i - 1 || 0.6); });
      tongue.rotation.x = 1.15 + Math.sin(t * 2.2) * 0.06;
    },
  };
}

// ------------------------------------------------------------------ dracula
function buildDracula() {
  const root = new THREE.Group();
  const pale = fur(0xbcc7b6, { roughness: 0.7 });
  const paleD = fur(0x8d9a8a, { roughness: 0.8 });
  const black = fur(0x0b0a0d, { roughness: 0.6 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.25, metalness: 0.2, flatShading: true });
  const capeOut = new THREE.MeshStandardMaterial({ color: 0x0c0b10, roughness: 0.7, flatShading: true, side: THREE.DoubleSide });
  const capeIn = new THREE.MeshStandardMaterial({ color: 0x7c0f18, roughness: 0.6, emissive: 0x24040a, emissiveIntensity: 0.6, flatShading: true, side: THREE.BackSide });
  const jumperTex = jumperTexture();
  const jumper = new THREE.MeshStandardMaterial({ map: jumperTex, roughness: 1, emissive: 0xffffff, emissiveMap: jumperTex, emissiveIntensity: 0.05 });
  const jumperPlain = fur(0x8c1a1c);
  const white = fur(0xe6e2d6);
  const gold = new THREE.MeshStandardMaterial({ color: 0xc79a34, metalness: 0.9, roughness: 0.3, emissive: 0x3a2400, emissiveIntensity: 0.5, flatShading: true });

  const body = new THREE.Group();
  body.position.set(0, 0.72, -0.08);
  root.add(body);
  const chest = new THREE.Group();
  body.add(chest);
  const torso = add(chest, new THREE.CylinderGeometry(0.21, 0.17, 0.6, 14), jumper, [0, 0.36, 0], [0, Math.PI, 0], [1, 1, 0.72]);
  void torso;
  add(chest, new THREE.BoxGeometry(0.52, 0.1, 0.22), jumperPlain, [0, 0.66, 0]);
  add(chest, new THREE.TorusGeometry(0.075, 0.03, 5, 10), white, [0, 0.71, 0.01], [Math.PI / 2, 0, 0]);
  limb(chest, [0, 0.7, 0.01], [0, 0.82, 0.03], 0.045, 0.04, pale);
  // cape down the back and the high collar
  const capeGeo = new THREE.CylinderGeometry(0.33, 0.62, 1.25, 12, 1, true, Math.PI - 2.15, 4.3);
  add(chest, capeGeo, capeOut, [0, 0.13, -0.03]);
  add(chest, capeGeo, capeIn, [0, 0.13, -0.03], null, [0.985, 1, 0.985]);
  add(chest, lumpGeo(0.15, 0, 0.05, 41), black, [-0.27, 0.69, -0.02], null, [1.1, 0.6, 1.1]);
  add(chest, lumpGeo(0.15, 0, 0.05, 42), black, [0.27, 0.69, -0.02], null, [1.1, 0.6, 1.1]);
  const collarGeo = new THREE.CylinderGeometry(0.4, 0.2, 0.5, 9, 1, true, Math.PI - 1.85, 3.7);
  add(chest, collarGeo, capeOut, [0, 0.9, -0.03]);
  add(chest, collarGeo, capeIn, [0, 0.9, -0.03], null, [0.97, 1, 0.97]);
  // medallion
  add(chest, new THREE.CylinderGeometry(0.045, 0.045, 0.012, 8), gold, [0, 0.5, 0.158], [Math.PI / 2, 0, 0]);
  const gemMat = new THREE.MeshBasicMaterial({ fog: false });
  gemMat.color.setRGB(1.8, 0.1, 0.15);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.02, 0), gemMat);
  gem.position.set(0, 0.5, 0.17);
  chest.add(gem);

  const head = new THREE.Group();
  head.position.set(0, 0.8, 0.03);
  body.add(head);
  add(head, lumpGeo(0.17, 1, 0.035, 43), pale, [0, 0.13, 0], null, [0.82, 1.18, 0.95]);
  add(head, new THREE.SphereGeometry(0.176, 10, 6, 0, Math.PI * 2, 0, 1.2), hair, [0, 0.14, -0.018], [-0.25, 0, 0], [0.86, 1.2, 1.0]);
  add(head, new THREE.SphereGeometry(0.178, 10, 6, Math.PI - 0.3, Math.PI + 0.6, 0, 2.25), hair, [0, 0.13, -0.012], null, [0.86, 1.2, 1.0]);
  add(head, new THREE.ConeGeometry(0.05, 0.11, 3), hair, [0, 0.245, 0.135], [Math.PI - 0.25, 0, 0], [1, 1, 0.3]);
  add(head, new THREE.BoxGeometry(0.075, 0.014, 0.02), black, [-0.058, 0.178, 0.148], [0, 0, 0.42]);
  add(head, new THREE.BoxGeometry(0.075, 0.014, 0.02), black, [0.058, 0.178, 0.148], [0, 0, -0.42]);
  add(head, new THREE.BoxGeometry(0.062, 0.036, 0.02), fur(0x2a2030), [-0.056, 0.146, 0.142]);
  add(head, new THREE.BoxGeometry(0.062, 0.036, 0.02), fur(0x2a2030), [0.056, 0.146, 0.142]);
  add(head, new THREE.ConeGeometry(0.022, 0.11, 4), pale, [0, 0.095, 0.175], [1.95, 0, 0]);
  add(head, lumpGeo(0.05, 0, 0.05, 44), paleD, [-0.088, 0.06, 0.1], null, [0.5, 1.2, 0.6]);
  add(head, lumpGeo(0.05, 0, 0.05, 45), paleD, [0.088, 0.06, 0.1], null, [0.5, 1.2, 0.6]);
  add(head, new THREE.ConeGeometry(0.03, 0.13, 4), pale, [-0.148, 0.16, -0.01], [0, 0, 0.35], [0.5, 1, 1]);
  add(head, new THREE.ConeGeometry(0.03, 0.13, 4), pale, [0.148, 0.16, -0.01], [0, 0, -0.35], [0.5, 1, 1]);
  add(head, new THREE.BoxGeometry(0.075, 0.013, 0.02), fur(0x4a0a12), [0, 0.022, 0.152]);
  add(head, new THREE.ConeGeometry(0.009, 0.04, 4), white, [-0.022, 0.0, 0.155], [Math.PI, 0, 0]);
  add(head, new THREE.ConeGeometry(0.009, 0.04, 4), white, [0.022, 0.0, 0.155], [Math.PI, 0, 0]);
  const eyeColor = new THREE.Color(1.9, 0.12, 0.1);
  const eyes = [makeEye(head, -0.056, 0.146, 0.156, 0.017, eyeColor), makeEye(head, 0.056, 0.146, 0.156, 0.017, eyeColor)];
  const jaw = new THREE.Group();
  jaw.position.set(0, 0.03, 0.02);
  head.add(jaw);
  add(jaw, lumpGeo(0.085, 1, 0.03, 46), pale, [0, -0.045, 0.07], null, [0.78, 0.78, 0.95]);

  const arm = (side) => {
    const g = new THREE.Group();
    g.position.set(side * 0.27, 0.64, 0);
    body.add(g);
    const elbow = [side * 0.12, -0.3, 0.14];
    const wrist = [side * -0.13, -0.5, 0.5];
    limb(g, [0, 0, 0], elbow, 0.065, 0.055, black);
    limb(g, elbow, wrist, 0.055, 0.04, black);
    add(g, new THREE.TorusGeometry(0.04, 0.016, 4, 8), white, wrist, [0.4, 0, 0]);
    add(g, new THREE.BoxGeometry(0.07, 0.024, 0.085), pale, [wrist[0], wrist[1] - 0.012, wrist[2] + 0.055], [0.1, 0, 0]);
    for (let f = 0; f < 4; f++) {
      const fx = wrist[0] + (f - 1.5) * 0.02;
      const sp = (f - 1.5) * 0.03;
      limb(g, [fx, wrist[1] - 0.01, wrist[2] + 0.09], [fx + sp, wrist[1] + 0.03, wrist[2] + 0.15], 0.009, 0.008, pale, 4);
      limb(g, [fx + sp, wrist[1] + 0.03, wrist[2] + 0.15], [fx + sp * 1.8, wrist[1] - 0.03, wrist[2] + 0.22], 0.008, 0.004, pale, 4);
    }
    return g;
  };
  const armL = arm(-1);
  const armR = arm(1);

  // his goblet stays on the table whatever he does
  const pewter = new THREE.MeshStandardMaterial({ color: 0x6a6a70, metalness: 0.8, roughness: 0.35, flatShading: true });
  const gob = new THREE.Group();
  gob.position.set(0.44, TABLE_Y, 0.6);
  root.add(gob);
  add(gob, new THREE.CylinderGeometry(0.04, 0.045, 0.012, 8), pewter, [0, 0.006, 0]);
  add(gob, new THREE.CylinderGeometry(0.008, 0.008, 0.08, 5), pewter, [0, 0.05, 0]);
  add(gob, new THREE.CylinderGeometry(0.05, 0.022, 0.085, 8, 1, true), new THREE.MeshStandardMaterial({ color: 0x6a6a70, metalness: 0.8, roughness: 0.35, flatShading: true, side: THREE.DoubleSide }), [0, 0.13, 0]);
  const wine = new THREE.MeshBasicMaterial({ fog: false });
  wine.color.setRGB(0.55, 0.02, 0.05);
  const wineDisc = new THREE.Mesh(new THREE.CircleGeometry(0.043, 8), wine);
  wineDisc.rotation.x = -Math.PI / 2;
  wineDisc.position.set(0, 0.158, 0);
  gob.add(wineDisc);

  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0.48, 0);
  head.add(anchor);
  return {
    kind: 'dracula', root, body, chest, head, jaw, armL, armR, eyes, eyeColor, eyeBase: 1.0, eyeGain: 2.4, jawMax: 0.3, anchor, topAbove: 0.38,
    extra(t, actor) {
      const k = 1 + actor.tilt * 1.5 + 0.2 * Math.sin(t * 2.4);
      gemMat.color.setRGB(1.8 * k, 0.1, 0.15);
    },
  };
}

// ------------------------------------------------------------------ the helper elf (seen from behind)
function buildElf() {
  const root = new THREE.Group();
  const green = fur(0x1f7a38);
  const greenD = fur(0x155a28);
  const red = fur(0xb3181c);
  const skin = fur(0xe0ae8c, { roughness: 0.8 });
  const hairM = fur(0x6a3c1a);
  const white = fur(0xe8e2d2);
  const wood = fur(0x2a1a10);
  const bellMat = new THREE.MeshStandardMaterial({ color: 0xe0b040, metalness: 0.9, roughness: 0.25, emissive: 0x7a5200, emissiveIntensity: 1.2, flatShading: true });

  // a tall stool
  add(root, new THREE.CylinderGeometry(0.19, 0.19, 0.05, 8), wood, [0, 0.66, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    limb(root, [Math.cos(a) * 0.12, 0.65, Math.sin(a) * 0.12], [Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22], 0.022, 0.022, wood, 5);
  }

  const body = new THREE.Group();
  body.position.set(0, 0.69, 0);
  root.add(body);
  const chest = new THREE.Group();
  body.add(chest);
  add(chest, new THREE.CylinderGeometry(0.14, 0.2, 0.4, 8), green, [0, 0.2, 0]);
  add(chest, new THREE.TorusGeometry(0.185, 0.022, 4, 10), fur(0x0c0a08), [0, 0.07, 0], [Math.PI / 2, 0, 0]);
  add(chest, new THREE.CylinderGeometry(0.07, 0.25, 0.09, 8), red, [0, 0.4, 0]);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    add(chest, new THREE.ConeGeometry(0.05, 0.09, 3), red, [Math.cos(a) * 0.23, 0.33, Math.sin(a) * 0.23], [Math.PI, a, 0]);
  }
  limb(chest, [0, 0.42, 0], [0, 0.5, 0], 0.045, 0.045, skin);

  const head = new THREE.Group();
  head.position.set(0, 0.48, 0);
  body.add(head);
  add(head, new THREE.IcosahedronGeometry(0.15, 1), skin, [0, 0.12, 0]);
  add(head, lumpGeo(0.15, 1, 0.08, 51), hairM, [0, 0.1, -0.035], null, [1.04, 0.95, 0.95]);
  add(head, new THREE.ConeGeometry(0.055, 0.25, 4), skin, [-0.185, 0.16, 0], [0, 0, 1.15], [1, 1, 0.35]);
  add(head, new THREE.ConeGeometry(0.055, 0.25, 4), skin, [0.185, 0.16, 0], [0, 0, -1.15], [1, 1, 0.35]);
  add(head, new THREE.ConeGeometry(0.025, 0.07, 4), skin, [0, 0.1, 0.155], [1.6, 0, 0]);
  add(head, new THREE.TorusGeometry(0.145, 0.04, 5, 10), white, [0, 0.21, 0], [Math.PI / 2 + 0.1, 0, 0]);
  add(head, new THREE.CylinderGeometry(0.08, 0.15, 0.15, 8), green, [0, 0.305, 0]);
  add(head, new THREE.CylinderGeometry(0.128, 0.152, 0.06, 8), red, [0, 0.26, 0]);
  const tip = new THREE.Group();
  tip.position.set(0, 0.37, 0);
  tip.rotation.z = -1.15;
  head.add(tip);
  add(tip, new THREE.ConeGeometry(0.08, 0.26, 8), green, [0, 0.12, 0]);
  const bell = add(tip, new THREE.IcosahedronGeometry(0.04, 1), bellMat, [0, 0.27, 0]);
  bell.userData.keep = true;
  const jaw = new THREE.Group();
  head.add(jaw);

  const arm = (side) => {
    const g = new THREE.Group();
    g.position.set(side * 0.17, 0.36, 0);
    body.add(g);
    add(g, new THREE.IcosahedronGeometry(0.075, 0), green, [0, 0, 0]);
    const elbow = [side * 0.1, -0.16, 0.14];
    const wrist = [side * 0.05, -0.2, 0.4];
    limb(g, [0, 0, 0], elbow, 0.06, 0.05, green);
    limb(g, elbow, wrist, 0.05, 0.045, greenD);
    add(g, new THREE.TorusGeometry(0.045, 0.018, 4, 8), white, wrist, [0.3, 0, 0]);
    add(g, new THREE.IcosahedronGeometry(0.048, 0), skin, [wrist[0], wrist[1] - 0.005, wrist[2] + 0.055]);
    return g;
  };
  const armL = arm(-1);
  const armR = arm(1);

  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0.7, 0);
  head.add(anchor);
  return {
    kind: 'elf', seatR: 1.6, root, body, chest, head, jaw, armL, armR, eyes: [], eyeColor: new THREE.Color(1, 1, 1), eyeBase: 0, eyeGain: 0, jawMax: 0.2, anchor,
    extra(t, actor) {
      tip.rotation.z = -1.15 + Math.sin(t * 2.1) * 0.05 + actor.cur.shake * Math.sin(t * 26) * 0.2;
      tip.rotation.x = Math.sin(t * 1.7) * 0.04;
      bell.rotation.y = t;
    },
  };
}

const BUILDERS = { yeti: buildYeti, krampus: buildKrampus, dracula: buildDracula, elf: buildElf };

export function buildCharacter(kind) {
  const b = BUILDERS[kind];
  if (!b) return null;
  const rig = b();
  mergeTree(rig.root);
  return rig;
}

// ------------------------------------------------------------------ animation
const ZERO = { lean: 0, headPitch: 0, headYaw: 0, headRoll: 0, armL: 0, armR: 0, jaw: 0, shake: 0, up: 0, eye: 0 };
const tmpV = new THREE.Vector3();
const tmpC = new THREE.Color();

export class Actor {
  constructor(rig, seatPos, yaw, seed = 1) {
    this.rig = rig;
    this.seed = seed;
    this.rnd = mulberry(seed * 7919 + 3);
    this.seatPos = seatPos.clone();
    this.yaw = yaw;
    rig.root.position.copy(seatPos);
    rig.root.rotation.y = yaw;
    this.back = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    this.bodyY = rig.body.position.y;
    this.tilt = 0;
    this.tiltTarget = 0;
    this.feeling = '';
    this.active = false;
    this.activeK = 0;
    this.folded = false;
    this.foldK = 0;
    this.out = false;
    this.outK = 0;
    this.speakUntil = 0;
    this.R = { ...ZERO };
    this.cur = { ...ZERO };
    this.rates = {};
    this.timeline = [];
    this.tl = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.glanceYaw = 0;
    this.glancePitch = 0;
    this.nextGlance = 0;
    this.nextBlink = 1 + this.rnd() * 3;
    this.blinkUntil = 0;
    this.breath = this.rnd() * 6;
    this.lookAt = null;
    this.onImpact = null;
    this.now = 0;
  }

  speak(ms) {
    this.speakUntil = this.now + clamp((Number(ms) || 1500) / 1000, 0.2, 60);
  }

  setMood(tilt) {
    this.tiltTarget = clamp(Number(tilt) || 0, 0, 1);
  }

  react(kind) {
    const T = [];
    const hit = (s) => () => this.onImpact && this.onImpact(s);
    switch (kind) {
      case 'win':
        T.push({ t: 0, set: { lean: -0.16, headPitch: -0.3, jaw: 0.5, shake: 0.6, armL: 0.35, armR: 0.35, eye: 1.0 } });
        T.push({ t: 1.3, set: { ...ZERO, lean: -0.05 } }, { t: 1.9, set: ZERO });
        break;
      case 'laugh':
        T.push({ t: 0, set: { lean: -0.2, headPitch: -0.42, jaw: 0.85, shake: 1, eye: 0.5 } }, { t: 1.6, set: ZERO });
        break;
      case 'lose':
        T.push({ t: 0, set: { lean: 0.24, headPitch: 0.5, headRoll: 0.1, up: -0.03 } }, { t: 2.0, set: ZERO });
        break;
      case 'allin':
        T.push({ t: 0, set: { lean: -0.1, armL: 0.5, armR: 0.5, eye: 1.2 } });
        T.push({ t: 0.32, set: { lean: 0.26, armL: -0.1, armR: -0.1, headPitch: -0.14, eye: 1.8 }, rates: { armL: 26, armR: 26, lean: 16 }, fn: hit(0.6) });
        T.push({ t: 1.6, set: ZERO, rates: {} });
        break;
      case 'slam':
        T.push({ t: 0, set: { armR: 1.0, lean: -0.07, eye: 1.2 } });
        T.push({ t: 0.28, set: { armR: -0.12, lean: 0.17, shake: 0.6, eye: 1.6 }, rates: { armR: 34, lean: 18 }, fn: hit(1) });
        T.push({ t: 0.65, set: { ...ZERO, lean: 0.05 }, rates: {} }, { t: 1.2, set: ZERO });
        break;
      case 'think':
        T.push({ t: 0, set: { headRoll: 0.22, headPitch: 0.12, armL: 0.5, lean: 0.04 } }, { t: 2.3, set: ZERO });
        break;
      default:
        return;
    }
    this.R = { ...ZERO };
    this.rates = {};
    this.timeline = T;
    this.tl = 0;
  }

  fold(on = true) {
    this.folded = !!on;
  }

  eliminate() {
    this.out = true;
  }

  headWorld(out) {
    return this.rig.head.getWorldPosition(out);
  }

  // where the head sits at rest, ignoring whatever the animation is doing right now
  restHead(out) {
    const rig = this.rig;
    const s = rig.body.scale.x;
    out.set(rig.head.position.x * s, this.bodyY + rig.head.position.y * s, rig.body.position.z + rig.head.position.z * s);
    out.applyAxisAngle(UP, this.yaw);
    return out.add(this.seatPos);
  }

  anchorWorld(out) {
    return this.rig.anchor.getWorldPosition(out);
  }

  update(t, dt) {
    this.now = t;
    const rig = this.rig;
    const cur = this.cur;

    this.tl += dt;
    while (this.timeline.length && this.timeline[0].t <= this.tl) {
      const k = this.timeline.shift();
      if (k.set) Object.assign(this.R, k.set);
      if (k.rates) this.rates = k.rates;
      if (k.fn) k.fn();
    }
    for (const key in ZERO) cur[key] = damp(cur[key], this.R[key], this.rates[key] || 8, dt);

    this.tilt = damp(this.tilt, this.tiltTarget, 2.5, dt);
    const tilt = this.tilt;
    this.activeK = damp(this.activeK, this.active && !this.out ? 1 : 0, 5, dt);
    this.foldK = damp(this.foldK, this.folded ? 1 : 0, 4, dt);
    this.outK = damp(this.outK, this.out ? 1 : 0, 1.6, dt);
    const out = this.outK;
    const tw = tilt > 0.4 ? (tilt - 0.4) * 1.7 : 0;
    const speaking = t < this.speakUntil && !this.out;

    // breathing
    this.breath += dt * (1.3 + tilt * 2.8);
    const br = Math.sin(this.breath);
    const amp = (1 + tilt * 1.2) * (1 - out * 0.6);
    rig.chest.scale.set(1 + br * 0.012 * amp, 1 + br * 0.018 * amp, 1 + br * 0.024 * amp);

    // body
    rig.body.rotation.x = this.activeK * 0.07 + cur.lean - this.foldK * 0.1 - out * 0.45 + wobble(t * 17, this.seed) * 0.012 * tw;
    rig.body.rotation.z = cur.shake * Math.sin(t * 36) * 0.028 + wobble(t * 0.4, this.seed + 3) * 0.012 + wobble(t * 21, this.seed + 5) * 0.01 * tw;
    rig.body.position.y = this.bodyY + cur.up + br * 0.006 * amp - out * 0.1;
    rig.root.position.copy(this.seatPos).addScaledVector(this.back, out * 0.6);

    // head: look at whoever matters, plus small idle glances
    let yaw = 0;
    let pitch = 0;
    if (this.lookAt) {
      tmpV.copy(this.lookAt);
      rig.root.worldToLocal(tmpV);
      tmpV.x -= rig.body.position.x + rig.head.position.x;
      tmpV.y -= rig.body.position.y + rig.head.position.y;
      tmpV.z -= rig.body.position.z + rig.head.position.z;
      yaw = clamp(Math.atan2(tmpV.x, tmpV.z), -1.15, 1.15);
      pitch = clamp(Math.atan2(-tmpV.y, Math.hypot(tmpV.x, tmpV.z)), -0.5, 0.65);
      if (this.viewer) {
        tmpV.copy(this.viewer);
        rig.root.worldToLocal(tmpV);
        const toViewer = Math.atan2(tmpV.x - rig.head.position.x, tmpV.z - rig.body.position.z - rig.head.position.z);
        yaw = clamp(yaw, toViewer - 0.8, toViewer + 0.8);
      }
    }
    if (t > this.nextGlance) {
      this.glanceYaw = (this.rnd() - 0.5) * (0.45 + tilt * 0.5);
      this.glancePitch = (this.rnd() - 0.5) * 0.14;
      this.nextGlance = t + (1.2 + this.rnd() * 4) * (1 - tilt * 0.6);
    }
    this.headYaw = damp(this.headYaw, yaw * 0.85 + this.glanceYaw + cur.headYaw, 5, dt);
    this.headPitch = damp(this.headPitch, pitch * 0.7 + this.glancePitch + cur.headPitch, 5, dt);
    rig.head.rotation.set(
      this.headPitch + this.foldK * 0.22 + out * 0.55 - rig.body.rotation.x * 0.6 + (speaking ? Math.sin(t * 9.3 + this.seed) * 0.035 : 0) + wobble(t * 23, this.seed + 8) * 0.03 * tw,
      this.headYaw * (1 - out),
      cur.headRoll + wobble(t * 0.55, this.seed + 11) * 0.03 + wobble(t * 19, this.seed + 13) * 0.035 * tw,
    );

    // jaw
    const talk = speaking ? (0.5 + 0.5 * Math.sin(t * 17 + this.seed)) * (0.55 + 0.45 * Math.sin(t * 6.7 + 1)) : 0;
    rig.jaw.rotation.x = (talk * 0.9 + cur.jaw * (0.6 + 0.4 * Math.sin(t * 22))) * rig.jawMax + tw * 0.05;

    // arms
    rig.armR.rotation.x = -cur.armR * 1.2 + wobble(t * 15, this.seed + 20) * 0.018 * tw;
    rig.armL.rotation.x = -cur.armL * 1.2 + wobble(t * 13, this.seed + 22) * 0.018 * tw;

    // eyes
    if (t > this.nextBlink) {
      this.blinkUntil = t + 0.11;
      this.nextBlink = t + 1.4 + this.rnd() * 4.5;
    }
    const blink = t < this.blinkUntil ? 0.1 : 1;
    const pulse = 1 + tilt * 0.3 * Math.sin(t * (3 + tilt * 10));
    const level = Math.max(0, (rig.eyeBase + tilt * rig.eyeGain + cur.eye) * pulse * (1 - out * 1.05));
    for (const e of rig.eyes) {
      tmpC.copy(rig.eyeColor).multiplyScalar(level);
      // a furious eye burns toward white
      tmpC.g += tilt * tilt * 0.5 * level;
      e.mat.color.copy(tmpC);
      e.mesh.scale.set(1, blink * (1 - tilt * 0.3), 1);
      e.sprite.material.color.copy(rig.eyeColor);
      e.sprite.material.opacity = clamp(level * 0.26, 0, 0.7) * (blink < 1 ? 0.25 : 1);
      e.sprite.scale.setScalar(e.base * (1 + tilt * 0.4 + cur.eye * 0.2));
    }
    if (rig.extra) rig.extra(t, this);
  }
}
