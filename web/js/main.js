// The screen. The server is the clock: it sends events at the pace they should be seen,
// and this file shows each one as it arrives, on the 3D table and in the HUD.
import { Sound } from './audio.js';
import { Voice } from './voice.js';

const $ = (selector) => document.querySelector(selector);
const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const KEY_COLOR = { sleigh: '#e0483a', naughty_list: '#e3b341', reindeer_stable: '#c07a34', wrap_line: '#4fa862', chimney_map: '#5b93e0', cookie_oven: '#e58bbd' };
const VILLAINS = ['yeti', 'krampus', 'dracula'];
const ACTION_WORDS = { fold: 'folds', check: 'checks', call: 'calls', raise: 'raises', allin: 'ALL IN' };
const PLURAL = { folds: 'fold', checks: 'check', calls: 'call', raises: 'raise' };

const state = {
  mode: 'human', seats: {}, holders: {}, keys: {}, board: [], pot: 0, turn: null, hero: [],
  seed: null, hands: 12, talkTo: 'table', lastStart: null, stack: 24,
};
const sound = new Sound();
const voice = new Voice(sound);
let scene = flatScene();
let socket = null;

// -- small helpers ---------------------------------------------------------------
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function cardNode(code, size = '') {
  if (!code) return make('div', `pcard back ${size}`);
  const node = make('div', `pcard ${size} ${'hd'.includes(code[1]) ? 'red' : ''}`);
  node.append(make('span', 'r', code[0] === 'T' ? '10' : code[0]), make('span', 's', SUIT[code[1]]));
  return node;
}
function keyDot(key) {
  const dot = make('span', 'kdot');
  dot.style.color = KEY_COLOR[key] || '#fff';
  dot.title = state.keys[key] ? state.keys[key].name : key;
  return dot;
}
function nameOf(id) { return id === 'table' ? 'the table' : (state.seats[id] ? state.seats[id].name : id); }
function v(id, singular, plural) { return `${nameOf(id)} ${id === 'hero' && state.mode === 'human' ? plural : singular}`; }
function send(message) { if (socket && socket.readyState === 1) socket.send(JSON.stringify(message)); }

let bannerTimer = null;
function banner(text, small = '', kind = '', ms = 2600) {
  const node = $('#banner');
  node.className = kind; node.textContent = text;
  if (small) node.append(make('small', '', small));
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => node.classList.add('hidden'), ms);
}
let toastTimer = null;
function toast(text, ms = 5000) {
  const node = $('#toast');
  node.textContent = text; node.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add('hidden'), ms);
}
function log(who, text, to) {
  const line = make('li', who || 'sys');
  if (who) {
    line.append(make('b', '', nameOf(who) + (to && to !== 'table' ? ` to ${nameOf(to)}` : '')), `: ${text}`);
  } else line.textContent = text;
  const list = $('#talk-log');
  list.append(line);
  while (list.children.length > 60) list.firstChild.remove();
  list.scrollTop = list.scrollHeight;
}

// -- the 3D scene, or a flat stand-in if it cannot load ------------------------------
function flatScene() {
  const spots = { yeti: [0.22, 0.40], krampus: [0.5, 0.33], dracula: [0.78, 0.40], hero: [0.5, 0.70] };
  return new Proxy({}, {
    get(_, name) {
      if (name === 'then') return undefined;
      if (name === 'screenPos') return (id) => { const [x, y] = spots[id] || [0.5, 0.5]; return { x: innerWidth * x, y: innerHeight * y, visible: true }; };
      return () => {};
    },
  });
}
async function loadScene() {
  try {
    const module = await import('./scene/index.js');
    const insets = isPhone() ? { top: 120, bottom: 170 }
      : { top: Math.round(100 * hudZoom), bottom: Math.round(200 * hudZoom) };
    const made = await module.createScene($('#stage'), { insets });
    return new Proxy(made, {   // a scene error must never stop the game
      get(target, name) {
        const value = target[name];
        if (typeof value !== 'function') return value;
        return (...args) => { try { return value.apply(target, args); } catch (problem) { console.warn('scene.' + String(name), problem); return name === 'screenPos' ? flatScene().screenPos(args[0]) : undefined; } };
      },
    });
  } catch (problem) {
    console.warn('3D scene not available, using the flat table', problem);
    document.body.classList.add('flat');
    return flatScene();
  }
}

