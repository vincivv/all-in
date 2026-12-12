// Things on the table: cards, chocolate coins, the dealer button and the six enchanted keys.
import * as THREE from 'three';
import {
  TABLE_Y, SEAT_DIRS, seatRight, tablePoint, seatYaw, ease, lerp, clamp, damp, hash3, mergeMeshes,
} from './util.js';
import { cardFaceTexture, cardBackTexture, buttonTexture, glowTexture } from './textures.js';

export const CARD_W = 0.19;
export const CARD_H = 0.27;
const CARD_T = 0.004;
const HOLE_OUT = [0.9, 0.92, 0.9, 0.92];
const BET_OUT = [0.6, 0.66, 0.6, 0.66];
const STACK_OUT = 0.8;
const STACK_SIDE = 0.34;
const BOARD_Z = 0.2;
const BOARD_STEP = 0.2;
export const POT_POS = new THREE.Vector3(0, TABLE_Y, -0.22);
const DECK_POS = new THREE.Vector3(0.36, TABLE_Y, -0.62);

const validCode = (c) => typeof c === 'string' && /^[2-9TJQKA][shdc]$/i.test(c);
const normCode = (c) => c[0].toUpperCase() + c[1].toLowerCase();

// ------------------------------------------------------------------ cards
export class Cards {
  constructor(parent, tweens) {
    this.parent = parent;
    this.tw = tweens;
    // one draw group each for the face, the back and the four edges
    this.geo = new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H);
    const src = Array.from(this.geo.index.array);
    const face = (n) => src.slice(n * 6, n * 6 + 6);
    this.geo.setIndex([...face(2), ...face(3), ...face(0), ...face(1), ...face(4), ...face(5)]);
    this.geo.clearGroups();
    this.geo.addGroup(0, 6, 0);
    this.geo.addGroup(6, 6, 1);
    this.geo.addGroup(12, 24, 2);
    const back = cardBackTexture();
    this.edge = new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.9 });
    this.back = new THREE.MeshStandardMaterial({ map: back, roughness: 0.8, emissive: 0xffffff, emissiveMap: back, emissiveIntensity: 0.14 });
    this.faces = new Map();
    this.hole = [null, null, null, null];
    this.board = [];
    this.leaving = new Set(); // cards on their way back to the deck
    this.uid = 0;
    const deckGeo = new THREE.BoxGeometry(CARD_W, 0.05, CARD_H);
    const dsrc = Array.from(deckGeo.index.array);
    const dface = (n) => dsrc.slice(n * 6, n * 6 + 6);
    deckGeo.setIndex([...dface(2), ...dface(3), ...dface(0), ...dface(1), ...dface(4), ...dface(5)]);
    deckGeo.clearGroups();
    deckGeo.addGroup(0, 6, 0);
    deckGeo.addGroup(6, 30, 1);
    this.deck = new THREE.Mesh(deckGeo, [this.back, this.edge]);
    this.deck.position.copy(DECK_POS).y += 0.025;
    this.deck.rotation.y = 0.35;
    this.deck.castShadow = true;
    this.deck.receiveShadow = true;
    parent.add(this.deck);
    this.deckTop = DECK_POS.clone();
    this.deckTop.y += 0.056;
  }

  face(code) {
    if (!validCode(code)) return this.edge;
    const key = normCode(code);
    let m = this.faces.get(key);
    if (!m) {
      const tex = cardFaceTexture(key);
      m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.24 });
      this.faces.set(key, m);
    }
    return m;
  }

  make(code) {
    const mesh = new THREE.Mesh(this.geo, [this.face(code), this.back, this.edge]);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.position.copy(this.deckTop);
    mesh.rotation.set(0, this.deck.rotation.y, Math.PI);
    this.parent.add(mesh);
    return { mesh, code: validCode(code) ? normCode(code) : null, id: ++this.uid, dead: false };
  }

  setCode(card, code) {
    if (!validCode(code)) return;
    card.code = normCode(code);
    card.mesh.material[0] = this.face(code);
  }

  kill(card) {
    if (!card || card.dead) return;
    card.dead = true;
    this.leaving.delete(card);
    this.tw.cancel('card' + card.id);
    this.parent.remove(card.mesh);
  }

  fly(card, pos, yaw, faceUp, o = {}) {
    if (!card || card.dead) return;
    let from = null;
    const toZ = faceUp ? 0 : Math.PI;
    this.tw.add({
      key: 'card' + card.id, dur: o.dur ?? 0.42, delay: o.delay ?? 0, ease: o.ease ?? ease.out,
      update: (k) => {
        const m = card.mesh;
        if (!from) {
          let dy = (yaw - m.rotation.y) % (Math.PI * 2);
          if (dy > Math.PI) dy -= Math.PI * 2;
          if (dy < -Math.PI) dy += Math.PI * 2;
          from = { p: m.position.clone(), yaw: m.rotation.y, dy, z: m.rotation.z, s: m.scale.x };
        }
        m.position.lerpVectors(from.p, pos, k);
        m.position.y += Math.sin(Math.PI * k) * (o.arc ?? 0.1);
        m.rotation.y = from.yaw + from.dy * k;
        m.rotation.z = lerp(from.z, toZ, ease.inOut(clamp((k - 0.15) / 0.7, 0, 1)));
        const s = lerp(from.s, o.scale ?? 1, k);
        m.scale.set(s, 1, s);
      },
      done: () => {
        if (o.remove) this.kill(card);
      },
    });
  }

  toDeck(card, delay = 0) {
    if (!card || card.dead) return;
    this.leaving.add(card);
    this.fly(card, this.deckTop, this.deck.rotation.y, false, { dur: 0.45, delay, arc: 0.05, remove: true, ease: ease.inOut });
  }

  holeSpot(si, i, lift = 0) {
    return tablePoint(si, HOLE_OUT[si], (i ? 1 : -1) * 0.105, 0.004 + i * 0.003 + lift);
  }

  dealHole(si, cards) {
    const old = this.hole[si];
    if (old) old.forEach((c) => this.kill(c));
    const codes = Array.isArray(cards) && cards.length ? cards.slice(0, 2) : [null, null];
    while (codes.length < 2) codes.push(null);
    const yaw = seatYaw(si);
    this.hole[si] = codes.map((code, i) => {
      const c = this.make(code);
      this.fly(c, this.holeSpot(si, i), yaw + (i ? -0.1 : 0.1), validCode(code), { delay: i * 0.15, dur: 0.45, arc: 0.14 });
      return c;
    });
  }

  revealHole(si, cards) {
    let hs = this.hole[si];
    if (!hs || !hs.length) {
      hs = [0, 1].map((i) => {
        const c = this.make(null);
        c.mesh.position.copy(this.holeSpot(si, i));
        c.mesh.rotation.set(0, seatYaw(si), Math.PI);
        return c;
      });
      this.hole[si] = hs;
    }
    const codes = Array.isArray(cards) ? cards : [];
    const centre = tablePoint(si, HOLE_OUT[si] - (si === 0 ? 0 : 0.05), 0, 0.006);
    hs.forEach((c, i) => {
      if (codes[i]) this.setCode(c, codes[i]);
      // turned to face the camera side so the viewer can read them
      const pos = centre.clone();
      pos.x += (i ? 1 : -1) * 0.118;
      pos.y += i * 0.003;
      this.fly(c, pos, i ? -0.06 : 0.06, true, { delay: i * 0.14, dur: 0.55, arc: 0.15, scale: si === 0 ? 1 : 1.12 });
    });
  }

  foldHole(si) {
    const hs = this.hole[si];
    this.hole[si] = null;
    if (hs) hs.forEach((c, i) => this.toDeck(c, i * 0.07));
  }

  setBoard(cards) {
    const codes = (Array.isArray(cards) ? cards : []).filter(validCode).map(normCode).slice(0, 5);
    const cur = this.board.map((c) => c.code);
    const prefix = cur.length <= codes.length && cur.every((c, i) => c === codes[i]);
    if (!prefix) {
      this.board.forEach((c, i) => this.toDeck(c, i * 0.04));
      this.board = [];
    }
    const first = this.board.length;
    for (let i = first; i < codes.length; i++) {
      const c = this.make(codes[i]);
      const pos = new THREE.Vector3((i - 2) * BOARD_STEP, TABLE_Y + 0.004 + i * 0.0005, BOARD_Z);
      this.fly(c, pos, (hash3(i, c.id, 3) - 0.5) * 0.08, true, { delay: (i - first) * 0.17 + (prefix ? 0 : 0.25), dur: 0.5, arc: 0.16 });
      this.board.push(c);
    }
  }

  clear() {
    let n = 0;
    for (let s = 0; s < 4; s++) {
      const hs = this.hole[s];
      if (hs) hs.forEach((c) => this.toDeck(c, n++ * 0.03));
      this.hole[s] = null;
    }
    this.board.forEach((c) => this.toDeck(c, n++ * 0.03));
    this.board = [];
  }

  reset() {
    for (let s = 0; s < 4; s++) {
      const hs = this.hole[s];
      if (hs) hs.forEach((c) => this.kill(c));
      this.hole[s] = null;
    }
    this.board.forEach((c) => this.kill(c));
    this.board = [];
    for (const c of [...this.leaving]) this.kill(c);
  }
}

