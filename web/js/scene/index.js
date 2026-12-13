// All In: the 3D tavern. createScene(canvas) returns the object the game screen drives.
// Every method is safe to call at any time, in any order, with ids it has never heard of.
import * as THREE from 'three';
import {
  TABLE_Y, SEAT_R, SEAT_DIRS, seatYaw, tablePoint, Tweens, damp, clamp, lerp, wobble, mulberry,
} from './util.js';
import { createPost } from './post.js';
import { createRoom, FRONT_Z } from './room.js';
import { createExterior } from './exterior.js';
import { buildCharacter, Actor } from './characters.js';
import { Cards, Coins, Button, Keys, POT_POS } from './props.js';

const VIEWS = {
  hero: { pos: new THREE.Vector3(0, 1.6, 2.6), look: new THREE.Vector3(0, 1.17, -0.6), fov: 55 },
  elf: { pos: new THREE.Vector3(0.72, 2.3, 3.1), look: new THREE.Vector3(0, 0.98, -0.6), fov: 52 },
};
// The street shot behind the title screen (a closer one for tall phone screens), and the walk in.
const OUTSIDE = {
  wide: { pos: new THREE.Vector3(-3.0, 2.1, 17.7), look: new THREE.Vector3(-4.96, 2.3, 7.9), fov: 50 },   // tavern to the right of the title card
  tall: { pos: new THREE.Vector3(1.5, 1.9, 11.2), look: new THREE.Vector3(0, 2.6, 4.4), fov: 50 },
};
const INTRO_SECONDS = 3.8;
const OUTSIDE_FOG = 0.03;
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
// The game screen lays its own panels over the top strip and the bottom of the frame.
// Shots are composed for the band in between; these are the default panel depths in CSS px
// (override with opts.insets = { top, bottom }).
const INSETS = { top: 100, bottom: 190 };
const BOARD_NEAR_Z = 0.33; // near edge of the community cards
const DEFAULT_SEATS = [
  { id: 0, name: 'You', kind: 'hero' },
  { id: 1, name: 'Yeti', kind: 'yeti' },
  { id: 2, name: 'Krampus', kind: 'krampus' },
  { id: 3, name: 'Dracula', kind: 'dracula' },
];
const QUALITY = {
  high: { height: 340, grain: 0.07, levels: 28 },
  low: { height: 230, grain: 0.1, levels: 16 },
};