// -- name plates over each opponent ---------------------------------------------------
const plates = {};
function buildPlates() {
  $('#plates').replaceChildren();
  for (const id of VILLAINS) {
    const plate = make('div', 'plate');
    const bubble = make('div', 'bubble hidden');
    const tag = make('div', 'tag');
    const top = make('div');
    top.append(make('span', 'name', nameOf(id)), make('span', 'coins'));
    const mood = make('div', 'mood');
    const tilt = make('div', 'tilt'); tilt.append(make('i'));
    mood.append(tilt, make('span', 'feel', 'steady'));
    tag.append(top, mood, make('div', 'did'), make('div', 'pkeys'), make('div', 'shown'));
    plate.append(bubble, tag);
    $('#plates').append(plate);
    plates[id] = { plate, bubble, tag, coins: top.lastChild, tilt: tilt.firstChild, feel: mood.lastChild, did: tag.children[2], keys: tag.children[3], shown: tag.children[4], timer: null };
  }
}
let hudZoom = 1;
const isPhone = () => innerWidth <= 700;
function fitHud() {     // keep the 1360 x 800 layout and scale it down in a small window; phones get a stacked layout
  hudZoom = isPhone() ? 1 : Math.max(0.42, Math.min(1, innerWidth / 1360, innerHeight / 800));   // phones get their own sizes
  document.documentElement.classList.toggle('phone', isPhone());
  document.documentElement.style.setProperty('--z', hudZoom.toFixed(3));
}
function placePlates() {     // all sums in screen pixels; the HUD's own pixels are hudZoom times smaller
  const blocks = ['#clock', '#workshop', '#board-panel'].map((selector) => $(selector).getBoundingClientRect());
  for (const id of VILLAINS) {
    const entry = plates[id];
    if (!entry) continue;
    const spot = scene.screenPos(id) || flatScene().screenPos(id);
    entry.plate.classList.toggle('gone', spot.visible === false);
    const half = entry.tag.offsetWidth * hudZoom / 2 + 8, tall = entry.tag.offsetHeight * hudZoom + 10;
    const x = Math.max(half, Math.min(innerWidth - half, spot.x));
    let y = Math.max(tall + 8, Math.min(innerHeight * 0.62, spot.y));
    for (const block of blocks) {
      if (x + half > block.left && x - half < block.right && y - tall < block.bottom + 6) y = block.bottom + tall + 6;
    }
    entry.plate.style.transform = `translate(${Math.round(x / hudZoom)}px, ${Math.round(y / hudZoom)}px)`;
  }
  requestAnimationFrame(placePlates);
}
function speak(id, text, ms, standIn, typing = 0.5) {   // typing: share of ms spent typing the words out
  const target = id === 'hero' ? { bubble: $('#hero-bubble') } : plates[id];
  if (!target) return;
  const bubble = target.bubble;
  clearTimeout(bubble._hide); clearInterval(bubble._type);
  bubble.classList.remove('hidden');
  bubble.classList.toggle('stand-in', !!standIn);
  let shown = 0;
  const step = Math.max(1, Math.ceil(text.length / Math.max(8, (ms * typing) / 30)));
  bubble.textContent = '';
  bubble._type = setInterval(() => {
    shown = Math.min(text.length, shown + step);
    bubble.textContent = text.slice(0, shown);
    if (shown >= text.length) clearInterval(bubble._type);
  }, 30);
  bubble._hide = setTimeout(() => bubble.classList.add('hidden'), ms + 500);
}
function did(id, text, className = '') {
  if (id === 'hero') { $('#waiting').textContent = text; return; }
  if (plates[id]) { plates[id].did.textContent = text; plates[id].did.className = 'did ' + className; }
}