// ------------------------------------------------------------------ coins
const COIN_R = 0.045;
const COIN_H = 0.0145;
const MAX_COINS = 1100;
const COLS = [[0, 0], [1, 0], [0.5, 0.87], [-0.5, 0.87], [-1, 0], [-0.5, -0.87], [0.5, -0.87], [1.5, 0.87], [2, 0], [1.5, -0.87]];

function shownCount(n) {
  n = Math.max(0, Math.round(Number(n) || 0));
  return n <= 60 ? n : Math.min(100, 60 + Math.round(Math.sqrt(n - 60) * 3));
}

export class Coins {
  constructor(parent) {
    const geo = new THREE.CylinderGeometry(COIN_R, COIN_R, COIN_H * 0.92, 10);
    const mat = new THREE.MeshStandardMaterial({ color: 0xe2a828, metalness: 0.35, roughness: 0.38, emissive: 0x5a3400, emissiveIntensity: 0.55 });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_COINS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    parent.add(this.mesh);
    this.piles = new Map();
    this.flying = [];
    this.now = 0;
    this.jolt = 0;
    this.lastCleared = [];
    for (let s = 0; s < 4; s++) {
      this.piles.set('stack' + s, { pos: tablePoint(s, STACK_OUT, STACK_SIDE), style: 'stack', per: 10, coins: [], seed: s * 3.1 });
      this.piles.set('bet' + s, { pos: tablePoint(s, BET_OUT[s], 0), style: 'stack', per: 5, coins: [], seed: s * 5.3 + 1 });
    }
    this.piles.set('pot', { pos: POT_POS.clone(), style: 'heap', per: 16, coins: [], seed: 9.7 });
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.v = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
  }

