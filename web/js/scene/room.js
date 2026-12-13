// The back room of the tavern: walls, table, hanging lamp, window, fireplace,
// Christmas bulbs, a scrawny tree, and every light in the place.
import * as THREE from 'three';
import { TABLE_Y, TABLE_R, mulberry, wobble, lerp, clamp, mergeMeshes } from './util.js';
import {
  woodTexture, stoneTexture, feltTexture, frostTexture, skyTexture, glowTexture, clockTexture,
} from './textures.js';

const HALF_W = 2.7;
const BACK_Z = -3.0;
export const FRONT_Z = 4.2;
const CEIL_Y = 3.0;
export const DOOR = { w: 1.2, h: 2.25 };   // the front door, behind the camera, centred on x = 0

export function createRoom(scene) {
  const g = new THREE.Group();
  scene.add(g);
  const rnd = mulberry(1225);
  const glowTex = glowTexture();

  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, ...o });
  const hdr = (r, gr, b) => {
    const m = new THREE.MeshBasicMaterial({ fog: false });
    m.color.setRGB(r, gr, b);
    return m;
  };
  const put = (geo, mat, x, y, z, parent = g, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (w, h, d, mat, x, y, z, parent = g) => put(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent);

  // ---------------------------------------------------------------- shell
  const wallMat = std({ map: woodTexture(3, [54, 36, 24], 6, [3, 2]), color: 0x9a8f86 });
  const floorMat = std({ map: woodTexture(9, [44, 30, 20], 5, [3, 4]), color: 0x8a8078 });
  const darkWood = std({ map: woodTexture(5, [40, 25, 15], 3, [1, 1]), roughness: 0.7 });
  const beamMat = std({ color: 0x1a110b });

  const floor = put(new THREE.PlaneGeometry(HALF_W * 2, FRONT_Z - BACK_Z), floorMat, 0, 0, (FRONT_Z + BACK_Z) / 2, g, false);
  floor.rotation.x = -Math.PI / 2;
  const back = put(new THREE.PlaneGeometry(HALF_W * 2, CEIL_Y), wallMat, 0, CEIL_Y / 2, BACK_Z, g, false);
  const left = put(new THREE.PlaneGeometry(FRONT_Z - BACK_Z, CEIL_Y), wallMat, -HALF_W, CEIL_Y / 2, (FRONT_Z + BACK_Z) / 2, g, false);
  left.rotation.y = Math.PI / 2;
  const right = put(new THREE.PlaneGeometry(FRONT_Z - BACK_Z, CEIL_Y), wallMat, HALF_W, CEIL_Y / 2, (FRONT_Z + BACK_Z) / 2, g, false);
  right.rotation.y = -Math.PI / 2;
  // the front wall, with the opening the intro camera walks in through
  const sideW = HALF_W - DOOR.w / 2;
  for (const s of [-1, 1]) {
    put(new THREE.PlaneGeometry(sideW, CEIL_Y), wallMat, s * (HALF_W - sideW / 2), CEIL_Y / 2, FRONT_Z, g, false).rotation.y = Math.PI;
  }
  put(new THREE.PlaneGeometry(DOOR.w, CEIL_Y - DOOR.h), wallMat, 0, DOOR.h + (CEIL_Y - DOOR.h) / 2, FRONT_Z, g, false).rotation.y = Math.PI;
  const ceil = put(new THREE.PlaneGeometry(HALF_W * 2, FRONT_Z - BACK_Z), beamMat, 0, CEIL_Y, (FRONT_Z + BACK_Z) / 2, g, false);
  ceil.rotation.x = Math.PI / 2;
  void back;

  // rails and beams give the walls some relief
  box(HALF_W * 2, 0.09, 0.06, beamMat, 0, 1.02, BACK_Z + 0.03);
  box(HALF_W * 2, 0.16, 0.05, beamMat, 0, 0.08, BACK_Z + 0.03);
  box(0.06, 0.09, 4, beamMat, -HALF_W + 0.03, 1.02, -1);
  box(0.06, 0.09, 4, beamMat, HALF_W - 0.03, 1.02, -1);
  for (const z of [-2.2, -0.6, 1.0]) box(HALF_W * 2, 0.2, 0.2, beamMat, 0, CEIL_Y - 0.1, z);
  for (const x of [-HALF_W + 0.1, HALF_W - 0.1]) box(0.2, CEIL_Y, 0.2, beamMat, x, CEIL_Y / 2, BACK_Z + 0.1);

  // ---------------------------------------------------------------- table
  const feltMat = std({ map: feltTexture(), roughness: 1 });
  const top = put(new THREE.CylinderGeometry(TABLE_R, TABLE_R, 0.05, 48), [darkWood, feltMat, darkWood], 0, TABLE_Y - 0.025, 0);
  top.castShadow = true;
  const rimMat = std({ color: 0x3a2314, roughness: 0.55 });
  const rim = put(new THREE.TorusGeometry(TABLE_R + 0.055, 0.062, 8, 48), rimMat, 0, TABLE_Y - 0.012, 0);
  rim.rotation.x = Math.PI / 2;
  put(new THREE.CylinderGeometry(TABLE_R + 0.05, TABLE_R - 0.04, 0.16, 32, 1, true), darkWood, 0, TABLE_Y - 0.13, 0);
  put(new THREE.CylinderGeometry(0.16, 0.24, 0.72, 10), darkWood, 0, 0.38, 0);
  put(new THREE.CylinderGeometry(0.55, 0.62, 0.07, 12), darkWood, 0, 0.035, 0);
  // brass studs on the rim
  const studMat = std({ color: 0xb08a3a, metalness: 0.8, roughness: 0.4 });
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    put(new THREE.SphereGeometry(0.014, 6, 4), studMat, Math.cos(a) * (TABLE_R + 0.11), TABLE_Y - 0.01, Math.sin(a) * (TABLE_R + 0.11), g, false);
  }

  // ---------------------------------------------------------------- hanging lamp
  const lamp = new THREE.Group();
  lamp.position.set(0, CEIL_Y + 0.34, 0);
  g.add(lamp);
  put(new THREE.CylinderGeometry(0.008, 0.008, 0.84, 5), std({ color: 0x0c0a08 }), 0, -0.42, 0, lamp, false);
  const shadeGeo = new THREE.CylinderGeometry(0.07, 0.36, 0.22, 14, 1, true);
  put(shadeGeo, std({ color: 0x15382a, roughness: 0.45, metalness: 0.3, side: THREE.FrontSide }), 0, -0.93, 0, lamp, false);
  const shadeIn = hdr(1.9, 1.35, 0.7);
  shadeIn.side = THREE.BackSide;
  put(shadeGeo, shadeIn, 0, -0.93, 0, lamp, false);
  put(new THREE.CylinderGeometry(0.045, 0.075, 0.07, 8), std({ color: 0x8a6a2a, metalness: 0.7, roughness: 0.4 }), 0, -0.8, 0, lamp, false);
  const bulbMat = hdr(7, 5, 2.6);
  put(new THREE.SphereGeometry(0.05, 8, 6), bulbMat, 0, -0.97, 0, lamp, false);
  const bulbGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(1.6, 1.1, 0.5), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
  }));
  bulbGlow.scale.set(0.7, 0.7, 1);
  bulbGlow.position.set(0, -0.99, 0);
  lamp.add(bulbGlow);

  const spot = new THREE.SpotLight(0xffd29a, 34, 7.5, 1.2, 0.75, 1.6);
  spot.position.set(0, -0.96, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.camera.near = 0.25;
  spot.shadow.camera.far = 6;
  spot.shadow.bias = -0.002;
  spot.shadow.normalBias = 0.02;
  lamp.add(spot);
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, -3.6, 0);
  lamp.add(spotTarget);
  spot.target = spotTarget;

  // the visible cone of light, and dust drifting in it
  const coneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uColor: { value: new THREE.Color(1.0, 0.8, 0.5) }, uStrength: { value: 0.085 } },
    vertexShader: /* glsl */ `
      varying float vH; varying vec3 vN; varying vec3 vV;
      void main() {
        vH = uv.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uStrength;
      varying float vH; varying vec3 vN; varying vec3 vV;
      void main() {
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float a = uStrength * (0.25 + 0.75 * vH) * edge * smoothstep(0.0, 0.12, vH);
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.75, 1.55, 28, 1, true), coneMat);
  cone.position.set(0, -0.97 - 0.775, 0);
  lamp.add(cone);

  const DUST = 110;
  const dustBase = new Float32Array(DUST * 4);
  const dustPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) {
    const h = 0.15 + rnd() * 1.35;
    const a = rnd() * Math.PI * 2;
    const rr = Math.sqrt(rnd()) * h * 1.15;
    dustBase[i * 4] = Math.cos(a) * rr;
    dustBase[i * 4 + 1] = -0.97 - h;
    dustBase[i * 4 + 2] = Math.sin(a) * rr;
    dustBase[i * 4 + 3] = rnd() * 100;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    size: 0.022, map: glowTex, color: new THREE.Color(1.5, 1.2, 0.8), transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  dust.frustumCulled = false;
  lamp.add(dust);

  // ---------------------------------------------------------------- window (back wall, left)
  const WX = -2.0, WY = 1.95, WW = 1.05, WH = 1.45;
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTexture(), fog: false });
  put(new THREE.PlaneGeometry(WW, WH), skyMat, WX, WY, BACK_Z + 0.012, g, false);
  const SNOW = 130;
  const snowPos = new Float32Array(SNOW * 3);
  const snowVel = new Float32Array(SNOW * 2);
  for (let i = 0; i < SNOW; i++) {
    snowPos[i * 3] = WX + (rnd() - 0.5) * WW;
    snowPos[i * 3 + 1] = WY + (rnd() - 0.5) * WH;
    snowPos[i * 3 + 2] = BACK_Z + 0.02 + rnd() * 0.01;
    snowVel[i * 2] = 0.18 + rnd() * 0.32;
    snowVel[i * 2 + 1] = rnd() * 10;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    size: 0.05, map: glowTex, color: new THREE.Color(1.7, 1.8, 2.1), transparent: true, opacity: 0.95,
    depthWrite: false, fog: false,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  g.add(snow);
  const frostMat = new THREE.MeshBasicMaterial({ map: frostTexture(), transparent: true, depthWrite: false, fog: false });
  put(new THREE.PlaneGeometry(WW, WH), frostMat, WX, WY, BACK_Z + 0.04, g, false);
  const frameMat = std({ color: 0x1c120b });
  box(WW + 0.2, 0.1, 0.1, frameMat, WX, WY + WH / 2 + 0.05, BACK_Z + 0.06);
  box(WW + 0.3, 0.07, 0.2, frameMat, WX, WY - WH / 2 - 0.035, BACK_Z + 0.1);
  box(0.1, WH + 0.1, 0.1, frameMat, WX - WW / 2 - 0.05, WY, BACK_Z + 0.06);
  box(0.1, WH + 0.1, 0.1, frameMat, WX + WW / 2 + 0.05, WY, BACK_Z + 0.06);
  box(0.05, WH, 0.06, frameMat, WX, WY, BACK_Z + 0.06);
  box(WW, 0.05, 0.06, frameMat, WX, WY + 0.12, BACK_Z + 0.06);
  // snow piled on the sill
  const sillSnow = put(new THREE.SphereGeometry(0.42, 8, 5), hdr(0.55, 0.65, 0.9), WX, WY - WH / 2 + 0.01, BACK_Z + 0.07, g, false);
  sillSnow.scale.set(1.25, 0.12, 0.12);

  const windowLight = new THREE.PointLight(0x5f86d8, 5, 7, 1.7);
  windowLight.position.set(WX, WY, BACK_Z + 0.6);
  g.add(windowLight);

  // ---------------------------------------------------------------- fireplace (back wall, right)
  const FX = 0;
  const stone = std({ map: stoneTexture([2, 1]), color: 0xb0a89c });
  const stoneTall = std({ map: stoneTexture([2, 2]), color: 0x9c948a });
  box(2.9, 0.58, 0.75, stone, FX, 0.29, BACK_Z + 0.375);
  box(0.34, 0.95, 0.5, stone, FX - 1.28, 1.055, BACK_Z + 0.25);
  box(0.34, 0.95, 0.5, stone, FX + 1.28, 1.055, BACK_Z + 0.25);
  box(2.9, 0.3, 0.5, stone, FX, 1.68, BACK_Z + 0.25);
  box(3.06, 0.07, 0.64, darkWood, FX, 1.865, BACK_Z + 0.32);
  box(2.5, CEIL_Y - 1.9, 0.4, stoneTall, FX, 1.9 + (CEIL_Y - 1.9) / 2, BACK_Z + 0.2);
  box(2.24, 0.95, 0.04, std({ color: 0x1a0d07 }), FX, 1.055, BACK_Z + 0.03);
  const char = std({ color: 0x0d0806 });
  const log1 = put(new THREE.CylinderGeometry(0.07, 0.075, 1.9, 6), char, FX, 0.67, BACK_Z + 0.3);
  log1.rotation.z = Math.PI / 2;
  const log2 = put(new THREE.CylinderGeometry(0.06, 0.07, 0.6, 6), char, FX - 0.05, 0.73, BACK_Z + 0.2);
  log2.rotation.set(0.2, 0.5, Math.PI / 2);
  const embers = [];
  for (let i = 0; i < 26; i++) {
    const m = hdr(3, 0.8, 0.1);
    const e = put(new THREE.IcosahedronGeometry(0.04 + rnd() * 0.05, 0), m, FX + (rnd() - 0.5) * 2.05, 0.61 + rnd() * 0.06, BACK_Z + 0.22 + rnd() * 0.3, g, false);
    e.scale.y = 0.6;
    embers.push({ m, phase: rnd() * 10, speed: 0.6 + rnd() * 1.6 });
  }
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.0, 0.15), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const flames = [];
  for (let i = 0; i < 2; i++) {
    const f = put(new THREE.ConeGeometry(0.06, 0.24, 5), flameMat, FX - 0.9 + i * 1.8, 0.78, BACK_Z + 0.27, g, false);
    f.userData.keep = true;
    flames.push(f);
  }
  const fireLight = new THREE.PointLight(0xff5a1e, 9, 6.5, 1.7);
  fireLight.position.set(FX, 0.95, BACK_Z + 0.8);
  g.add(fireLight);

  // stockings on the mantel
  const sock = (x, color) => {
    const m = std({ color, roughness: 1 });
    const white = std({ color: 0xd8d2c4, roughness: 1 });
    box(0.11, 0.26, 0.035, m, x, 1.67, BACK_Z + 0.66);
    box(0.19, 0.1, 0.035, m, x + 0.04, 1.54, BACK_Z + 0.66);
    box(0.13, 0.07, 0.045, white, x, 1.8, BACK_Z + 0.66);
  };
  sock(FX - 1.2, 0x8c1a1c);
  sock(FX - 0.88, 0x1f5c30);
  sock(FX + 0.86, 0x1f5c30);
  sock(FX + 1.2, 0x8c1a1c);
  // a candle stub on the mantel
  box(0.05, 0.1, 0.05, std({ color: 0xcfc6a8 }), FX + 1.38, 1.95, BACK_Z + 0.4);
  const candle = put(new THREE.SphereGeometry(0.018, 5, 4), hdr(4, 2.4, 0.8), FX + 1.38, 2.025, BACK_Z + 0.4, g, false);

  // ---------------------------------------------------------------- clock (behind the far seat)
  const clock = new THREE.Group();
  clock.position.set(2.0, 2.05, BACK_Z + 0.05);
  g.add(clock);
  const clockTex = clockTexture();
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.26, 20), std({ map: clockTex, emissive: 0xffffff, emissiveMap: clockTex, emissiveIntensity: 0.16 }));
  clock.add(face);
  const crim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.035, 6, 20), std({ color: 0x20140c }));
  clock.add(crim);
  const handMat = std({ color: 0x0a0806 });
  const hourHand = new THREE.Group();
  const minHand = new THREE.Group();
  hourHand.position.z = minHand.position.z = 0.012;
  const hh = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.14, 0.008), handMat);
  hh.position.y = 0.06;
  hourHand.add(hh);
  const mh = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.21, 0.008), handMat);
  mh.position.y = 0.095;
  minHand.add(mh);
  clock.add(hourHand, minHand);
  // a short pendulum case under it
  box(0.16, 0.3, 0.06, std({ color: 0x20140c }), 2.0, 1.63, BACK_Z + 0.04);

  // ---------------------------------------------------------------- string of bulbs
  const anchors = [
    [-2.66, 2.78, BACK_Z + 0.07], [-1.28, 2.84, BACK_Z + 0.07], [-1.26, 2.74, BACK_Z + 0.44],
    [1.26, 2.74, BACK_Z + 0.44], [1.28, 2.84, BACK_Z + 0.07], [2.66, 2.78, BACK_Z + 0.07],
  ];
  const sags = [0.22, 0.02, 0.3, 0.02, 0.22];
  const pts = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i], b = anchors[i + 1];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.max(2, Math.round(len / 0.12));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push(new THREE.Vector3(lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sags[i] * 4 * t * (1 - t), lerp(a[2], b[2], t)));
    }
  }
  pts.push(new THREE.Vector3(...anchors[anchors.length - 1]));
  const wire = new THREE.CatmullRomCurve3(pts);
  put(new THREE.TubeGeometry(wire, 90, 0.006, 4), std({ color: 0x0b140d }), 0, 0, 0, g, false);
  const BULB_COLORS = [[3.2, 0.35, 0.2], [0.3, 2.6, 0.5], [0.35, 0.9, 3.4], [3.0, 1.7, 0.2], [3.0, 0.4, 1.8]];
  const bulbs = [];
  const bulbGeo = new THREE.SphereGeometry(0.034, 6, 5);
  const NB = 26;
  for (let i = 0; i < NB; i++) {
    const p = wire.getPointAt((i + 0.5) / NB);
    const col = BULB_COLORS[i % BULB_COLORS.length];
    const dead = i % 9 === 4;
    const m = hdr(col[0], col[1], col[2]);
    const b = put(bulbGeo, m, p.x, p.y - 0.045, p.z + 0.01, g, false);
    b.scale.y = 1.35;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: new THREE.Color(col[0] * 0.35, col[1] * 0.35, col[2] * 0.35), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
    }));
    halo.scale.set(0.3, 0.3, 1);
    halo.position.copy(b.position);
    g.add(halo);
    bulbs.push({ m, halo, col, dead, flicker: i % 7 === 2 || i % 11 === 6, phase: rnd() * 20, level: 1 });
  }
  const bulbLightA = new THREE.PointLight(0xff7a55, 0.9, 4.5, 1.8);
  bulbLightA.position.set(-1.6, 2.45, BACK_Z + 0.5);
  const bulbLightB = new THREE.PointLight(0x66e0a0, 0.7, 4.5, 1.8);
  bulbLightB.position.set(1.6, 2.45, BACK_Z + 0.5);
  g.add(bulbLightA, bulbLightB);

  // ---------------------------------------------------------------- scrawny tree (back left corner)
  const tree = new THREE.Group();
  tree.position.set(2.2, 0, -2.3);
  tree.rotation.z = 0.04;
  g.add(tree);
  put(new THREE.CylinderGeometry(0.17, 0.13, 0.24, 8), std({ color: 0x4a2a1c }), 0, 0.12, 0, tree);
  put(new THREE.CylinderGeometry(0.018, 0.035, 1.75, 5), std({ color: 0x22150d }), 0, 1.05, 0, tree);
  const needle = std({ color: 0x143520, flatShading: true });
  const tiers = [[0.5, 0.42, 0.62], [0.42, 0.4, 0.9], [0.34, 0.38, 1.17], [0.25, 0.36, 1.43], [0.15, 0.34, 1.7]];
  tiers.forEach(([r, h, y], i) => {
    const c = put(new THREE.ConeGeometry(r, h, 5), needle, (rnd() - 0.5) * 0.05, y, (rnd() - 0.5) * 0.05, tree);
    c.rotation.set((rnd() - 0.5) * 0.18, rnd() * 3, (rnd() - 0.5) * 0.18);
    c.scale.set(0.8 + rnd() * 0.35, 1, 0.8 + rnd() * 0.35);
    void i;
  });
  const baubles = [[1.6, 0.2, 0.15], [1.4, 1.0, 0.2], [0.2, 0.5, 1.6], [1.6, 0.2, 0.15], [1.4, 1.0, 0.2], [0.3, 1.2, 0.4]];
  baubles.forEach((c, i) => {
    const a = i * 2.2;
    const y = 0.55 + i * 0.2;
    const r = 0.42 - i * 0.055;
    put(new THREE.SphereGeometry(0.038, 6, 5), hdr(c[0] * 0.7, c[1] * 0.7, c[2] * 0.7), Math.cos(a) * r, y, Math.sin(a) * r * 0.6 + 0.12, tree, false);
  });
  const star = put(new THREE.OctahedronGeometry(0.075, 0), hdr(2.4, 1.7, 0.4), 0.03, 1.93, 0, tree, false);
  star.rotation.z = 0.5;
  // two sad presents
  box(0.3, 0.2, 0.26, std({ color: 0x7a1518 }), 1.78, 0.1, -2.05);
  box(0.31, 0.04, 0.05, std({ color: 0xb08a3a }), 1.78, 0.2, -2.05);
  box(0.2, 0.26, 0.2, std({ color: 0x1b4a2a }), 2.3, 0.13, -1.8);
  box(0.05, 0.27, 0.21, std({ color: 0xc9c2b0 }), 2.3, 0.13, -1.8);

  // ---------------------------------------------------------------- shelves and bottles (left wall)
  for (const y of [1.42, 1.9]) box(0.24, 0.04, 1.5, darkWood, -HALF_W + 0.13, y, -1.95);
  const glass = [0x1d4a2c, 0x4a2c12, 0x16303c, 0x3c1616];
  for (let i = 0; i < 11; i++) {
    const y = i < 6 ? 1.44 : 1.92;
    const z = -2.6 + (i % 6) * 0.25 + (i < 6 ? 0 : 0.1);
    const h = 0.2 + rnd() * 0.12;
    const m = std({ color: glass[i % 4], roughness: 0.2, metalness: 0.1 });
    put(new THREE.CylinderGeometry(0.042, 0.042, h, 7), m, -HALF_W + 0.14, y + h / 2, z, g, false);
    put(new THREE.CylinderGeometry(0.015, 0.02, 0.09, 6), m, -HALF_W + 0.14, y + h + 0.04, z, g, false);
  }
  // a wreath on the right wall
  const wreath = put(new THREE.TorusGeometry(0.26, 0.08, 5, 12), std({ color: 0x143520, flatShading: true }), HALF_W - 0.1, 1.85, -1.75);
  wreath.rotation.y = Math.PI / 2;
  box(0.04, 0.1, 0.22, std({ color: 0x9c1a1c }), HALF_W - 0.17, 1.6, -1.75);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3 + 0.4;
    put(new THREE.SphereGeometry(0.022, 5, 4), hdr(1.6, 0.15, 0.1), HALF_W - 0.19, 1.85 + Math.sin(a) * 0.26, -1.75 + Math.cos(a) * 0.26, g, false);
  }
  // a door on the right wall, and a barrel in the left corner by the camera side
  box(0.06, 2.1, 0.95, std({ map: woodTexture(12, [36, 22, 14], 4, [1, 1]) }), HALF_W - 0.04, 1.05, -0.35);
  box(0.05, 0.05, 0.05, studMat, HALF_W - 0.09, 1.0, -0.02);
  const barrel = put(new THREE.CylinderGeometry(0.3, 0.27, 0.85, 10), darkWood, -2.25, 0.425, -0.9);
  void barrel;

  // ---------------------------------------------------------------- fill lights
  const hemi = new THREE.HemisphereLight(0x23365e, 0x0a0705, 0.8);
  g.add(hemi);
  const moon = new THREE.DirectionalLight(0x3d5fa0, 0.55);
  moon.position.set(-2.5, 3, -4.5);
  g.add(moon);
  // light bounced back up off the felt, so faces are lit from below
  const bounce = new THREE.PointLight(0xe6dcae, 2.6, 4.6, 1.5);
  bounce.position.set(0, TABLE_Y + 0.22, 0);
  g.add(bounce);

  // an ember-coloured rim on whoever sits across the table, so their outline reads
  const rimLight = new THREE.SpotLight(0xff6428, 16, 5, 0.6, 0.9, 1.4);
  rimLight.position.set(0, 2.85, -2.75);
  const rimTarget = new THREE.Object3D();
  rimTarget.position.set(0, 1.55, -1.75);
  g.add(rimLight, rimTarget);
  rimLight.target = rimTarget;

  const faceLight = new THREE.SpotLight(0xffc88e, 11, 4.5, 0.6, 1, 1.4);
  faceLight.position.set(0, 1.0, 0.35);
  const faceTarget = new THREE.Object3D();
  faceTarget.position.set(0, 2.05, -1.9);
  g.add(faceLight, faceTarget);
  faceLight.target = faceTarget;

  mergeMeshes(g);
  mergeMeshes(tree);
  mergeMeshes(lamp);

  // ---------------------------------------------------------------- behaviour
  const swing = { x: 0, z: 0, vx: 0, vz: 0 };
  let dawn = 0;
  const nightSky = new THREE.Color(0.2, 0.3, 0.62);
  const dawnSky = new THREE.Color(2.3, 1.25, 0.75);
  const nightLight = new THREE.Color(0x5f86d8);
  const dawnLight = new THREE.Color(0xffa868);
  const tmpC = new THREE.Color();

  function applyDawn() {
    const t = dawn;
    skyMat.color.copy(nightSky).lerp(dawnSky, t);
    windowLight.color.copy(nightLight).lerp(dawnLight, t);
    windowLight.intensity = lerp(5, 22, t);
    frostMat.color.setRGB(lerp(0.7, 1.5, t), lerp(0.8, 1.2, t), lerp(1.0, 1.0, t));
    hemi.intensity = lerp(0.8, 1.3, t);
    tmpC.setRGB(lerp(0.137, 0.5, t), lerp(0.21, 0.36, t), lerp(0.37, 0.34, t));
    hemi.color.copy(tmpC);
    moon.intensity = lerp(0.55, 0.25, t);
    const hours = t * 7;
    hourHand.rotation.z = -(hours / 12) * Math.PI * 2;
    minHand.rotation.z = -(hours % 1) * Math.PI * 2;
    if (scene.fog) scene.fog.color.setRGB(lerp(0.012, 0.06, t), lerp(0.014, 0.04, t), lerp(0.022, 0.035, t));
  }
  applyDawn();

  function update(t, dt) {
    // lamp: a damped pendulum with a tiny draught pushing it
    const w2 = 9.5, c = 0.5;
    swing.vx += (-w2 * swing.x - c * swing.vx + wobble(t * 0.5, 1) * 0.02) * dt;
    swing.vz += (-w2 * swing.z - c * swing.vz + wobble(t * 0.43, 2) * 0.02) * dt;
    swing.x = clamp(swing.x + swing.vx * dt, -0.5, 0.5);
    swing.z = clamp(swing.z + swing.vz * dt, -0.5, 0.5);
    lamp.rotation.z = swing.x;
    lamp.rotation.x = swing.z;
    const hum = 1 + wobble(t * 9, 3) * 0.02 + (Math.sin(t * 0.37) > 0.995 ? -0.25 : 0);
    spot.intensity = 34 * hum;
    bulbMat.color.setRGB(7 * hum, 5 * hum, 2.6 * hum);

    for (let i = 0; i < DUST; i++) {
      const ph = dustBase[i * 4 + 3];
      dustPos[i * 3] = dustBase[i * 4] + Math.sin(t * 0.21 + ph) * 0.08;
      dustPos[i * 3 + 1] = dustBase[i * 4 + 1] + Math.sin(t * 0.13 + ph * 1.7) * 0.07;
      dustPos[i * 3 + 2] = dustBase[i * 4 + 2] + Math.cos(t * 0.17 + ph * 0.6) * 0.08;
    }
    dustGeo.attributes.position.needsUpdate = true;

    for (let i = 0; i < SNOW; i++) {
      let y = snowPos[i * 3 + 1] - snowVel[i * 2] * dt;
      let x = snowPos[i * 3] + Math.sin(t * 0.8 + snowVel[i * 2 + 1]) * 0.05 * dt + 0.03 * dt;
      if (y < WY - WH / 2) y += WH;
      if (x > WX + WW / 2) x -= WW;
      snowPos[i * 3] = x;
      snowPos[i * 3 + 1] = y;
    }
    snowGeo.attributes.position.needsUpdate = true;

    const fl = 0.75 + wobble(t * 3.1, 5) * 0.2 + wobble(t * 11, 6) * 0.08;
    fireLight.intensity = 9 * fl * lerp(1, 0.6, dawn);
    for (const e of embers) {
      const k = 0.55 + 0.45 * Math.sin(t * e.speed + e.phase);
      e.m.color.setRGB(3.2 * k + 0.4, 0.7 * k * k + 0.05, 0.08 * k);
    }
    flames.forEach((f, i) => {
      const k = 0.5 + 0.5 * wobble(t * 6 + i * 3, 8 + i);
      f.scale.set(0.8 + k * 0.4, 0.4 + k * 0.9, 0.8 + k * 0.4);
      f.position.y = 0.72 + f.scale.y * 0.12;
    });
    candle.scale.setScalar(1 + wobble(t * 8, 9) * 0.25);

    for (const b of bulbs) {
      let target = 1;
      if (b.dead) target = 0.03;
      else if (b.flicker) target = Math.sin(t * 2.3 + b.phase) + wobble(t * 13, b.phase) * 0.6 > 0.15 ? 1 : 0.08;
      b.level += (target - b.level) * Math.min(1, dt * 30);
      b.m.color.setRGB(b.col[0] * b.level, b.col[1] * b.level, b.col[2] * b.level);
      b.halo.material.opacity = b.level;
    }
  }

  return {
    group: g,
    update,
    spot,
    bounce,
    setDawn(t) {
      dawn = clamp(Number(t) || 0, 0, 1);
      applyDawn();
    },
    kickLamp(x, z) {
      swing.vx += x;
      swing.vz += z;
    },
    coneMat,
  };
}