export async function createScene(canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  canvas.style.imageRendering = 'pixelated';
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010102);
  scene.fog = new THREE.FogExp2(0x030406, 0.075);
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 30);
  const post = createPost(renderer);
  const room = createRoom(scene);
  const tweens = new Tweens();
  const table = new THREE.Group();
  scene.add(table);
  const cards = new Cards(table, tweens);
  const coins = new Coins(table);
  const button = new Button(table, tweens);
  const keys = new Keys(table, tweens);
  const people = new THREE.Group();
  scene.add(people);
  let ext = null;   // the outside of the tavern; the game runs fine without it
  try {
    ext = createExterior(scene);
  } catch (e) {
    console.warn('[scene] exterior', e);
  }
  const ROOM_FOG = scene.fog.density;

  const activeLight = new THREE.PointLight(0xffe2b0, 0, 1.9, 1.6);
  activeLight.position.set(0, TABLE_Y + 0.6, 0);
  scene.add(activeLight);
  const eyeLight = new THREE.PointLight(0x8fa6d0, 1.6, 9, 1.3);
  scene.add(eyeLight);

  const S = {
    seats: [],
    actors: [null, null, null, null],
    view: 'hero',
    active: -1,
    focus: -1,
    speaker: -1,
    speakUntil: 0,
    quality: QUALITY[opts.quality] ? opts.quality : 'high',
    insets: { top: Number(opts.insets?.top ?? INSETS.top) || 0, bottom: Number(opts.insets?.bottom ?? INSETS.bottom) || 0 },
    cssH: 900,
    disposed: false,
    shake: 0,
    time: 0,
    fps: 60,
  };
  const cam = { pos: VIEWS.hero.pos.clone(), look: VIEWS.hero.look.clone(), fov: VIEWS.hero.fov, snap: true };
  // mode: 'off' (at the table), 'outside' (title screen) or 'flying' (walking in)
  const intro = { mode: 'off', t: 0, curve: null, end: new THREE.Vector3(), look0: new THREE.Vector3(), fov0: 50, resolve: null, promise: null, timer: 0 };
  const rnd = mulberry(77);
  const idle = [0, 1, 2, 3].map(() => ({ until: 0, stare: false }));
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();

  // ------------------------------------------------------------ helpers
  function idx(id) {
    if (id == null || typeof id === 'boolean') return -1;
    for (let i = 0; i < S.seats.length; i++) {
      if (S.seats[i] && S.seats[i].id != null && String(S.seats[i].id) === String(id)) return i;
    }
    const n = Number(id);
    return Number.isInteger(n) && n >= 0 && n < 4 ? n : -1;
  }
  const holder = (id) => {
    const i = idx(id);
    return i >= 0 ? i : 'pot';
  };

  function headPos(i, out) {
    const a = S.actors[i];
    if (a) return a.headWorld(out);
    if (i === 0) return out.copy(VIEWS[S.view].pos);
    return null;
  }

  function onImpact(strength) {
    S.shake = Math.max(S.shake, 0.028 * strength);
    room.kickLamp((rnd() - 0.5) * 0.5 * strength, (rnd() - 0.5) * 0.5 * strength);
    coins.hop(strength);
  }

  function setSeats(list) {
    const seats = Array.isArray(list) ? list : [];
    S.seats = [0, 1, 2, 3].map((i) => {
      const s = seats[i] && typeof seats[i] === 'object' ? seats[i] : {};
      return { id: s.id ?? i, name: s.name ?? '', kind: s.kind ?? DEFAULT_SEATS[i].kind };
    });
    for (let i = 0; i < 4; i++) {
      if (S.actors[i]) people.remove(S.actors[i].rig.root);
      S.actors[i] = null;
      const kind = S.seats[i].kind;
      const rig = buildCharacter(kind);
      if (!rig) continue;
      const d = SEAT_DIRS[i];
      const r = rig.seatR || SEAT_R;
      const pos = new THREE.Vector3(d.x * r, 0, d.z * r);
      if (kind === 'elf' && i === 0) pos.x -= 0.16;
      const actor = new Actor(rig, pos, Math.atan2(-d.x, -d.z), i + 1);
      actor.onImpact = onImpact;
      people.add(rig.root);
      S.actors[i] = actor;
    }
    const nextView = S.seats[0].kind === 'elf' ? 'elf' : 'hero';
    if (nextView !== S.view) cam.snap = true;
    S.view = nextView;
    S.active = -1;
    S.focus = -1;
    S.speaker = -1;
    tweens.cancelPrefix('card');
    cards.reset();
    coins.reset();
    keys.reset();
    button.set(null);
  }

  // ------------------------------------------------------------ per-frame
  function updateLook(t) {
    const speaker = t < S.speakUntil ? S.speaker : -1;
    for (let i = 0; i < 4; i++) {
      const a = S.actors[i];
      if (!a) continue;
      let target = null;
      if (speaker === i && i !== 0) target = headPos(0, v1); // talk to the player
      else if (speaker >= 0 && speaker !== i) target = headPos(speaker, v1);
      else if (S.active >= 0 && S.active !== i) target = headPos(S.active, v1);
      else if (S.active === i) target = v1.copy(tablePoint(i, 0.9, 0, 0.02));
      if (!target) {
        const st = idle[i];
        if (t > st.until) {
          st.stare = rnd() < 0.45;
          st.until = t + 2 + rnd() * 5;
        }
        target = st.stare && i !== 0 ? headPos(0, v1) : v1.copy(POT_POS).setY(TABLE_Y + 0.15);
      }
      a.lookAt = target ? (a._look || (a._look = new THREE.Vector3())).copy(target) : null;
      a.viewer = i === 0 ? null : VIEWS[S.view].pos;
    }
  }

  function fovFor(base) {
    const aspect = camera.aspect;
    if (aspect >= 1.7) return base;
    const half = Math.atan(Math.tan((base * Math.PI) / 360) * (1.7 / Math.max(0.5, aspect)));
    return Math.min(aspect < 0.8 ? 100 : 82, (half * 360) / Math.PI);   // tall phone screens need a wider lens to keep all three in view
  }

  // A close shot of one player: head and shoulders in the free band of the frame,
  // with their hands, chips and a slice of table still in view underneath.
  function focusShot(i, pos, look) {
    const view = VIEWS[S.view];
    const a = S.actors[i];
    if (!a || i === 0) {
      pos.copy(view.pos).lerp(view.look, 0.14);
      look.copy(view.look);
      return fovFor(view.fov) * 0.94;
    }
    a.restHead(v3);
    const topY = v3.y + (a.rig.topAbove ?? 0.45) + 0.05;
    // Stay in the chair: sink back a little, turn to the speaker and narrow the eyes.
    // Aim a little inside of them, so the table stays in the shot.
    const ax = v3.x * 0.8;
    const az = v3.z * 0.8;
    pos.copy(view.pos);
    const me = S.actors[0];
    if (me) {
      const ex = me.seatPos.x - pos.x;
      const ez = me.seatPos.z - pos.z;
      const lx = ax - pos.x;
      const lz = az - pos.z;
      const clear = (ex * lz - ez * lx) / (Math.hypot(lx, lz) || 1);
      if (Math.abs(clear) < 0.5) pos.x = me.seatPos.x - (view.pos.x - me.seatPos.x);
    }
    let dx = ax - pos.x;
    let dz = az - pos.z;
    let dh = Math.hypot(dx, dz) || 1;
    pos.x -= (dx / dh) * 0.3;
    pos.z -= (dz / dh) * 0.3;
    pos.y -= 0.1;
    dx = ax - pos.x;
    dz = az - pos.z;
    dh = Math.hypot(dx, dz) || 1;
    // how far above the eye line the top of the head is, and how far below it the nearest
    // community card is (points off to the side of the aim sit further from the eye line)
    const off = (x, z) => {
      const ex = x - pos.x;
      const ez = z - pos.z;
      return Math.max(0.2, (ex * dx + ez * dz) / dh);
    };
    const up = (topY - pos.y) / off(v3.x, v3.z);
    const down = (pos.y - TABLE_Y) / Math.min(off(-0.4, BOARD_NEAR_Z), off(0, BOARD_NEAR_Z), off(0.4, BOARD_NEAR_Z));
    const h = S.cssH || 900;
    const fT = clamp(S.insets.top / h, 0, 0.3) + 0.02;
    const fB = 1 - clamp(S.insets.bottom / h, 0, 0.45) - 0.025;
    const kT = 1 - 2 * fT;
    const kB = 2 * fB - 1;
    // pitch p and half-angle t with: tan(aT - p) = kT t and tan(p - aB) = kB t
    const span = Math.atan(up) + Math.atan(down);
    let lo = 0.08;
    let hi = 1.4;
    for (let n = 0; n < 20; n++) {
      const t = (lo + hi) / 2;
      if (Math.atan(kT * t) + Math.atan(kB * t) < span) lo = t;
      else hi = t;
    }
    const t = (lo + hi) / 2;
    const pitch = Math.atan(up) - Math.atan(kT * t);
    look.set(ax, pos.y + Math.tan(pitch) * dh, az);
    return clamp((Math.atan(t) * 360) / Math.PI, 26, fovFor(view.fov));
  }

  // ------------------------------------------------------------ intro: outside, then in through the door
  function outsideShot(pos, look) {
    const o = camera.aspect < 0.8 ? OUTSIDE.tall : OUTSIDE.wide;
    pos.copy(o.pos);
    look.copy(o.look);
    pos.x += Math.sin(S.time * 0.11) * 0.3;
    pos.y += Math.sin(S.time * 0.17) * 0.06;
    return fovFor(o.fov);
  }

  function setOutdoors(k) {   // 1 = street lights and thin fog, 0 = indoors
    if (ext) ext.setLevel(k);
    if (scene.fog) scene.fog.density = lerp(ROOM_FOG, OUTSIDE_FOG, k);
  }

  function finishIntro(snap) {
    clearTimeout(intro.timer);
    intro.mode = 'off';
    intro.curve = null;
    if (ext) {
      ext.group.visible = false;
      ext.setDoor(0);
    }
    setOutdoors(0);
    if (snap) cam.snap = true;
    const done = intro.resolve;
    intro.resolve = null;
    intro.promise = null;
    if (done) done();
  }

  function startFlight() {
    const view = VIEWS[S.view];
    const p0 = cam.pos.clone();
    intro.curve = new THREE.CatmullRomCurve3([
      p0,
      new THREE.Vector3(lerp(p0.x, 0, 0.6), lerp(p0.y, 1.6, 0.6), 8.4),
      new THREE.Vector3(0, 1.58, FRONT_Z + 1.8),
      new THREE.Vector3(0, 1.56, FRONT_Z + 0.1),
      new THREE.Vector3(lerp(0, view.pos.x, 0.3), lerp(1.56, view.pos.y, 0.3), lerp(FRONT_Z, view.pos.z, 0.55)),
      view.pos.clone(),
    ], false, 'centripetal');
    intro.end.copy(view.pos);
    intro.look0.copy(cam.look);
    intro.fov0 = cam.fov;
    intro.t = 0;
    intro.mode = 'flying';
  }

  function flightShot(dt, pos, look) {
    intro.t += dt;
    const k = clamp(intro.t / INTRO_SECONDS, 0, 1);
    const u = k * k * k * (k * (k * 6 - 15) + 10);
    const view = VIEWS[S.view];
    intro.curve.getPointAt(u, pos);
    // the seat may have changed hands since the walk began (the elf's view sits higher)
    pos.addScaledVector(v3.copy(view.pos).sub(intro.end), smooth(0.72, 1, k));
    look.copy(intro.look0).lerp(view.look, smooth(0, 0.5, k));
    if (ext) ext.setDoor(1 - Math.pow(1 - clamp((k - 0.08) / 0.4, 0, 1), 3));
    setOutdoors(1 - smooth(0.55, 0.9, k));
    const fov = lerp(intro.fov0, fovFor(view.fov), smooth(0.25, 1, k));
    if (k >= 1) finishIntro(false);
    return fov;
  }

  function updateCamera(t, dt) {
    const view = VIEWS[S.view];
    let fov;
    let direct = false;
    if (intro.mode === 'outside') {
      fov = outsideShot(v1, v2);
      direct = true;
    } else if (intro.mode === 'flying' && intro.curve) {
      fov = flightShot(dt, v1, v2);
      direct = true;
    } else if (S.focus >= 0) {
      fov = focusShot(S.focus, v1, v2);
    } else {
      v1.copy(view.pos);
      v2.copy(view.look);
      fov = fovFor(view.fov);
    }
    const rate = cam.snap || direct ? 1e6 : 2.6;
    cam.snap = false;
    cam.pos.x = damp(cam.pos.x, v1.x, rate, dt);
    cam.pos.y = damp(cam.pos.y, v1.y, rate, dt);
    cam.pos.z = damp(cam.pos.z, v1.z, rate, dt);
    cam.look.x = damp(cam.look.x, v2.x, rate, dt);
    cam.look.y = damp(cam.look.y, v2.y, rate, dt);
    cam.look.z = damp(cam.look.z, v2.z, rate, dt);
    cam.fov = damp(cam.fov, fov, rate, dt);
    S.shake *= Math.exp(-dt * 7);
    camera.position.set(
      cam.pos.x + wobble(t * 0.31, 40) * 0.014 + wobble(t * 61, 41) * S.shake,
      cam.pos.y + wobble(t * 0.37, 42) * 0.009 + wobble(t * 53, 43) * S.shake,
      cam.pos.z + wobble(t * 0.23, 44) * 0.008,
    );
    camera.lookAt(cam.look.x + wobble(t * 0.19, 45) * 0.012, cam.look.y + wobble(t * 0.27, 46) * 0.008, cam.look.z);
    camera.rotation.z += wobble(t * 0.15, 47) * 0.004 + wobble(t * 47, 48) * S.shake * 0.6;
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
    eyeLight.position.copy(camera.position);
  }

  function updateActiveLight(dt) {
    const on = S.active >= 0;
    if (on) {
      const p = tablePoint(S.active, 0.82, 0, 0.5);
      activeLight.position.x = damp(activeLight.position.x, p.x, 5, dt);
      activeLight.position.y = damp(activeLight.position.y, p.y, 5, dt);
      activeLight.position.z = damp(activeLight.position.z, p.z, 5, dt);
    }
    activeLight.intensity = damp(activeLight.intensity, on ? 2.4 : 0, 5, dt);
  }

  function step(dt) {
    S.time += dt;
    const t = S.time;
    tweens.update(dt);
    room.update(t, dt);
    updateLook(t);
    for (const a of S.actors) if (a) a.update(t, dt);
    coins.update(t, dt);
    keys.update(t, dt);
    updateCamera(t, dt);
    if (ext) ext.update(t, dt, camera);
    updateActiveLight(dt);
  }

  let last = performance.now();
  let raf = 0;
  function frame(now) {
    if (S.disposed) return;
    raf = requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    last = now;
    const dt = Math.min(0.25, Math.max(0, raw));
    if (raw > 0) S.fps = lerp(S.fps, 1 / raw, 0.05);
    try {
      step(dt);
      const t = S.time;
      S.calls = renderer.info.render.calls;
      S.tris = renderer.info.render.triangles;
      renderer.info.reset();
      post.render(scene, camera, t);
    } catch (e) {
      if (!frame.warned) console.error('[scene] frame', e);
      frame.warned = true;
    }
  }

  function resize() {
    const w = Math.max(2, canvas.clientWidth || canvas.parentElement?.clientWidth || 640);
    const h = Math.max(2, canvas.clientHeight || canvas.parentElement?.clientHeight || 360);
    const q = QUALITY[S.quality];
    const lh = Math.min(q.height, h);
    const lw = Math.max(2, Math.round((lh * w) / h));
    renderer.setSize(lw, lh, false);
    post.setSize(lw, lh);
    post.uniforms.uGrain.value = q.grain;
    post.uniforms.uLevels.value = q.levels;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    S.cssH = h;
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(canvas.parentElement || canvas);
  }
  const onWin = () => resize();
  window.addEventListener('resize', onWin);

  // ------------------------------------------------------------ public API
  const safe = (name, fn) => (...args) => {
    if (S.disposed) return undefined;
    try {
      return fn(...args);
    } catch (e) {
      console.warn(`[scene] ${name}`, e);
      return undefined;
    }
  };
  const withSeat = (name, fn) => safe(name, (id, ...rest) => {
    const i = idx(id);
    if (i < 0) return undefined;
    return fn(i, ...rest);
  });

  const api = {
    setSeats: safe('setSeats', setSeats),

    dealHole: withSeat('dealHole', (i, cs) => {
      cards.dealHole(i, cs);
      if (S.actors[i]) S.actors[i].fold(false);
    }),
    revealHole: withSeat('revealHole', (i, cs) => cards.revealHole(i, cs)),
    foldHole: withSeat('foldHole', (i) => {
      cards.foldHole(i);
      if (S.actors[i]) S.actors[i].fold(true);
    }),
    setBoard: safe('setBoard', (cs) => cards.setBoard(cs)),
    clearHand: safe('clearHand', () => {
      cards.clear();
      coins.clearBets();
      for (const a of S.actors) if (a) a.fold(false);
    }),

    setStack: withSeat('setStack', (i, n) => coins.setStack(i, n)),
    setBet: withSeat('setBet', (i, n) => coins.setBet(i, n)),
    setPot: safe('setPot', (n) => coins.setPot(n)),
    collectPot: safe('collectPot', (ids) => {
      const list = (Array.isArray(ids) ? ids : [ids]).map(idx).filter((i) => i >= 0);
      coins.collectPot(list);
    }),
    setButton: safe('setButton', (id) => button.set(idx(id))),

    setKeys: safe('setKeys', (map) => {
      const assign = new Map();
      const entries = map instanceof Map ? [...map.entries()] : Object.entries(map && typeof map === 'object' ? map : {});
      for (const [seatId, list] of entries) {
        for (const keyId of Array.isArray(list) ? list : [list]) {
          if (keyId != null) assign.set(String(keyId), holder(seatId));
        }
      }
      keys.setAll(assign);
    }),
    moveKey: safe('moveKey', (keyId, toSeatId) => {
      if (keyId == null) return;
      keys.move(String(keyId), holder(toSeatId));
    }),

    setActive: safe('setActive', (id) => {
      S.active = idx(id);
      S.actors.forEach((a, i) => {
        if (a) a.active = i === S.active;
      });
    }),
    setMood: withSeat('setMood', (i, mood) => {
      const a = S.actors[i];
      if (!a) return;
      const m = mood && typeof mood === 'object' ? mood : { tilt: mood };
      a.setMood(m.tilt);
      a.feeling = m.feeling ?? '';
    }),
    speak: withSeat('speak', (i, ms) => {
      const dur = clamp((Number(ms) || 1500) / 1000, 0.2, 60);
      S.speaker = i;
      S.speakUntil = S.time + dur;
      if (S.actors[i]) S.actors[i].speak(dur * 1000);
    }),
    react: withSeat('react', (i, kind) => {
      if (S.actors[i]) S.actors[i].react(String(kind));
      else if (kind === 'slam' || kind === 'allin') onImpact(kind === 'slam' ? 1 : 0.6);
    }),
    eliminate: withSeat('eliminate', (i) => {
      if (S.actors[i]) S.actors[i].eliminate();
      if (S.active === i) api.setActive(null);
    }),
    focus: safe('focus', (id) => {
      S.focus = idx(id);
    }),
    setDawn: safe('setDawn', (t) => room.setDawn(t)),

    // Park the camera outside the tavern (the title screen). Safe to call any number of times.
    showOutside: safe('showOutside', () => {
      if (!ext) return;
      if (intro.mode === 'flying') finishIntro(true);
      intro.mode = 'outside';
      ext.group.visible = true;
      ext.setDoor(0);
      setOutdoors(1);
      cam.snap = true;
    }),
    // Walk in through the door to the chair. Resolves when the camera is seated; resolves at
    // once if the camera is not outside, if the user prefers reduced motion, or on any error.
    enterTavern() {
      if (S.disposed) return Promise.resolve();
      try {
        if (intro.mode === 'flying' && intro.promise) return intro.promise;
        if (intro.mode !== 'outside') return Promise.resolve();
        const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (still) {
          finishIntro(true);
          return Promise.resolve();
        }
        intro.promise = new Promise((resolve) => { intro.resolve = resolve; });
        const promise = intro.promise;
        startFlight();
        // if frames stop (a hidden tab, a render error), sit down anyway
        intro.timer = setTimeout(() => { if (intro.mode === 'flying') finishIntro(true); }, (INTRO_SECONDS + 2.5) * 1000);
        return promise;
      } catch (e) {
        console.warn('[scene] enterTavern', e);
        try { finishIntro(true); } catch (e2) { /* nothing left to undo */ }
        return Promise.resolve();
      }
    },

    screenPos(id) {
      try {
        const i = idx(id);
        if (i < 0 || S.disposed) return { x: 0, y: 0, visible: false };
        const a = S.actors[i];
        if (a && i !== 0) a.anchorWorld(v1);
        else v1.set(0, TABLE_Y + 0.14, 1.12);
        v1.project(camera);
        // undo the slight lens bend the finishing pass adds
        let cx = v1.x * 0.5;
        let cy = v1.y * 0.5;
        const b = post.uniforms.uBarrel.value;
        for (let k = 0; k < 2; k++) {
          const s = (1 + b * 0.25) / (1 + b * (cx * cx + cy * cy));
          cx = v1.x * 0.5 * s;
          cy = v1.y * 0.5 * s;
        }
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const x = (cx + 0.5) * w;
        const y = (0.5 - cy) * h;
        const visible = v1.z > -1 && v1.z < 1 && x >= 0 && x <= w && y >= 0 && y <= h;
        return { x, y, visible };
      } catch (e) {
        return { x: 0, y: 0, visible: false };
      }
    },

    setQuality: safe('setQuality', (level) => {
      if (!QUALITY[level]) return;
      S.quality = level;
      resize();
    }),
    resize: safe('resize', resize),
    stats: () => ({ fps: Math.round(S.fps), calls: S.calls || 0, triangles: S.tris || 0 }),
    _debug: {
      S, cards, coins, keys, camera, scene, renderer, post, room, tweens,
      // run the clock forward by hand (the test page uses this when the tab is throttled)
      advance(seconds) {
        for (let k = Math.ceil(seconds * 60); k > 0; k--) step(1 / 60);
      },
      // average cost of one full frame in milliseconds, with the GPU flushed
      bench(frames = 60) {
        const gl = renderer.getContext();
        const t0 = performance.now();
        for (let k = 0; k < frames; k++) {
          step(1 / 60);
          post.render(scene, camera, S.time);
          gl.finish();
        }
        return (performance.now() - t0) / frames;
      },
    },

    dispose() {
      if (S.disposed) return;
      S.disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(intro.timer);
      if (intro.resolve) intro.resolve();
      window.removeEventListener('resize', onWin);
      if (ro) ro.disconnect();
      try {
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
          for (const m of mats) {
            for (const key of ['map', 'emissiveMap']) if (m[key]) m[key].dispose();
            m.dispose();
          }
        });
        post.dispose();
        renderer.dispose();
      } catch (e) {
        console.warn('[scene] dispose', e);
      }
    },
  };

  setSeats(Array.isArray(opts.seats) ? opts.seats : DEFAULT_SEATS);
  resize();
  raf = requestAnimationFrame(frame);
  return api;
}