  spot(pile, i, out, rot) {
    if (pile.style === 'heap') {
      const layer = Math.floor(i / pile.per);
      const j = i % pile.per;
      const a = j * 2.39996 + layer * 0.9 + pile.seed;
      const r = 0.05 * Math.sqrt(j + 0.2) * Math.max(0.45, 1 - layer * 0.13);
      out.set(pile.pos.x + Math.cos(a) * r, pile.pos.y + COIN_H * 0.5 + layer * COIN_H + j * 0.0016, pile.pos.z + Math.sin(a) * r);
      rot.set((hash3(i, 1, pile.seed) - 0.5) * 0.22, hash3(i, 2, pile.seed) * 6, (hash3(i, 3, pile.seed) - 0.5) * 0.22);
    } else {
      const col = Math.floor(i / pile.per) % COLS.length;
      const h = i % pile.per;
      out.set(
        pile.pos.x + COLS[col][0] * 0.1 + (hash3(i, 4, pile.seed) - 0.5) * 0.008,
        pile.pos.y + COIN_H * 0.5 + h * COIN_H,
        pile.pos.z + COLS[col][1] * 0.1 + (hash3(i, 5, pile.seed) - 0.5) * 0.008,
      );
      rot.set(0, hash3(i, 6, pile.seed) * 6, 0);
    }
  }

  top(name, out) {
    const p = this.piles.get(name);
    if (!p) return out.copy(POT_POS);
    return out.set(p.pos.x, p.pos.y + Math.min(p.coins.length, p.per) * COIN_H + 0.03, p.pos.z);
  }

  set(name, n, from) {
    const p = this.piles.get(name);
    if (!p) return;
    const want = shownCount(n);
    let k = 0;
    while (p.coins.length < want) {
      p.coins.push({ from: from ? from.clone() : null, t0: this.now + k * 0.03, dur: from ? 0.38 : 0.2 });
      k++;
    }
    if (p.coins.length > want) p.coins.length = want;
  }

  count(name) {
    const p = this.piles.get(name);
    return p ? p.coins.length : 0;
  }

  setStack(s, n) {
    this.set('stack' + s, n, null);
  }