// -- panels -----------------------------------------------------------------------------
function syncStacks(stacks) {
  if (!stacks) return;
  for (const [id, coins] of Object.entries(stacks)) {
    if (state.seats[id]) state.seats[id].stack = coins;
    scene.setStack(id, coins);
    if (id === 'hero') $('#my-stack').textContent = coins;
    else if (plates[id]) plates[id].coins.textContent = coins;
  }
}
function syncTable(event) {
  if (event.pot !== undefined) { state.pot = event.pot; $('#pot-n').textContent = event.pot; scene.setPot(event.pot); }
  syncStacks(event.stacks);
  if (event.bets) for (const [id, coins] of Object.entries(event.bets)) scene.setBet(id, coins);
}
function showBoard(cards) {
  const row = $('#board');
  for (let i = row.children.length; i < cards.length; i++) row.append(cardNode(cards[i]));
  if (cards.length < row.children.length) row.replaceChildren(...cards.map((code) => cardNode(code)));
  if (cards.length > state.board.length) sound.card();
  state.board = cards.slice();
  scene.setBoard(cards);
}
const SHORT = { sleigh: 'Sleigh', naughty_list: 'List', reindeer_stable: 'Stable', chimney_map: 'Map', wrap_line: 'Wrap', cookie_oven: 'Oven' };
function showWorkshop(event, movedKey) {
  if (!event.services) return;
  state.holders = event.holders || state.holders;
  $('#services').replaceChildren(...event.services.map((service) => {
    const row = make('li', service.online ? 'on' : '');
    if (service.key === movedKey) row.classList.add('moved');
    const lamp = make('span', 'lamp'); lamp.style.color = KEY_COLOR[service.key];
    const holder = nameOf(service.holder).replace('The ', '').replace('Count ', '');
    row.title = `${service.runs}: ${service.online ? 'running, its key is home' : `dark, ${holder} holds ${service.name}`}`;
    row.append(lamp, make('b', '', SHORT[service.key] || service.key), make('span', 'who', service.online ? 'running' : holder));
    return row;
  }));
  $('#online').textContent = `${event.services.filter((service) => service.online).length} of 6 running`;
  for (const id of VILLAINS) if (plates[id]) plates[id].keys.replaceChildren(...(state.holders[id] || []).map(keyDot));
  $('#my-keys').replaceChildren(...(state.holders.hero || []).map(keyDot));
  scene.setKeys(state.holders);
}
function showBrain(brain) {
  if (!brain) return;
  const line = $('#brain-line');
  line.classList.toggle('live', brain.live);
  line.textContent = brain.live
    ? `${brain.route === 'agents' ? `Grok Build agents (model ${brain.model}), one per character, no tools.` : `Grok: ${brain.model} at the table, ${brain.helper_model} for Ace.`} ${brain.calls} calls${brain.seconds_per_call ? `, ${brain.seconds_per_call}s each` : ''}${brain.stand_ins ? `, ${brain.stand_ins} stand-in moves` : ''}.`
    : `Stand-in brains (not Grok): ${brain.status}`;
}
function setActions(turn) {
  const box = $('#actions');
  if (!turn) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  $('#waiting').textContent = '';
  for (const button of box.querySelectorAll('[data-act]')) {
    const act = button.dataset.act;
    const holder = act === 'raise' ? $('#raise-box') : button;
    holder.classList.toggle('hidden', !turn.options.includes(act));
  }
  box.querySelector('[data-act="call"]').textContent = turn.to_call >= turn.stack ? `call ${turn.to_call} (all in)` : `call ${turn.to_call}`;
  box.querySelector('[data-act="allin"]').textContent = `all in (${turn.max_raise_to})`;
  const range = $('#raise-range');
  range.min = turn.min_raise_to; range.max = turn.max_raise_to; range.value = turn.min_raise_to;
  $('#raise-n').textContent = range.value;
}
function showFacts(facts) {
  const node = $('#facts');
  if (!facts) { node.textContent = ''; return; }
  node.replaceChildren(state.mode === 'helper' ? 'Ace holds ' : 'You hold ', make('b', '', facts.hand), '. Odds tool: win ', make('b', '', `${Math.round(facts.equity * 100)}%`),
    ` against ${facts.opponents}.`, facts.price ? ` A call needs ${Math.round(facts.price * 100)}%.` : '');
}

