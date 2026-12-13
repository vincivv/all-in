// The outside of the Frozen Antler on Christmas Eve: the street shot behind the title
// screen, and the front door the camera walks through on its way to the table.
import * as THREE from 'three';
import { mulberry, wobble, lerp, clamp, mergeMeshes } from './util.js';
import { woodTexture, glowTexture, ctex } from './textures.js';
import { FRONT_Z, DOOR } from './room.js';

const FZ0 = FRONT_Z + 0.02;   // inner and outer faces of the front wall
const FZ1 = FRONT_Z + 0.25;
const SX = 3.05;              // outer half width of the building
const BACK_Z = -3.3;
const WALL_H = 3.3;
const RISE = 1.9;             // height of the gable above the walls
const DOOR_OPEN = 1.75;       // how far the door swings in, in radians
const BULB_COLORS = [[3.2, 0.35, 0.2], [0.3, 2.6, 0.5], [0.35, 0.9, 3.4], [3.0, 1.7, 0.2], [3.0, 0.4, 1.8]];

export function createExterior(scene) {
  const g = new THREE.Group();
  g.visible = false;
  scene.add(g);
  const rnd = mulberry(2412);
  const glowTex = glowTexture();

  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, ...o });
  const hdr = (r, gr, b) => {
    const m = new THREE.MeshBasicMaterial({ fog: false });
    m.color.setRGB(r, gr, b);
    return m;
  };
  const put = (geo, mat, x, y, z, parent = g) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const box = (w, h, d, mat, x, y, z, parent = g) => put(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent);
  const glow = (x, y, z, size, r, gr, b, parent = g) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
    }));
    s.material.color.setRGB(r, gr, b);
    s.scale.set(size, size, 1);
    s.position.set(x, y, z);
    parent.add(s);
    return s;
  };
  // warm light falling on the snow, faked with a flat glow
  const pool = (x, z, size, r, gr, b) => {
    const m = put(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
      map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }), x, 0.015, z);
    m.material.color.setRGB(r, gr, b);
    m.rotation.x = -Math.PI / 2;
    return m;
  };

  // ---------------------------------------------------------------- materials
  const logMat = std({ map: woodTexture(21, [74, 48, 30], 8, [1, 2]), color: 0xa09080 });
  const gableMat = std({ map: woodTexture(22, [66, 42, 26], 6, [0.32, 0.6]), color: 0x9a8a7a });
  const trim = std({ color: 0x1a110b });
  const roofMat = std({ color: 0x24160e });
  const snow = std({ color: 0xe6eeff, emissive: 0x1c2740, roughness: 1 });
  const iron = std({ color: 0x111114, roughness: 0.6, metalness: 0.4 });
  const needle = std({ color: 0x1a4029, flatShading: true });
  const bark = std({ color: 0x2a1a10 });
  const shutter = std({ color: 0x1f4a2c });
  const bone = std({ color: 0xd8ccae, emissive: 0x1c1810 });
  const warm = hdr(2.3, 1.35, 0.55);

  // ---------------------------------------------------------------- walls, with a hole for the door
  const dw = DOOR.w / 2;
  const fz = (FZ0 + FZ1) / 2;
  const fd = FZ1 - FZ0;
  box(SX - dw, WALL_H, fd, logMat, -(SX + dw) / 2, WALL_H / 2, fz);
  box(SX - dw, WALL_H, fd, logMat, (SX + dw) / 2, WALL_H / 2, fz);
  box(DOOR.w, WALL_H - DOOR.h, fd, logMat, 0, DOOR.h + (WALL_H - DOOR.h) / 2, fz);
  for (const s of [-1, 1]) box(0.3, WALL_H, FZ1 - BACK_Z, logMat, s * (SX - 0.15), WALL_H / 2, (FZ1 + BACK_Z) / 2);
  box(SX * 2, WALL_H, 0.25, logMat, 0, WALL_H / 2, BACK_Z + 0.125);
  for (const s of [-1, 1]) box(0.24, WALL_H, 0.24, trim, s * (SX - 0.06), WALL_H / 2, FZ1 - 0.06);
  box(SX * 2 + 0.2, 0.16, 0.12, trim, 0, WALL_H - 0.02, FZ1 + 0.03);

  // gable and a snowy roof
  const shape = new THREE.Shape();
  shape.moveTo(-SX - 0.05, 0);
  shape.lineTo(SX + 0.05, 0);
  shape.lineTo(0, RISE);
  shape.closePath();
  put(new THREE.ExtrudeGeometry(shape, { depth: FZ1 - BACK_Z, bevelEnabled: false }), gableMat, 0, WALL_H, BACK_Z);
  const run = SX + 0.4;
  const rise = RISE + 0.36;
  const eaveY = WALL_H - 0.22;
  const slope = Math.atan2(rise, run);
  const len = Math.hypot(run, rise) + 0.1;
  const depth = FZ1 - BACK_Z + 0.75;
  const rz = (FZ1 + 0.4 + BACK_Z - 0.35) / 2;
  const roofY = (x) => eaveY + rise * (1 - Math.abs(x) / run);
  for (const s of [-1, 1]) {
    const cx = (s * run) / 2;
    const cy = eaveY + rise / 2;
    box(len, 0.14, depth, roofMat, cx, cy, rz).rotation.z = -s * slope;
    const nx = s * Math.sin(slope) * 0.12;
    const ny = Math.cos(slope) * 0.12;
    box(len + 0.04, 0.12, depth + 0.08, snow, cx + nx, cy + ny, rz).rotation.z = -s * slope;
  }
  // a chimney with a little smoke-coloured cap of snow
  box(0.5, 1.6, 0.5, std({ color: 0x3a342e }), -1.5, roofY(1.5) + 0.4, -1.2);
  box(0.6, 0.1, 0.6, snow, -1.5, roofY(1.5) + 1.22, -1.2);

  // ---------------------------------------------------------------- door
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-dw + 0.02, 0, FZ0 + 0.06);
  g.add(doorPivot);
  const doorTex = woodTexture(14, [70, 40, 22], 5, [1, 1]);
  doorTex.center.set(0.5, 0.5);
  doorTex.rotation = Math.PI / 2;
  const DWD = DOOR.w - 0.04;
  box(DWD, DOOR.h - 0.03, 0.07, std({ map: doorTex, color: 0xb09080 }), DWD / 2, (DOOR.h - 0.03) / 2, 0, doorPivot);
  for (const y of [0.4, 1.8]) box(DWD - 0.08, 0.07, 0.02, iron, DWD / 2, y, 0.045, doorPivot);
  put(new THREE.SphereGeometry(0.045, 6, 4), std({ color: 0xb08a3a, metalness: 0.8, roughness: 0.4 }), DWD - 0.14, 1.05, 0.07, doorPivot);
  const wreath = put(new THREE.TorusGeometry(0.2, 0.065, 5, 12), needle, DWD / 2, 1.42, 0.09, doorPivot);
  void wreath;
  box(0.16, 0.08, 0.04, std({ color: 0xa51c1e }), DWD / 2, 1.24, 0.13, doorPivot);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.25 + 0.5;
    put(new THREE.SphereGeometry(0.022, 5, 4), hdr(1.6, 0.15, 0.1), DWD / 2 + Math.cos(a) * 0.2, 1.42 + Math.sin(a) * 0.2, 0.14, doorPivot);
  }
  // frame and step
  for (const s of [-1, 1]) box(0.12, DOOR.h + 0.12, 0.1, trim, s * (dw + 0.06), (DOOR.h + 0.12) / 2, FZ1 + 0.03);
  box(DOOR.w + 0.36, 0.14, 0.12, trim, 0, DOOR.h + 0.07, FZ1 + 0.04);
  box(DOOR.w + 0.5, 0.1, 0.6, trim, 0, 0.0, FZ1 + 0.18);

  // lantern beside the door
  const lx = dw + 0.42;
  const ly = 2.0;
  const lz = FZ1 + 0.18;
  box(0.05, 0.05, 0.22, iron, lx, ly + 0.28, FZ1 + 0.09);
  box(0.22, 0.05, 0.22, iron, lx, ly + 0.17, lz);
  box(0.15, 0.24, 0.15, hdr(3.2, 2.0, 0.8), lx, ly, lz);
  box(0.2, 0.04, 0.2, iron, lx, ly - 0.14, lz);
  glow(lx, ly, lz + 0.06, 1.4, 1.2, 0.75, 0.32);
  pool(0.2, FZ1 + 1.0, 3.2, 0.75, 0.45, 0.18);

  // ---------------------------------------------------------------- windows
  const frontWindow = (x, y) => {
    put(new THREE.PlaneGeometry(0.86, 0.96), warm, x, y, FZ1 + 0.006);
    box(0.06, 0.96, 0.05, trim, x, y, FZ1 + 0.03);
    box(0.86, 0.06, 0.05, trim, x, y + 0.1, FZ1 + 0.03);
    box(1.04, 0.1, 0.1, trim, x, y + 0.52, FZ1 + 0.04);
    for (const s of [-1, 1]) {
      box(0.1, 1.06, 0.1, trim, x + s * 0.48, y, FZ1 + 0.04);
      box(0.36, 1.06, 0.05, shutter, x + s * 0.73, y, FZ1 + 0.03);
    }
    box(1.12, 0.07, 0.22, trim, x, y - 0.52, FZ1 + 0.08);
    box(1.08, 0.08, 0.2, snow, x, y - 0.45, FZ1 + 0.09);
    glow(x, y, FZ1 + 0.35, 2.2, 0.5, 0.3, 0.12);
    pool(x, FZ1 + 0.9, 2.4, 0.5, 0.3, 0.12);
  };
  frontWindow(-1.9, 1.55);
  frontWindow(1.9, 1.55);
  for (const z of [1.6, -1.4]) {
    for (const s of [-1, 1]) {
      const w = put(new THREE.PlaneGeometry(0.86, 0.96), warm, s * (SX + 0.006), 1.55, z);
      w.rotation.y = (s * Math.PI) / 2;
      box(0.05, 0.96, 0.06, trim, s * (SX + 0.03), 1.55, z);
      box(0.05, 0.06, 0.86, trim, s * (SX + 0.03), 1.65, z);
      box(0.2, 0.08, 1.08, snow, s * (SX + 0.09), 1.1, z);
      glow(s * (SX + 0.35), 1.55, z, 2.0, 0.45, 0.27, 0.1);
      pool(s * (SX + 0.9), z, 2.2, 0.45, 0.27, 0.1);
    }
  }

  // ---------------------------------------------------------------- the sign, hanging from a beam on the gable
  const signTex = ctex(256, 80, (c, w, h) => {
    c.fillStyle = '#2b180c';
    c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,0.35)';
    for (let y = 20; y < h; y += 20) c.fillRect(0, y, w, 2);
    c.strokeStyle = '#b08a3a';
    c.lineWidth = 4;
    c.strokeRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#ffd98a';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'bold 16px "Courier New", monospace';
    c.fillText('THE', w / 2, 21);
    c.font = 'bold 29px "Courier New", monospace';
    c.fillText('FROZEN ANTLER', w / 2, 51);
  });
  const signY = 4.18;
  box(2.7, 0.1, 0.1, trim, 0, signY, FZ1 + 0.3);
  for (const s of [-1, 1]) box(0.08, 0.08, 0.3, trim, s * 1.2, signY, FZ1 + 0.15);
  const sign = new THREE.Group();
  sign.position.set(0, signY, FZ1 + 0.3);
  g.add(sign);
  for (const s of [-1, 1]) box(0.025, 0.2, 0.025, iron, s * 0.95, -0.11, 0, sign);
  const boardMat = new THREE.MeshBasicMaterial({ map: signTex });
  boardMat.color.setRGB(1.3, 1.2, 1.05);
  box(2.3, 0.7, 0.06, [trim, trim, trim, trim, boardMat, trim], 0, -0.56, 0, sign);
  box(2.32, 0.06, 0.1, snow, 0, -0.19, 0, sign);
  // a pair of antlers over the beam
  box(0.34, 0.26, 0.06, trim, 0, 4.48, FZ1 + 0.04);
  for (const s of [-1, 1]) {
    const beam = put(new THREE.CylinderGeometry(0.022, 0.034, 0.58, 5), bone, s * 0.33, 4.62, FZ1 + 0.1);
    beam.rotation.z = -s * 0.91;
    const t1 = put(new THREE.CylinderGeometry(0.014, 0.022, 0.24, 4), bone, s * 0.3, 4.76, FZ1 + 0.1);
    t1.rotation.z = s * 0.2;
    const t2 = put(new THREE.CylinderGeometry(0.014, 0.022, 0.2, 4), bone, s * 0.47, 4.86, FZ1 + 0.1);
    t2.rotation.z = s * 0.05;
  }

  // ---------------------------------------------------------------- string lights along the roof
  const bp = [];
  const base = [];
  let nb = 0;
  const addBulb = (x, y, z) => {
    bp.push(x, y, z);
    base.push(...BULB_COLORS[nb++ % BULB_COLORS.length]);
  };
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 13; i++) {
      const t = i / 13;
      const x = s * (run - 0.1) * (1 - t);
      addBulb(x, roofY(x) - 0.15 - 0.07 * Math.sin(Math.PI * ((t * 4) % 1)), FZ1 + 0.36);
    }
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      addBulb(s * (run - 0.06), eaveY - 0.15 - 0.08 * Math.sin(Math.PI * ((t * 5) % 1)), FZ1 + 0.36 - t * (FZ1 - BACK_Z + 0.4));
    }
  }
  const bulbGeo = new THREE.BufferGeometry();
  bulbGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  const bulbCol = new THREE.Float32BufferAttribute(base.slice(), 3);
  bulbGeo.setAttribute('color', bulbCol);
  const pointsMat = (size, opacity) => new THREE.PointsMaterial({
    size, map: glowTex, vertexColors: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const bulbCore = new THREE.Points(bulbGeo, pointsMat(0.12, 1));
  const bulbHalo = new THREE.Points(bulbGeo, pointsMat(0.6, 0.3));
  g.add(bulbCore, bulbHalo);
  const bulbPhase = base.map(() => rnd() * 20);

  // ---------------------------------------------------------------- lamp post
  const px = -8.0;
  const pz = 12.2;
  put(new THREE.CylinderGeometry(0.05, 0.08, 3.0, 6), iron, px, 1.5, pz);
  put(new THREE.CylinderGeometry(0.14, 0.18, 0.25, 6), iron, px, 0.12, pz);
  box(0.2, 0.28, 0.2, hdr(3.2, 2.0, 0.9), px, 3.14, pz);
  box(0.26, 0.04, 0.26, iron, px, 2.98, pz);
  const hood = put(new THREE.ConeGeometry(0.25, 0.18, 4), iron, px, 3.37, pz);
  hood.rotation.y = Math.PI / 4;
  put(new THREE.ConeGeometry(0.2, 0.1, 4), snow, px, 3.47, pz).rotation.y = Math.PI / 4;
  box(0.06, 0.4, 0.06, std({ color: 0xa51c1e }), px, 2.55, pz + 0.07);
  glow(px, 3.14, pz, 2.4, 1.2, 0.75, 0.32);
  pool(px, pz, 5, 0.6, 0.38, 0.16);

  // ---------------------------------------------------------------- snowman by the path
  const SMX = -4.4;
  const SMZ = 12.4;
  const sm = (r, y) => put(new THREE.SphereGeometry(r, 10, 7), snow, SMX, y, SMZ);
  sm(0.42, 0.36);
  sm(0.3, 0.95);
  sm(0.2, 1.36);
  const coal = std({ color: 0x0a0a0a });
  for (const s of [-1, 1]) box(0.04, 0.04, 0.03, coal, SMX + s * 0.07, 1.42, SMZ + 0.18);
  for (const y of [0.85, 1.0, 1.15]) box(0.05, 0.05, 0.03, coal, SMX, y, SMZ + 0.3 - Math.abs(y - 1) * 0.3);
  const nose = put(new THREE.ConeGeometry(0.035, 0.18, 5), std({ color: 0xd8601a }), SMX, 1.36, SMZ + 0.26);
  nose.rotation.x = Math.PI / 2;
  const scarf = put(new THREE.TorusGeometry(0.2, 0.05, 4, 10), std({ color: 0xa51c1e }), SMX, 1.2, SMZ);
  scarf.rotation.x = Math.PI / 2;
  put(new THREE.CylinderGeometry(0.13, 0.13, 0.22, 8), coal, SMX, 1.62, SMZ);
  put(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 8), coal, SMX, 1.52, SMZ);

  // ---------------------------------------------------------------- pines
  const pine = (x, z, h) => {
    put(new THREE.CylinderGeometry(0.06 * h / 3, 0.1 * h / 3, h * 0.25, 5), bark, x, h * 0.12, z);
    for (let k = 0; k < 3; k++) {
      const r = h * (0.32 - k * 0.075);
      const ch = h * 0.42;
      const y = h * (0.32 + k * 0.22);
      const spin = rnd() * 3;
      put(new THREE.ConeGeometry(r, ch, 7), needle, x, y, z).rotation.y = spin;
      put(new THREE.ConeGeometry(r * 0.72, ch * 0.5, 7), snow, x, y + ch * 0.27, z).rotation.y = spin;
    }
  };
  [
    [-5.0, 3.2, 4.2], [-6.6, 6.4, 3.4], [-4.6, -0.8, 5.0], [-8.2, 1.2, 4.6], [-7.6, 9.8, 3.0],
    [5.0, 2.4, 4.4], [6.7, 6.2, 3.2], [7.6, -1.0, 5.0], [4.8, -3.0, 4.0], [8.8, 9.4, 3.6],
    [-2.4, -6.5, 5.5], [1.8, -7.2, 6.0], [-6.0, -5.0, 5.0], [6.0, -6.0, 5.2], [-10.5, -2, 6], [11, 2, 5.5],
  ].forEach(([x, z, h]) => pine(x, z, h));

  // ---------------------------------------------------------------- ground
  const ground = put(new THREE.PlaneGeometry(64, 64), std({
    color: 0xc4d0ec, emissive: 0x0e1424, roughness: 1, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
  }), 0, -0.02, 0);
  ground.rotation.x = -Math.PI / 2;
  const path = put(new THREE.PlaneGeometry(1.5, 10), std({
    color: 0x7d88a6, emissive: 0x0a0e18, roughness: 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }), 0, -0.02, FZ1 + 5);
  path.rotation.x = -Math.PI / 2;
  const drift = (x, z, sx, sy, sz) => put(new THREE.SphereGeometry(1, 10, 6), snow, x, 0, z).scale.set(sx, sy, sz);
  drift(-2.1, FZ1 + 0.2, 0.9, 0.35, 0.45);
  drift(2.2, FZ1 + 0.2, 0.8, 0.3, 0.4);
  drift(SX + 0.2, 2.0, 0.45, 0.3, 1.8);
  drift(-SX - 0.2, 0.5, 0.45, 0.35, 2.2);
  drift(px, pz, 0.6, 0.2, 0.6);
  drift(-4.2, 7.0, 1.4, 0.45, 1.0);
  drift(SMX, SMZ, 0.8, 0.22, 0.8);
  drift(4.4, 8.6, 1.6, 0.5, 1.1);

  // ---------------------------------------------------------------- sky, moon and stars (they follow the camera)
  const sky = new THREE.Group();
  g.add(sky);
  const domeGeo = new THREE.SphereGeometry(24, 16, 10);
  const dp = domeGeo.attributes.position;
  const dc = [];
  for (let i = 0; i < dp.count; i++) {
    const k = Math.pow(clamp(dp.getY(i) / 24, 0, 1), 0.55);
    dc.push(lerp(0.05, 0.004, k), lerp(0.065, 0.007, k), lerp(0.13, 0.026, k));
  }
  domeGeo.setAttribute('color', new THREE.Float32BufferAttribute(dc, 3));
  const dome = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -10;
  sky.add(dome);
  const sp = [];
  for (let i = 0; i < 220; i++) {
    const a = rnd() * Math.PI * 2;
    const y = 0.12 + rnd() * 0.88;
    const r = Math.sqrt(1 - y * y);
    sp.push(Math.cos(a) * r * 22, y * 22, Math.sin(a) * r * 22);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  const starMat = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false });
  starMat.color.setRGB(1.3, 1.35, 1.6);
  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -9;
  sky.add(stars);
  const moonPos = new THREE.Vector3(-14.1, 6.6, -14.1);
  const moon = put(new THREE.CircleGeometry(1.1, 20), hdr(2.0, 2.1, 2.4), moonPos.x, moonPos.y, moonPos.z, sky);
  moon.lookAt(0, 0, 0);
  moon.renderOrder = -9;
  moon.material.depthWrite = false;
  glow(moonPos.x, moonPos.y, moonPos.z, 9, 0.22, 0.28, 0.42, sky);

  // ---------------------------------------------------------------- falling snow
  const FLAKES = 700;
  const fp = new Float32Array(FLAKES * 3);
  const fx = new Float32Array(FLAKES * 3);   // base x, fall speed, phase
  for (let i = 0; i < FLAKES; i++) {
    const x = -11 + rnd() * 22;
    let z = -6 + rnd() * 25;
    if (Math.abs(x) < 3.7 && z < FZ1 + 0.4) z = FZ1 + 0.4 + rnd() * (19 - FZ1 - 0.4);
    fx[i * 3] = x;
    fx[i * 3 + 1] = 0.45 + rnd() * 0.7;
    fx[i * 3 + 2] = rnd() * 20;
    fp[i * 3] = x;
    fp[i * 3 + 1] = rnd() * 9;
    fp[i * 3 + 2] = z;
  }
  const flakeGeo = new THREE.BufferGeometry();
  flakeGeo.setAttribute('position', new THREE.BufferAttribute(fp, 3));
  const flakeMat = new THREE.PointsMaterial({ size: 0.07, map: glowTex, transparent: true, opacity: 0.9, depthWrite: false });
  flakeMat.color.setRGB(1.5, 1.6, 1.9);
  const flakes = new THREE.Points(flakeGeo, flakeMat);
  flakes.frustumCulled = false;
  g.add(flakes);

  mergeMeshes(g);

  // Lights stay in the scene the whole time (so no shader is rebuilt), and go dark indoors.
  const doorLight = new THREE.PointLight(0xffb060, 0, 6, 1.6);
  doorLight.position.set(lx, ly, lz + 0.4);
  const postLight = new THREE.PointLight(0xffc27a, 0, 8, 1.5);
  postLight.position.set(px, 2.95, pz);
  scene.add(doorLight, postLight);

  function update(t, dt, camera) {
    if (!g.visible) return;
    sky.position.copy(camera.position);
    for (let i = 0; i < FLAKES; i++) {
      let y = fp[i * 3 + 1] - fx[i * 3 + 1] * dt;
      if (y < 0) y += 9;
      fp[i * 3 + 1] = y;
      fp[i * 3] = fx[i * 3] + Math.sin(t * 0.6 + fx[i * 3 + 2]) * 0.35;
    }
    flakeGeo.attributes.position.needsUpdate = true;
    for (let i = 0; i < nb; i++) {
      const k = 0.65 + 0.35 * Math.max(0, Math.sin(t * 1.7 + bulbPhase[i]));
      bulbCol.array[i * 3] = base[i * 3] * k;
      bulbCol.array[i * 3 + 1] = base[i * 3 + 1] * k;
      bulbCol.array[i * 3 + 2] = base[i * 3 + 2] * k;
    }
    bulbCol.needsUpdate = true;
    sign.rotation.x = wobble(t * 0.6, 31) * 0.06;
  }

  return {
    group: g,
    update,
    // 0 = shut, 1 = wide open
    setDoor(k) {
      doorPivot.rotation.y = DOOR_OPEN * clamp(Number(k) || 0, 0, 1);
    },
    // 1 = the outdoor lights on, 0 = off (indoors they would light the room through the wall)
    setLevel(k) {
      const v = clamp(Number(k) || 0, 0, 1);
      doorLight.intensity = 7 * v;
      postLight.intensity = 6 * v;
    },
  };
}