  setBet(s, n) {
    const had = this.count('bet' + s);
    const want = shownCount(n);
    if (want === 0 && had > 0) this.lastCleared.push({ pos: this.piles.get('bet' + s).pos.clone(), t: this.now });
    this.set('bet' + s, n, this.top('stack' + s, new THREE.Vector3()));
  }

  setPot(n) {
    this.lastCleared = this.lastCleared.filter((c) => this.now - c.t < 0.6);
    const p = this.piles.get('pot');
    const want = shownCount(n);
    let k = 0;
    while (p.coins.length < want) {
      const src = this.lastCleared.length ? this.lastCleared[k % this.lastCleared.length].pos : null;
      p.coins.push({ from: src ? src.clone().setY(TABLE_Y + 0.04) : null, t0: this.now + k * 0.02, dur: src ? 0.42 : 0.2 });
      k++;
    }
    if (p.coins.length > want) p.coins.length = want;
  }

  collectPot(seats) {
    const p = this.piles.get('pot');
    if (!seats.length || !p.coins.length) {
      p.coins.length = 0;
      return;
    }
    const rot = this.e;
    p.coins.forEach((c, i) => {
      const from = new THREE.Vector3();
      this.spot(p, i, from, rot);
      const s = seats[i % seats.length];
      const to = this.top('stack' + s, new THREE.Vector3());
      to.x += (hash3(i, 7, 1) - 0.5) * 0.08;
      to.z += (hash3(i, 8, 1) - 0.5) * 0.08;
      this.flying.push({ from, to, t0: this.now + 0.25 + i * 0.022, dur: 0.6, spin: hash3(i, 9, 1) * 6 });
    });
    p.coins.length = 0;
  }

  clearBets() {
    for (let s = 0; s < 4; s++) this.set('bet' + s, 0);
  }

  reset() {
    for (const p of this.piles.values()) p.coins.length = 0;
    this.flying.length = 0;
  }

  hop(strength = 1) {
    this.jolt = Math.max(this.jolt, strength);
  }

  update(t, dt) {
    this.now = t;
    this.jolt = Math.max(0, this.jolt - dt * 3.2);
    const hopY = this.jolt > 0 ? Math.abs(Math.sin((1 - this.jolt) * 9)) * this.jolt * 0.035 : 0;
    let n = 0;
    const v = this.v, e = this.e, q = this.q, m4 = this.m4;
    for (const p of this.piles.values()) {
      for (let i = 0; i < p.coins.length && n < MAX_COINS; i++) {
        const c = p.coins[i];
        if (t < c.t0) continue;
        this.spot(p, i, v, e);
        const k = clamp((t - c.t0) / c.dur, 0, 1);
        if (k < 1) {
          const kk = ease.out(k);
          if (c.from) {
            v.x = lerp(c.from.x, v.x, kk);
            v.z = lerp(c.from.z, v.z, kk);
            v.y = lerp(c.from.y, v.y, kk) + Math.sin(Math.PI * k) * 0.1;
            e.x += (1 - kk) * 2;
          } else {
            v.y += (1 - kk) * 0.12;
          }
        }
        v.y += hopY * (0.5 + hash3(i, 10, p.seed));
        q.setFromEuler(e);
        m4.compose(v, q, this.one);
        this.mesh.setMatrixAt(n++, m4);
      }
    }
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      const k = (t - f.t0) / f.dur;
      if (k >= 1) {
        this.flying.splice(i, 1);
        continue;
      }
      if (n >= MAX_COINS) continue;
      const kk = k <= 0 ? 0 : ease.inOut(k);
      v.lerpVectors(f.from, f.to, kk);
      v.y += Math.sin(Math.PI * Math.max(0, k)) * 0.16;
      e.set(kk * 5 + f.spin, f.spin, 0);
      q.setFromEuler(e);
      m4.compose(v, q, this.one);
      this.mesh.setMatrixAt(n++, m4);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ dealer button
export class Button {
  constructor(parent, tweens) {
    this.tw = tweens;
    const tex = buttonTexture();
    const side = new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.7 });
    const top = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.2 });
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.016, 14), [side, top, side]);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  spot(s) {
    return tablePoint(s, 0.74, -0.3, 0.009);
  }

  set(s) {
    if (s == null || s < 0) {
      this.mesh.visible = false;
      this.tw.cancel('button');
      return;
    }
    const to = this.spot(s);
    if (!this.mesh.visible) {
      this.mesh.visible = true;
      this.mesh.position.copy(to);
      return;
    }
    const from = this.mesh.position.clone();
    this.tw.add({
      key: 'button', dur: 0.6, ease: ease.inOut,
      update: (k) => {
        this.mesh.position.lerpVectors(from, to, k);
        this.mesh.position.y += Math.sin(Math.PI * k) * 0.05;
        this.mesh.rotation.y = k * 4;
      },
    });
  }
}