// -- events from the server -----------------------------------------------------------
const on = {
  hello(event) {
    state.keys = event.keys || state.keys;
    const brain = event.brain || {};
    const vault = event.vault || {};
    $('#badges').replaceChildren(
      make('span', brain.live ? 'ok' : 'warn', brain.live ? (brain.route === 'agents' ? `Grok Build agents connected: model ${brain.model}, one agent per character` : `Grok connected: ${brain.model} / ${brain.helper_model}`) : `Grok not connected (${brain.status}). Opponents will be rule-based stand-ins.`),
      make('span', vault.ready ? 'ok' : 'warn', vault.ready ? '1Password connected: keys and cards live in real vaults.' : vault.public ? 'Practice table: keys and cards stay in the server\'s memory. The real 1Password vaults run on the stage table.' : `1Password not connected (${vault.detail}). Using a stand-in vault.`),
    );
    showBrain(brain);
  },
  night_start(event) {
    state.mode = event.mode; state.seed = event.seed; state.hands = event.hands; state.stack = event.stack;
    state.seats = Object.fromEntries(event.seats.map((seat) => [seat.id, seat]));
    document.body.dataset.mode = event.mode;
    buildPlates();
    scene.setSeats(event.seats.map((seat) => ({ id: seat.id, name: seat.name, kind: seat.kind })));
    scene.setDawn(0);
    syncStacks(Object.fromEntries(event.seats.map((seat) => [seat.id, seat.stack])));
    showWorkshop(event);
    showBrain(event.brain);
    $('#vault-kind').textContent = event.vault === '1password' ? '1Password: live vaults' : '1Password: stand-in';
    $('#vault-kind').classList.toggle('real', event.vault === '1password');
    $('#talk-log').replaceChildren(); $('#minds-list').replaceChildren(make('li', 'dim', 'Shown after each hand.'));
    $('#board').replaceChildren(); $('#my-cards').replaceChildren(); state.board = [];
    $('#talk-input').placeholder = event.mode === 'helper' ? 'Whisper an order to Ace' : 'Say something to the table';
    $('#talk-to').classList.toggle('hidden', event.mode === 'helper');
    $('#ace-mind').classList.toggle('hidden', event.mode !== 'helper');
    log(null, event.mode === 'helper' ? 'Ace takes the empty chair. You are Santa, watching.' : 'You take the empty chair.');
    $('#hud').classList.remove('hidden'); $('#end').classList.add('hidden');
  },
  hand_start(event) {
    scene.clearHand(); scene.setButton(event.button); scene.focus(null);
    $('#board').replaceChildren(); state.board = []; $('#my-cards').replaceChildren(); showFacts(null);
    $('#hand-no').textContent = `hand ${event.number} of ${state.hands}`;
    $('#blinds').textContent = `blinds ${event.blinds[0]}/${event.blinds[1]}`;
    $('#night-bar').firstElementChild.style.width = `${((event.number - 1) / state.hands) * 100}%`;
    scene.setDawn((event.number - 1) / state.hands);
    for (const id of VILLAINS) { did(id, id === event.button ? 'dealer' : ''); plates[id].shown.replaceChildren(); plates[id].plate.classList.remove('active'); }
    did('hero', '');
    syncTable(event);
    log(null, `Hand ${event.number}. ${v(event.button, 'deals', 'deal')}.`);
  },
  blind(event) { syncTable(event); sound.coin(1); did(event.seat, `${event.label} ${event.amount}`); },
  deal(event) {
    $('#time').textContent = event.clock;
    event.seats.forEach((id, index) => setTimeout(() => { scene.dealHole(id, id === 'hero' ? event.hero : null); sound.card(); }, index * 160));
    state.hero = event.hero || [];
    $('#my-cards').replaceChildren(...state.hero.map((code) => cardNode(code, 'big')));
  },
  turn(event) {
    state.turn = event;
    scene.setActive(event.seat);
    for (const id of VILLAINS) plates[id].plate.classList.toggle('active', id === event.seat);
    if (event.facts) showFacts(event.facts);
    if (event.human) { setActions(event); sound.turn(); $('#waiting').textContent = ''; }
    else { setActions(null); if (event.seat === 'hero') $('#waiting').textContent = 'Ace is thinking'; }
  },
  thinking(event) { did(event.seat, 'thinking'); scene.react(event.seat, 'think'); },
  say(event) {
    const show = (ms, voiced) => {    // with a voice, the bubble types along with the speech
      speak(event.seat, event.text, voiced ? ms + 900 : ms, event.stand_in, voiced ? 0.85 * ms / (ms + 900) : 0.5);
      scene.speak(event.seat, ms);
      scene.focus(event.seat === 'hero' ? null : event.seat);
      clearTimeout(state.focusTimer);
      state.focusTimer = setTimeout(() => scene.focus(null), ms + 400);
    };
    const blips = () => { show(event.ms, false); sound.talk(state.seats[event.seat] ? state.seats[event.seat].pitch : 200, event.text, event.ms); };
    if (event.voice && voice.ready()) voice.play(event.voice, { start: (ms) => show(ms, true), skip: blips });
    else blips();
    log(event.seat, event.text, event.to);
  },
  mood(event) {
    scene.setMood(event.seat, { tilt: event.tilt / 100, feeling: event.feeling });
    if (plates[event.seat]) { plates[event.seat].tilt.style.width = `${Math.max(4, event.tilt)}%`; plates[event.seat].feel.textContent = event.feeling + (event.stand_in ? ' (stand-in)' : ''); }
  },
  mind(event) { $('#ace-mind').textContent = `Ace thinks: ${event.thought}${event.stand_in ? ' (stand-in, not Grok)' : ''}`; },
  whisper(event) { log(null, `You whisper to Ace: ${event.text}`); },
  action(event) {
    syncTable(event);
    const bet = event.bets ? event.bets[event.seat] : 0;
    const words = event.action === 'raise' ? `raises to ${bet}` : event.action === 'call' ? `calls ${event.paid}` : event.action === 'allin' ? `ALL IN ${bet}` : ACTION_WORDS[event.action];
    did(event.seat, words, event.action === 'allin' ? 'allin' : '');
    const mine = event.seat === 'hero' && state.mode === 'human';
    log(null, `${nameOf(event.seat)} ${mine ? words.replace(/^(folds|checks|calls|raises)/, (word) => PLURAL[word]).replace('ALL IN', 'go ALL IN') : words.replace('ALL IN', 'goes ALL IN')}.`);
    if (event.action === 'fold') { scene.foldHole(event.seat); sound.fold(); if (event.seat === 'hero') $('#my-cards').classList.add('folded'); }
    else if (event.action === 'check') sound.knock();
    else if (event.action === 'allin') { scene.react(event.seat, 'allin'); sound.allIn(); banner(`${v(event.seat, 'is', 'are')} all in`, `${bet} coins`, 'bad', 1800); }
    else sound.coin(event.action === 'raise' ? 3 : 2);
    if (event.seat === 'hero') setActions(null);
    scene.setActive(null);
  },
  collect(event) { syncTable(event); for (const id of Object.keys(state.seats)) scene.setBet(id, 0); },
  street(event) { syncTable(event); showBoard(event.board); for (const id of VILLAINS) if (plates[id].did.textContent !== 'folded') did(id, ''); },
  reveal(event) {
    for (const [id, cards] of Object.entries(event.holes)) {
      scene.revealHole(id, cards);
      if (plates[id]) plates[id].shown.replaceChildren(...cards.map((code) => cardNode(code, 'mini')));
    }
    banner('Cards up', 'nobody can bet any more', '', 1700);
  },
  equity(event) {
    for (const [id, chance] of Object.entries(event.chances)) {
      const text = `${Math.round(chance * 100)}% to win`;
      if (id === 'hero') $('#waiting').textContent = text; else did(id, text, 'eq');
    }
  },
  showdown(event) {
    syncStacks(event.stacks);
    showBoard(event.board.length >= state.board.length ? event.board : state.board);
    for (const [id, cards] of Object.entries(event.shown || {})) {
      scene.revealHole(id, cards);
      if (plates[id]) { plates[id].shown.replaceChildren(...cards.map((code) => cardNode(code, 'mini'))); did(id, event.hands[id]); }
      else if (id === 'hero') $('#waiting').textContent = event.hands.hero;
    }
    const main = event.pots[0];
    const winners = main.winners;
    const total = Object.values(event.won).reduce((sum, coins) => sum + coins, 0);
    const how = event.uncontested ? 'everyone else folded' : event.hands[winners[0]];
    banner(`${winners.map(nameOf).join(' and ')} ${winners.length > 1 || winners[0] === 'hero' && state.mode === 'human' ? 'take' : 'takes'} ${total}`, how, winners.includes('hero') ? 'key' : '', 3600);
    log(null, `${winners.map(nameOf).join(' and ')} won ${total} coins (${how}).`);
    scene.collectPot(winners); scene.setPot(0); $('#pot-n').textContent = 0;
    for (const id of Object.keys(state.seats)) scene.react(id, winners.includes(id) ? 'win' : (event.net[id] < 0 ? 'lose' : ''));
    winners.includes('hero') ? sound.win() : sound.coin(4);
    setActions(null); scene.setActive(null);
    $('#my-cards').classList.remove('folded');
  },
  minds(event) {
    $('#minds-hand').textContent = `hand ${event.hand}`;
    const latest = {};
    for (const mind of event.minds) latest[mind.seat] = mind;
    const rows = Object.values(latest).map((mind) => {
      const row = make('li');
      row.append(make('b', '', nameOf(mind.seat)), ' ', make('span', 'feel', `${mind.feeling}, tilt ${mind.tilt}`), make('div', '', mind.thought || '(kept quiet)'));
      return row;
    });
    $('#minds-list').replaceChildren(...(rows.length ? rows : [make('li', 'dim', 'Nobody had to think this hand.')]));
  },
  key_move(event) {
    scene.moveKey(event.key, event.target); sound.key();
    showWorkshop(event, event.key);
    syncStacks({ [event.source]: event.stack });
    const home = event.target === 'hero';
    if (event.gift) {
      banner(`${nameOf(event.source)} gives ${state.mode === 'human' ? 'you' : 'Ace'} ${event.name}`, `no bet, no bluff: a gift${event.real ? '. Moved in 1Password.' : ''}`, 'key', 5200);
      log(null, `${nameOf(event.source)} slides ${event.name} across the table. A gift.`);
      scene.react(event.source, 'laugh');
      return;
    }
    banner(`${event.name} goes to ${nameOf(event.target) === 'You' ? 'you' : nameOf(event.target)}`, `${nameOf(event.source)} went broke and paid with a key${event.real ? '. Moved in 1Password.' : ''}`, home ? 'key' : 'bad', 4200);
    log(null, `${nameOf(event.source)} went broke. ${event.name} now belongs to ${nameOf(event.target) === 'You' ? 'you' : nameOf(event.target)}. ${v(event.source, 'buys', 'buy')} back in.`);
  },
  out(event) {
    scene.eliminate(event.seat); sound.bell();
    if (plates[event.seat]) plates[event.seat].plate.classList.add('out');
    did(event.seat, 'out');
    banner(`${v(event.seat, 'is', 'are')} out`, 'no coins and no key left to pay with', 'bad', 3200);
    log(null, `${v(event.seat, 'is', 'are')} out of the game.`);
  },
  hand_end(event) { syncStacks(event.stacks); showWorkshop(event); showBrain(event.brain); },
  vault(event) {
    const row = make('li', event.real ? (event.ok ? 'real' : 'fail') : '', event.ms ? `${event.text} (${event.ms} ms)` : event.text);
    row.title = event.text;
    $('#vault-feed').prepend(row);
    while ($('#vault-feed').children.length > 2) $('#vault-feed').lastChild.remove();
  },
  approval_request(event) {
    $('#approval-cards').replaceChildren(...event.cards.map((code) => cardNode(code)), make('span', '', ` ${event.hand}, ${Math.round(event.equity * 100)}% to win, ${event.coins} coins at risk`));
    $('#approval-reason').textContent = `Ace says: ${event.reason || 'Trust me.'}`;
    $('#approval').classList.remove('hidden');
    const bar = $('#approval-bar').firstElementChild;
    bar.style.transition = 'none'; bar.style.width = '100%';
    requestAnimationFrame(() => { bar.style.transition = 'width 60s linear'; bar.style.width = '0%'; });
    sound.allIn();
  },
  approval_result(event) { $('#approval').classList.add('hidden'); log(null, event.ok ? 'You let Ace go all in.' : 'You told Ace no.'); },
  night_end(event) {
    setActions(null); scene.setDawn(1); scene.focus(null);
    showWorkshop(event);
    const titles = { perfect: 'Christmas is saved', saved: 'The sleigh flies', dawn: 'Dawn', lost: 'The chair is empty' };
    $('#end-title').textContent = titles[event.result];
    $('#end-line').textContent = event.line;
    $('#end-keys').replaceChildren(...event.services.map((service) => {
      const row = make('li', service.online ? 'home' : 'gone');
      row.append(keyDot(service.key), `${service.runs}: ${service.online ? 'running' : `still held by ${nameOf(service.holder)}`}`);
      return row;
    }));
    const lines = Object.entries(event.stats.lines).map(([id, count]) => `${nameOf(id)} ${count}`).join(', ');
    const peaks = VILLAINS.map((id) => `${nameOf(id)} ${event.stats.peak_tilt[id]}`).join(', ');
    $('#end-stats').textContent = `Lines spoken: ${lines}. Highest tilt: ${peaks}. Keys changed hands ${event.stats.key_moves.length === 1 ? 'once' : `${event.stats.key_moves.length} times`}. Cards: "${event.seed}".`;
    showBrain(event.brain);
    event.result === 'lost' || event.result === 'dawn' ? sound.lose() : sound.win();
    setTimeout(() => $('#end').classList.remove('hidden'), 1800);
  },
  job(event) {
    const node = $('#job');
    node.classList.remove('hidden'); node.classList.toggle('failed', event.state === 'failed');
    node.textContent = event.text;
    log(null, event.text);
  },
  error(event) { toast(`The table hit a problem: ${event.text}`, 12000); },
  notice(event) { toast(event.text, 6000); },
};

