// All In landing page: the join code, the lit-up name, and sections that fade in as they are reached.
import { qr } from '/landing/qr.js';

const root = document.documentElement;
root.classList.add('js');
const still = window.matchMedia('(prefers-reduced-motion: reduce)');

// ---- the address and its QR code: always this site's own /play ----
const playUrl = location.origin + '/play';
const link = document.getElementById('play-url');
if (link) link.textContent = playUrl.replace(/^https?:\/\//, '');

export function paintQr(canvas, text, cssSize = 264) {
  const { size, dark } = qr(text);
  const quiet = 4;
  const cells = size + quiet * 2;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const scale = Math.max(2, Math.floor((cssSize * ratio) / cells));   // whole pixels per module, so edges stay sharp
  canvas.width = canvas.height = cells * scale;
  canvas.style.width = `${(cells * scale) / ratio}px`;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f1e9d2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b0907';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (dark[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
  }
}

const code = document.getElementById('qr');
if (code) {
  try {
    paintQr(code, playUrl);
    code.setAttribute('aria-label', `QR code for ${playUrl}`);
  } catch (err) {
    code.parentElement.hidden = true;       // the address is still printed underneath
    console.warn('QR code not drawn:', err.message);
  }
}
const note = document.getElementById('local-note');
if (note && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) note.hidden = false;

// ---- sections fade in once ----
const hidden = new Set(document.querySelectorAll('.reveal'));
function show() {
  const line = window.innerHeight * 0.92;
  for (const el of hidden) {
    if (still.matches || el.getBoundingClientRect().top < line) {   // reached, or already scrolled past
      el.classList.add('in');
      hidden.delete(el);
    }
  }
  if (!hidden.size) {
    window.removeEventListener('scroll', show);
    window.removeEventListener('resize', show);
    clearInterval(watch);
  }
}
window.addEventListener('scroll', show, { passive: true });
window.addEventListener('resize', show);
window.addEventListener('load', show);
const watch = setInterval(show, 500);     // a jump to an anchor, or a browser that is slow to report scrolling
show();

// ---- ALL IN as a board of small lamps ----
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
};
const COLS = 62, ROWS = 16;                 // two lamps per letter pixel, one empty row above and below

function lampsFor(word) {
  const lamps = [];
  let col = 0;
  for (const letter of word) {
    if (letter === ' ') { col += 2; continue; }
    FONT[letter].forEach((line, row) => [...line].forEach((on, i) => {
      if (on !== '1') return;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        lamps.push({ c: (col + i) * 2 + dx, r: row * 2 + dy + 1, phase: Math.random() * Math.PI * 2 });
      }
    }));
    col += 6;
  }
  return lamps;
}

function lightWordmark(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const lamps = lampsFor('ALL IN');
  const pointer = { x: -9999, y: -9999 };
  let width = 0, onScreen = true, frame = 0, last = 0;
  root.classList.add('dots');

  function fit() {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = box.width;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round((width * ROWS / COLS) * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(performance.now());
  }

  function draw(now) {
    const t = now / 1000;
    const cell = width / COLS;
    const side = Math.max(1.5, cell * 0.68);
    const pad = (cell - side) / 2;
    ctx.clearRect(0, 0, width, width);
    for (const lamp of lamps) {
      const x = lamp.c * cell + pad, y = lamp.r * cell + pad;
      const wave = still.matches ? 0.6 : 0.5 + 0.5 * Math.sin(lamp.c * 0.2 + lamp.r * 0.25 - t * 1.7);
      let gold = still.matches ? 0 : Math.pow(Math.max(0, Math.sin(t * 0.8 + lamp.phase)), 18);
      gold = Math.min(1, gold + Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / 90));
      const r = 150 + 82 * wave, g = 36 + 44 * wave, b = 26 + 30 * wave;
      ctx.fillStyle = `rgb(${Math.round(r + (255 - r) * gold)},${Math.round(g + (214 - g) * gold)},${Math.round(b + (110 - b) * gold)})`;
      ctx.fillRect(x, y, side, side);
    }
  }

  function tick(now) {
    frame = 0;
    if (!onScreen || document.hidden || still.matches) return;
    if (now - last > 33) { last = now; draw(now); }
    frame = requestAnimationFrame(tick);
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };

  if ('ResizeObserver' in window) new ResizeObserver(fit).observe(canvas); else window.addEventListener('resize', fit);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; wake(); }).observe(canvas);
  }
  document.addEventListener('visibilitychange', wake);
  still.addEventListener?.('change', () => { draw(performance.now()); wake(); });
  canvas.closest('.hero').addEventListener('pointermove', (event) => {
    const box = canvas.getBoundingClientRect();
    pointer.x = event.clientX - box.left;
    pointer.y = event.clientY - box.top;
  });
  fit();
  wake();
}

const mark = document.querySelector('.wordmark canvas');
if (mark) lightWordmark(mark);

// -- Tonight's table: poll the live board every 3 seconds ---------------------------------
const KEY_COLOR = { sleigh: '#e0483a', naughty_list: '#e3b341', reindeer_stable: '#c07a34', wrap_line: '#4fa862', chimney_map: '#5b93e0', cookie_oven: '#e58bbd' };
const rowsEl = document.getElementById('board-rows');
const countEl = document.getElementById('board-count');
let lastSeen = new Map();
function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = text; return node; }
async function pollBoard() {
  try {
    const response = await fetch('/api/board', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    const live = data.rows.filter((row) => row.live).length;
    countEl.textContent = data.players
      ? `${data.players} ${data.players === 1 ? 'player' : 'players'} tonight${live ? ` · ${live} at the table now` : ''}`
      : 'Waiting for the first player.';
    const seen = new Map();
    rowsEl.replaceChildren(...data.rows.map((row, index) => {
      const item = el('li');
      const name = el('span', 'nm', row.name);
      if (row.live) name.append(el('small', '', `hand ${row.hand}/${row.hands}`));
      const keys = el('span', 'ks');
      if (row.keys.length) for (const key of row.keys) { const dot = el('i'); dot.style.setProperty('--k', KEY_COLOR[key] || '#fff'); dot.title = key.replace('_', ' '); keys.append(dot); }
      else keys.append(el('em', '', 'no keys'));
      item.append(el('span', 'rank', String(index + 1)), name, keys, el('span', 'cn', String(row.coins)));
      const sig = `${row.keys.length}:${row.coins}`;
      seen.set(row.id, sig);
      if (lastSeen.size && lastSeen.get(row.id) !== sig) item.classList.add('fresh');
      return item;
    }));
    lastSeen = seen;
  } catch (error) { /* the board is optional */ }
}
pollBoard();
setInterval(pollBoard, 3000);