// ------------------------------------------------------------------ keys
const KEY_COLORS = {
  sleigh: 0xff2a1a,
  naughty_list: 0xffc824,
  reindeer_stable: 0xc87a2a,
  wrap_line: 0x30d658,
  chimney_map: 0x3a8cff,
  cookie_oven: 0xff5fb0,
};
export const KEY_IDS = Object.keys(KEY_COLORS);

function buildKey(hex, style, glowTex) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 1.5, roughness: 0.35, metalness: 0.4, flatShading: true });
  const put = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  put(new THREE.TorusGeometry(0.062, 0.017, 6, 12), 0, 0.115, 0);
  if (style === 0) {
    put(new THREE.BoxGeometry(0.1, 0.014, 0.014), 0, 0.115, 0);
    put(new THREE.BoxGeometry(0.014, 0.1, 0.014), 0, 0.115, 0);
  } else if (style === 1) {
    put(new THREE.TorusGeometry(0.026, 0.01, 5, 8), 0, 0.115, 0);
  } else if (style === 2) {
    put(new THREE.OctahedronGeometry(0.03, 0), 0, 0.115, 0);
  } else if (style === 3) {
    for (let i = 0; i < 3; i++) put(new THREE.IcosahedronGeometry(0.02, 0), Math.sin(i * 2.094) * 0.028, 0.115 + Math.cos(i * 2.094) * 0.028, 0);
  } else if (style === 4) {
    for (let i = 0; i < 3; i++) put(new THREE.BoxGeometry(0.105, 0.011, 0.011), 0, 0.115, 0, 0, 0, (i * Math.PI) / 3);
  } else {
    put(new THREE.ConeGeometry(0.03, 0.05, 4), 0, 0.125, 0);
    put(new THREE.ConeGeometry(0.03, 0.05, 4), 0, 0.105, 0, Math.PI, 0, 0);
  }
  // little crown points on the bow
  for (let i = -1; i <= 1; i++) put(new THREE.ConeGeometry(0.014, 0.04, 4), i * 0.04, 0.195 - Math.abs(i) * 0.02, 0, 0, 0, -i * 0.5);
  put(new THREE.IcosahedronGeometry(0.026, 0), 0, 0.04, 0);
  put(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 6), 0, 0.012, 0);
  put(new THREE.CylinderGeometry(0.013, 0.013, 0.22, 6), 0, -0.07, 0);
  put(new THREE.BoxGeometry(0.055, 0.024, 0.013), 0.034, -0.15, 0);
  put(new THREE.BoxGeometry(0.036 + (style % 3) * 0.008, 0.02, 0.013), 0.026, -0.115, 0);
  if (style % 2) put(new THREE.BoxGeometry(0.02, 0.016, 0.013), 0.02, -0.085, 0);
  put(new THREE.ConeGeometry(0.013, 0.03, 6), 0, -0.195, 0, Math.PI, 0, 0);
  mergeMeshes(g);

  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: hex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false,
  }));
  halo.scale.set(0.62, 0.62, 1);
  g.add(halo);
  const light = new THREE.PointLight(hex, 0.3, 1.2, 2);
  g.add(light);
  g.scale.setScalar(0.85);
  return { group: g, mat, halo, light };
}

export class Keys {
  constructor(parent, tweens) {
    this.parent = parent;
    this.tw = tweens;
    this.glow = glowTexture();
    this.keys = new Map();
    KEY_IDS.forEach((id) => this.ensure(id));
  }

  ensure(id) {
    id = String(id);
    let k = this.keys.get(id);
    if (k) return k;
    let hex = KEY_COLORS[id];
    if (hex == null) {
      let h = 0;
      for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
      hex = new THREE.Color().setHSL(h / 360, 0.9, 0.55).getHex();
    }
    const built = buildKey(hex, this.keys.size % 6, this.glow);
    built.group.visible = false;
    this.parent.add(built.group);
    k = { id, ...built, holder: null, home: new THREE.Vector3(), flying: false, snap: true, phase: this.keys.size * 1.7, boost: 0 };
    this.keys.set(id, k);
    return k;
  }