// -- replaying a recorded night ---------------------------------------------------------
let replayRun = 0;
async function replay(name) {
  const run = await (await fetch(`/api/runs/${name}`)).json();
  if (!run.events) return;
  const mine = ++replayRun;
  sound.start();
  document.body.classList.add('replay');
  $('#title').classList.add('hidden'); $('#end').classList.add('hidden'); flyIn();
  let last = 0;
  for (const event of run.events) {
    const gap = Math.min(6, Math.max(0, event.t - last)) * currentPace();
    last = event.t;
    if (gap > 0.02) await new Promise((done) => setTimeout(done, gap * 1000));
    if (mine !== replayRun) return;
    if (event.type === 'turn') event.human = false;
    if (event.type === 'approval_request') continue;
    try { if (on[event.type]) on[event.type](event); } catch (problem) { console.error(event.type, problem); }
  }
}
async function listRuns() {
  const runs = await (await fetch('/api/runs')).json();
  if (!runs.length) return;
  $('#runs').replaceChildren(...runs.map((run) => {
    const option = make('option', '', `${run.name.slice(6, 12).replace(/(..)(..)(..)/, '$1:$2:$3')} ${run.mode === 'helper' ? 'Ace' : 'you'}, ${run.keys} keys home, ${run.grok ? 'Grok' : 'stand-in'}, ${Math.round(run.seconds / 60)} min`);
    option.value = run.name;
    return option;
  }));
  $('#replay-row').classList.remove('hidden');
}

