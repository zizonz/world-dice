'use strict';

// 화면. 규칙은 모두 rules.js에 있고, 여기서는 이벤트를 차례로 보여주고 입력만 전달한다.
const { TILES, AIRPORT_POS, fmt } = Rules;

const PLAYER_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00'];
const GROUP_COLORS = {
  A: '#a1887f', B: '#4fc3f7', C: '#f06292', D: '#ffb74d',
  E: '#e57373', F: '#ffd54f', G: '#81c784', H: '#7986cb',
};
const ICONS = { start: '🏁', chance: '❓', jail: '🛂', rest: '☕', airport: '✈️', tax: '💸' };
const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

let game = null;    // 실제 게임 상태
let busy = false;   // 이벤트를 보여주는 중
const tileEls = [];

// ===================== 유틸 =====================
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function log(msg) {
  const li = document.createElement('li');
  li.textContent = msg;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}

function gridPos(i) {
  if (i <= 7) return { row: 8, col: 8 - i };          // 아래쪽: 오른쪽 → 왼쪽
  if (i <= 14) return { row: 8 - (i - 7), col: 1 };   // 왼쪽: 아래 → 위
  if (i <= 21) return { row: 1, col: 1 + (i - 14) };  // 위쪽: 왼쪽 → 오른쪽
  return { row: 1 + (i - 21), col: 8 };               // 오른쪽: 위 → 아래
}

// ===================== 그리기 =====================
function buildBoard() {
  TILES.forEach((t, i) => {
    const el = document.createElement('div');
    el.className = `tile ${t.type}` + (i % 7 === 0 ? ' corner' : '');
    const { row, col } = gridPos(i);
    el.style.gridRow = row;
    el.style.gridColumn = col;
    el.innerHTML = t.type === 'city'
      ? `<div class="band" style="background:${GROUP_COLORS[t.group]}"></div>
         <div class="name">${t.name}</div><div class="sub">${t.country}</div>
         <div class="info"></div><div class="tokens"></div>`
      : `<div class="icon">${ICONS[t.type]}</div><div class="name">${t.name}</div>
         <div class="sub">${t.desc}</div><div class="tokens"></div>`;
    el.addEventListener('click', () => send({ type: 'fly', tile: i }));
    $('board').appendChild(el);
    tileEls.push(el);
  });
}

// view: 그릴 게임 상태. 이벤트를 보여주는 중에는 그 순간의 사본이 들어온다.
function render(view) {
  TILES.forEach((t, i) => {
    const el = tileEls[i];
    if (t.type === 'city') {
      const { owner, level } = view.cities[i];
      const color = owner === null ? null : PLAYER_COLORS[owner];
      el.style.background = color ? `${color}2e` : '';
      el.style.boxShadow = color ? `inset 0 0 0 3px ${color}` : '';
      el.querySelector('.info').textContent = color
        ? `${'★'.repeat(level) || '땅'} · ${fmt(Rules.rentOf(view, i))}`
        : fmt(t.price);
    }
    el.classList.toggle('flight-target', view.phase === 'flight' && !busy && i !== AIRPORT_POS);
    el.querySelector('.tokens').innerHTML = view.players
      .map((p, n) => (!p.bankrupt && p.pos === i
        ? `<span class="token" style="background:${PLAYER_COLORS[n]}" title="${esc(p.name)}"></span>` : ''))
      .join('');
  });

  $('jackpot').textContent = `☕ 휴게소 적립금: ${fmt(view.jackpot)}`;
  $('message').textContent = view.message;

  $('players').innerHTML = view.players.map((p, i) => {
    const active = i === view.turn && view.phase !== 'gameover' ? 'active' : '';
    return `<div class="player ${active} ${p.bankrupt ? 'bankrupt' : ''}">
      <span class="token" style="background:${PLAYER_COLORS[i]}"></span>
      <b>${esc(p.name)}</b><span class="money">${fmt(p.money)}</span>
      <small>도시 ${Rules.citiesOf(view, i).length}개${p.jailTurns ? ` · 🛂 대기 ${p.jailTurns}턴` : ''}</small>
    </div>`;
  }).join('');

  const p = view.players[view.turn];
  $('btn-roll').classList.toggle('hidden', view.phase !== 'roll');
  $('btn-roll').disabled = busy;
  $('btn-roll').textContent = p.jailTurns ? '🎲 주사위 (더블이면 탈출)' : '🎲 주사위 굴리기';
  $('btn-buy').classList.toggle('hidden', !Rules.canBuy(view));
  $('btn-build').classList.toggle('hidden', !Rules.canBuild(view));
  $('btn-end').classList.toggle('hidden', view.phase !== 'action');
  if (view.cities[p.pos]) {
    $('btn-buy').textContent = `🏠 구매 (${fmt(TILES[p.pos].price)})`;
    $('btn-build').textContent = `🏗️ ${view.cities[p.pos].level + 1}단계 건설 (${fmt(Rules.buildCost(p.pos))})`;
  }
}

// ===================== 이벤트 보여주기 =====================
async function animateDice([a, b]) {
  const face = () => FACES[Math.floor(Math.random() * 6)];
  for (let i = 0; i < 8; i++) {
    $('d1').textContent = face();
    $('d2').textContent = face();
    await sleep(50);
  }
  $('d1').textContent = FACES[a - 1];
  $('d2').textContent = FACES[b - 1];
}

async function play(ev) {
  render(ev.state);
  if (ev.type === 'dice') await animateDice(ev.dice);
  if (ev.text) log(ev.text);
  if (ev.type === 'step') await sleep(ev.fast ? 50 : 140);
  if (ev.type === 'gameover') {
    $('winner-text').textContent = `🏆 ${ev.state.players[ev.player].name} 승리!`;
    $('gameover').classList.remove('hidden');
  }
}

async function send(action) {
  if (!game || busy) return;
  busy = true;
  try {
    for (const ev of Rules.act(game, action)) await play(ev);
  } finally {
    busy = false;
    render(game);
  }
}

// ===================== 시작 =====================
function renderNameInputs() {
  const n = +$('player-count').value;
  const old = [...$('name-inputs').querySelectorAll('input')].map(x => x.value);
  $('name-inputs').innerHTML = Array.from({ length: n }, (_, i) =>
    `<input id="name-${i}" maxlength="10" style="border-left:6px solid ${PLAYER_COLORS[i]}">`).join('');
  for (let i = 0; i < n; i++) $(`name-${i}`).value = old[i] ?? `플레이어 ${i + 1}`;
}

function startGame() {
  const n = +$('player-count').value;
  game = Rules.createGame(Array.from({ length: n }, (_, i) =>
    $(`name-${i}`).value.trim() || `플레이어 ${i + 1}`));
  $('setup').classList.add('hidden');
  log(`게임 시작! 모두 ${fmt(Rules.START_MONEY)}으로 출발`);
  render(game);
  $('message').textContent += ' (스페이스바로도 굴릴 수 있어요)';
}

buildBoard();
renderNameInputs();
$('player-count').addEventListener('change', renderNameInputs);
$('btn-start').addEventListener('click', startGame);
$('btn-roll').addEventListener('click', () => send({ type: 'roll' }));
$('btn-buy').addEventListener('click', () => send({ type: 'buy' }));
$('btn-build').addEventListener('click', () => send({ type: 'build' }));
$('btn-end').addEventListener('click', () => send({ type: 'pass' }));
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && game && game.phase === 'roll') { e.preventDefault(); send({ type: 'roll' }); }
});