  // holder is a seat index 0..3, or 'pot'
  slot(holder, i, out) {
    if (holder === 'pot') {
      const a = i * 1.05 + 0.4;
      return out.set(POT_POS.x + Math.cos(a) * 0.2, TABLE_Y + 0.52 + (i % 2) * 0.06, POT_POS.z + Math.sin(a) * 0.14);
    }
    const d = SEAT_DIRS[holder];
    const r = seatRight(holder);
    const sign = holder === 1 ? 1 : -1;
    const a = 0.42 + (i % 3) * 0.15;
    const row = Math.floor(i / 3);
    const R = 1.1;
    return out.set(
      (d.x * Math.cos(a) + r.x * Math.sin(a) * sign) * R,
      TABLE_Y + 0.27 + row * 0.36,
      (d.z * Math.cos(a) + r.z * Math.sin(a) * sign) * R,
    );
  }

  layout() {
    const counts = new Map();
    for (const k of this.keys.values()) {
      if (k.holder == null) continue;
      const i = counts.get(k.holder) || 0;
      counts.set(k.holder, i + 1);
      this.slot(k.holder, i, k.home);
    }
  }

  setAll(assign) {
    // assign: Map keyId -> holder
    for (const k of this.keys.values()) {
      k.holder = null;
      k.flying = false;
      this.tw.cancel('key' + k.id);
    }
    // re-insert in the given order so slots follow the caller's order
    const order = [];
    for (const [id, holder] of assign) {
      const k = this.ensure(id);
      k.holder = holder;
      order.push(k);
    }
    const rest = [...this.keys.values()].filter((k) => !order.includes(k));
    this.keys = new Map([...order, ...rest].map((k) => [k.id, k]));
    this.layout();
    for (const k of this.keys.values()) {
      k.group.visible = k.holder != null;
      k.snap = true;
    }
  }

  move(id, holder) {
    const k = this.ensure(id);
    const wasHidden = k.holder == null;
    // move to the end of the order so it takes the last slot of its new holder
    this.keys.delete(k.id);
    this.keys.set(k.id, k);
    k.holder = holder;
    this.layout();
    k.group.visible = true;
    if (wasHidden) {
      k.group.position.copy(POT_POS).y += 0.5;
    }
    const from = k.group.position.clone();
    k.flying = true;
    const to = k.home;
    this.tw.add({
      key: 'key' + k.id, dur: 1.5, ease: ease.linear,
      update: (kk) => {
        const lift = Math.sin(Math.PI * clamp(kk * 1.1, 0, 1));
        const travel = ease.inOut(clamp((kk - 0.18) / 0.72, 0, 1));
        k.group.position.lerpVectors(from, to, travel);
        k.group.position.y += lift * 0.42;
        k.group.rotation.y += 0.28 * (0.3 + lift);
        k.group.rotation.z = Math.sin(kk * Math.PI * 2) * 0.35 * lift;
        k.boost = lift;
      },
      done: () => {
        k.flying = false;
        k.boost = 1.2;
        k.group.rotation.z = 0;
      },
    });
  }

  reset() {
    this.setAll(new Map());
  }

  update(t, dt) {
    for (const k of this.keys.values()) {
      if (!k.group.visible) continue;
      if (!k.flying) {
        const ty = k.home.y + Math.sin(t * 1.3 + k.phase) * 0.022;
        if (k.snap) {
          k.group.position.set(k.home.x, ty, k.home.z);
          k.snap = false;
        } else {
          k.group.position.x = damp(k.group.position.x, k.home.x, 4, dt);
          k.group.position.z = damp(k.group.position.z, k.home.z, 4, dt);
          k.group.position.y = damp(k.group.position.y, ty, 6, dt);
        }
        k.group.rotation.y += dt * 0.7;
        k.boost = Math.max(0, k.boost - dt * 1.2);
      }
      const pulse = 1 + 0.15 * Math.sin(t * 2.1 + k.phase);
      k.mat.emissiveIntensity = (1.5 + k.boost * 3) * pulse;
      k.halo.material.opacity = clamp(0.5 * pulse + k.boost * 0.5, 0, 1);
      const s = 0.62 * (1 + k.boost * 0.9);
      k.halo.scale.set(s, s, 1);
      k.light.intensity = 0.3 + k.boost * 1.2;
    }
  }
}