// -- controls -------------------------------------------------------------------------
function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.onmessage = (message) => {
    const event = JSON.parse(message.data);
    try { if (on[event.type]) on[event.type](event); } catch (problem) { console.error(event.type, problem); }
  };
  socket.onclose = (event) => {
    if (event.code === 4401) { location.href = '/login'; return; }
    toast('Lost the connection to the table. Reconnecting.'); setTimeout(connect, 1500);
  };
}
// -- tonight's board, as a small popup over the table -------------------------------------
let boardTimer = null;
async function fillBoard() {
  try {
    const response = await fetch('/api/board', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    const me = $('#player-name').value.trim();
    $('#board-pop-count').textContent = data.players ? `${data.players} ${data.players === 1 ? 'player' : 'players'} tonight` : 'No one on the board yet.';
    $('#board-pop-rows').replaceChildren(...data.rows.map((row, index) => {
      const item = make('li', row.name === me && row.live ? 'me' : '');
      const name = make('span', 'nm', row.name);
      if (row.live) name.append(make('small', '', `hand ${row.hand}/${row.hands}`));
      const keys = make('span', 'ks');
      if (row.keys.length) keys.append(...row.keys.map(keyDot)); else keys.append(make('em', '', 'no keys'));
      item.append(make('span', 'rank', String(index + 1)), name, keys, make('span', 'cn', String(row.coins)));
      return item;
    }));
  } catch (error) { /* the board is optional */ }
}
function openBoard() { $('#board-pop').classList.remove('hidden'); fillBoard(); clearInterval(boardTimer); boardTimer = setInterval(fillBoard, 3000); }
function closeBoard() { $('#board-pop').classList.add('hidden'); clearInterval(boardTimer); }
function needName() {      // a name is required: it goes on tonight's board
  const row = $('#name-row');
  row.classList.remove('need'); void row.offsetWidth; row.classList.add('need');
  $('#player-name').placeholder = 'type your name first';
  $('#player-name').focus();
}
function flyIn() {   // the camera walks in through the tavern door; name plates and bubbles wait until it sits down
  const hide = (on) => { for (const node of [$('#plates'), $('#hero-bubble')]) if (node) node.style.visibility = on ? 'hidden' : ''; };
  hide(true);
  Promise.resolve(scene.enterTavern()).catch(() => {}).finally(() => hide(false));
}
function startNight(seed) {
  if (!$('#player-name').value.trim()) { needName(); return; }
  replayRun += 1; document.body.classList.remove('replay');
  $('#job').classList.add('hidden');
  sound.start();
  state.lastStart = {
    type: 'start', mode: state.mode, hands: Number($('#hands').value), seed: seed || $('#seed').value.trim() || undefined,
    briefing: $('#briefing').value, ask_all_in: $('#ask-all-in').checked, pace: currentPace(),
    name: $('#player-name').value.trim(),
  };
  try { localStorage.setItem('allin-name', $('#player-name').value.trim()); } catch (error) { /* private mode */ }
  send(state.lastStart);
  $('#title').classList.add('hidden'); $('#end').classList.add('hidden'); flyIn();
}
function currentPace() { const active = document.querySelector('.controls button.on[data-pace]'); return active ? Number(active.dataset.pace) : 1; }
function act(action) {
  if (!state.turn || !state.turn.human) return;
  send({ type: 'action', action, amount: Number($('#raise-range').value) });
  setActions(null); $('#waiting').textContent = '';
}

function wire() {
  for (const button of document.querySelectorAll('#actions [data-act]')) button.addEventListener('click', () => act(button.dataset.act));
  $('#raise-range').addEventListener('input', (event) => { $('#raise-n').textContent = event.target.value; });
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.addEventListener('click', () => {
      const turn = state.turn; if (!turn) return;
      const range = $('#raise-range');
      const base = turn.min_raise_to - (turn.min_raise_to - turn.to_call > 0 ? 0 : 0);
      const want = { min: turn.min_raise_to, half: base + Math.ceil(turn.pot / 2), pot: base + turn.pot }[button.dataset.preset];
      range.value = Math.max(turn.min_raise_to, Math.min(turn.max_raise_to, want));
      $('#raise-n').textContent = range.value;
    });
  }
  const targets = $('#talk-to');
  for (const id of ['table', ...VILLAINS]) {
    const button = make('button', id === 'table' ? 'on' : '', id === 'table' ? 'anyone' : id);
    button.type = 'button';
    button.addEventListener('click', () => { state.talkTo = id; for (const other of targets.children) other.classList.toggle('on', other === button); $('#talk-input').focus(); });
    targets.append(button);
  }
  $('#talk-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('#talk-input').value.trim();
    if (!text) return;
    send(state.mode === 'helper' ? { type: 'whisper', text } : { type: 'say', text, to: state.talkTo === 'table' ? '' : state.talkTo });
    $('#talk-input').value = '';
  });
  for (const button of document.querySelectorAll('[data-pace]')) {
    button.addEventListener('click', () => {
      for (const other of document.querySelectorAll('[data-pace]')) other.classList.toggle('on', other === button);
      send({ type: 'pace', value: Number(button.dataset.pace) });
    });
  }
  $('#mute').addEventListener('click', () => { $('#mute').textContent = sound.toggle() ? 'sound on' : 'sound off'; });
  $('#mode-human').addEventListener('click', () => setMode('human'));
  $('#mode-helper').addEventListener('click', () => setMode('helper'));
  $('#start').addEventListener('click', () => startNight());
  $('#player-name').addEventListener('input', () => $('#name-row').classList.remove('need'));
  $('#player-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') startNight(); });
  $('#board-btn').addEventListener('click', openBoard);
  $('#board-close').addEventListener('click', closeBoard);
  $('#board-pop').addEventListener('click', (event) => { if (event.target === $('#board-pop')) closeBoard(); });
  $('#again-same').addEventListener('click', () => startNight(state.seed));
  $('#again-new').addEventListener('click', () => { replayRun += 1; $('#end').classList.add('hidden'); $('#hud').classList.add('hidden'); $('#title').classList.remove('hidden'); scene.showOutside(); send({ type: 'status' }); listRuns().catch(() => {}); });
  $('#replay').addEventListener('click', () => replay($('#runs').value));
  $('#approve').addEventListener('click', () => send({ type: 'approval', ok: true }));
  $('#deny').addEventListener('click', () => send({ type: 'approval', ok: false }));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#board-pop').classList.contains('hidden')) { closeBoard(); return; }
    if (event.target.matches('input, textarea, select')) { if (event.key === 'Escape') event.target.blur(); return; }
    const key = event.key.toLowerCase();
    if (key === 'enter' && !$('#hud').classList.contains('hidden')) { $('#talk-input').focus(); event.preventDefault(); }
    if (!state.turn || !state.turn.human || $('#actions').classList.contains('hidden')) return;
    const options = state.turn.options;
    if (key === 'f' && options.includes('fold')) act('fold');
    if (key === 'c') act(options.includes('check') ? 'check' : 'call');
    if (key === 'r' && options.includes('raise')) act('raise');
    if (key === 'a' && options.includes('allin')) act('allin');
  });
  window.addEventListener('resize', () => { fitHud(); scene.resize(); });
}
function setMode(mode) {
  state.mode = mode;
  $('#mode-human').classList.toggle('on', mode === 'human');
  $('#mode-helper').classList.toggle('on', mode === 'helper');
  $('#helper-brief').classList.toggle('hidden', mode !== 'helper');
  $('#start').textContent = mode === 'helper' ? 'send Ace in' : 'sit down';
}
async function tellStory() {
  const lines = (await (await fetch('/api/status')).json()).story;
  const box = $('#story');
  for (const text of lines) {
    const line = make('p'); box.append(line);
    for (let i = 1; i <= text.length; i++) { line.textContent = text.slice(0, i); await new Promise((done) => setTimeout(done, 14)); }
    await new Promise((done) => setTimeout(done, 260));
  }
  $('#choices').classList.remove('hidden');
}

wire();
connect();
requestAnimationFrame(placePlates);
tellStory().catch(() => $('#choices').classList.remove('hidden'));
listRuns().catch(() => {});
fitHud();
try { $('#player-name').value = localStorage.getItem('allin-name') || ''; } catch (error) { /* private mode */ }
// phones: the talk line sits just above your hand, whose height changes when the action buttons show
new ResizeObserver(() => document.documentElement.style.setProperty('--seat-h', `${$('#seat').offsetHeight}px`)).observe($('#seat'));
loadScene().then((made) => { scene = made; window.__scene = made; if (!$('#title').classList.contains('hidden')) scene.showOutside(); if (Object.keys(state.seats).length) scene.setSeats(Object.values(state.seats).map((seat) => ({ id: seat.id, name: seat.name, kind: seat.kind }))); });
