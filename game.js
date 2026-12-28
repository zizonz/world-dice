'use strict';

// ===================== 설정 =====================
const START_MONEY = 300;   // 시작 자금 (만)
const SALARY = 40;         // 출발점 통과 시 월급
const TAX_RATE = 0.1;      // 출국세: 보유금의 10%
const JAIL_TURNS = 2;      // 출입국 심사 대기 턴
const MAX_LEVEL = 3;       // 건물 최대 단계
const RENT_MULT = [0.25, 0.75, 1.5, 2.5]; // 건물 단계별 통행료 배율 (땅 가격 기준)

const BOARD_SIZE = 28;
const JAIL_POS = 7;
const AIRPORT_POS = 21;

const PLAYER_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00'];
const GROUP_COLORS = {
  A: '#a1887f', B: '#4fc3f7', C: '#f06292', D: '#ffb74d',
  E: '#e57373', F: '#ffd54f', G: '#81c784', H: '#7986cb',
};
const ICONS = { start: '🏁', chance: '❓', jail: '🛂', rest: '☕', airport: '✈️', tax: '💸' };
const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

const city = (name, country, group, price) =>
  ({ type: 'city', name, country, group, price, owner: null, level: 0 });

const TILES = [
  { type: 'start', name: '출발', desc: `지나가면 +${SALARY}만` },
  city('타이베이', '대만', 'A', 40),
  city('마닐라', '필리핀', 'A', 45),
  { type: 'chance', name: '찬스', desc: '카드 뽑기' },
  city('방콕', '태국', 'B', 50),
  city('하노이', '베트남', 'B', 50),
  city('싱가포르', '싱가포르', 'B', 60),
  { type: 'jail', name: '출입국 심사', desc: `${JAIL_TURNS}턴 대기` },
  city('두바이', 'UAE', 'C', 65),
  city('카이로', '이집트', 'C', 70),
  { type: 'chance', name: '찬스', desc: '카드 뽑기' },
  city('이스탄불', '튀르키예', 'D', 75),
  city('아테네', '그리스', 'D', 75),
  city('로마', '이탈리아', 'D', 80),
  { type: 'rest', name: '휴게소', desc: '적립금 획득' },
  city('마드리드', '스페인', 'E', 85),
  city('파리', '프랑스', 'E', 90),
  { type: 'chance', name: '찬스', desc: '카드 뽑기' },
  city('베를린', '독일', 'F', 95),
  city('암스테르담', '네덜란드', 'F', 95),
  city('런던', '영국', 'F', 100),
  { type: 'airport', name: '공항', desc: '원하는 칸으로' },
  city('시드니', '호주', 'G', 105),
  city('토론토', '캐나다', 'G', 110),
  { type: 'tax', name: '출국세', desc: '보유금 10%' },
  city('뉴욕', '미국', 'H', 120),
  city('도쿄', '일본', 'H', 125),
  city('서울', '한국', 'H', 140),
];

const CHANCES = [
  { text: '복권 당첨! 50만 받기', run: p => { p.money += 50; } },
  { text: '여행 경비 지출. 30만 내기 (휴게소 적립)', run: p => pay(p, 30, null) },
  { text: '출발점으로 이동 (월급 받기)', run: p => moveSteps(p, (BOARD_SIZE - p.pos) % BOARD_SIZE) },
  { text: '뒤로 3칸 이동', run: async p => { await moveBack(p, 3); await resolveTile(p); } },
  { text: '여권 분실! 출입국 심사대로', run: p => sendToJail(p) },
  { text: '공항으로 이동', run: async p => { await moveSteps(p, (AIRPORT_POS - p.pos + BOARD_SIZE) % BOARD_SIZE); await resolveTile(p); } },
  { text: '생일 축하! 모두에게 10만씩 받기', run: p => others(p).forEach(o => pay(o, 10, p)) },
  { text: '건물 수리비: 건물 1단계당 10만 내기', run: p => {
      const levels = TILES.filter(t => t.owner === p).reduce((s, t) => s + t.level, 0);
      if (levels > 0) pay(p, levels * 10, null);
    } },
];

// ===================== 상태 =====================
const state = {
  players: [],
  turn: 0,
  phase: 'setup',   // setup | roll | moving | action | flight | gameover
  doubles: 0,
  lastDouble: false,
  jackpot: 0,
  busy: false,
};

// ===================== 유틸 =====================
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cur = () => state.players[state.turn];
const fmt = n => `${n}만`;
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const others = p => state.players.filter(o => o !== p && !o.bankrupt);
const buildCost = t => Math.round(t.price * 0.5);
const ownsGroup = (p, g) => TILES.filter(t => t.group === g).every(t => t.owner === p);

function rentOf(t) {
  let r = Math.round(t.price * RENT_MULT[t.level]);
  if (t.level === 0 && ownsGroup(t.owner, t.group)) r *= 2; // 같은 색 독점 시 땅 통행료 2배
  return r;
}

function log(msg) {
  const li = document.createElement('li');
  li.textContent = msg;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}

const setMessage = m => { $('message').textContent = m; };

function gridPos(i) {
  if (i <= 7) return { row: 8, col: 8 - i };          // 아래쪽: 오른쪽 → 왼쪽
  if (i <= 14) return { row: 8 - (i - 7), col: 1 };   // 왼쪽: 아래 → 위
  if (i <= 21) return { row: 1, col: 1 + (i - 14) };  // 위쪽: 왼쪽 → 오른쪽
  return { row: 1 + (i - 21), col: 8 };               // 오른쪽: 위 → 아래
}

// ===================== 화면 =====================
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
    el.addEventListener('click', () => onTileClick(i));
    $('board').appendChild(el);
    t.el = el;
  });
}

function render() {
  TILES.forEach((t, i) => {
    const el = t.el;
    if (t.type === 'city') {
      el.style.background = t.owner ? `${t.owner.color}2e` : '';
      el.style.boxShadow = t.owner ? `inset 0 0 0 3px ${t.owner.color}` : '';
      el.querySelector('.info').textContent = t.owner
        ? `${'★'.repeat(t.level) || '땅'} · ${fmt(rentOf(t))}`
        : fmt(t.price);
    }
    el.classList.toggle('flight-target', state.phase === 'flight' && !state.busy && i !== AIRPORT_POS);
    el.querySelector('.tokens').innerHTML = state.players
      .filter(p => !p.bankrupt && p.pos === i)
      .map(p => `<span class="token" style="background:${p.color}" title="${esc(p.name)}"></span>`)
      .join('');
  });

  $('jackpot').textContent = `☕ 휴게소 적립금: ${fmt(state.jackpot)}`;

  $('players').innerHTML = state.players.map((p, i) => {
    const count = TILES.filter(t => t.owner === p).length;
    const active = i === state.turn && state.phase !== 'gameover' ? 'active' : '';
    return `<div class="player ${active} ${p.bankrupt ? 'bankrupt' : ''}">
      <span class="token" style="background:${p.color}"></span>
      <b>${esc(p.name)}</b><span class="money">${fmt(p.money)}</span>
      <small>도시 ${count}개${p.jailTurns ? ` · 🛂 대기 ${p.jailTurns}턴` : ''}</small>
    </div>`;
  }).join('');

  const p = cur();
  if (!p) return;
  const t = TILES[p.pos];
  const act = state.phase === 'action' && t.type === 'city';
  const canBuy = act && !t.owner && p.money >= t.price;
  const canBuild = act && t.owner === p && t.level < MAX_LEVEL && p.money >= buildCost(t);

  $('btn-roll').classList.toggle('hidden', state.phase !== 'roll');
  $('btn-roll').disabled = state.busy;
  $('btn-roll').textContent = p.jailTurns ? '🎲 주사위 (더블이면 탈출)' : '🎲 주사위 굴리기';
  $('btn-buy').classList.toggle('hidden', !canBuy);
  $('btn-build').classList.toggle('hidden', !canBuild);
  $('btn-end').classList.toggle('hidden', state.phase !== 'action');
  if (t.type === 'city') {
    $('btn-buy').textContent = `🏠 구매 (${fmt(t.price)})`;
    $('btn-build').textContent = `🏗️ ${t.level + 1}단계 건설 (${fmt(buildCost(t))})`;
  }
}

async function animateDice() {
  const r = () => 1 + Math.floor(Math.random() * 6);
  for (let i = 0; i < 8; i++) {
    $('d1').textContent = FACES[r() - 1];
    $('d2').textContent = FACES[r() - 1];
    await sleep(50);
  }
  const a = r(), b = r();
  $('d1').textContent = FACES[a - 1];
  $('d2').textContent = FACES[b - 1];
  return [a, b];
}

// ===================== 이동 =====================
async function moveSteps(p, n, delay = 140) {
  for (let i = 0; i < n; i++) {
    p.pos = (p.pos + 1) % BOARD_SIZE;
    if (p.pos === 0) {
      p.money += SALARY;
      log(`${p.name}: 출발점 통과 +${fmt(SALARY)}`);
    }
    render();
    await sleep(delay);
  }
}

async function moveBack(p, n) {
  for (let i = 0; i < n; i++) {
    p.pos = (p.pos - 1 + BOARD_SIZE) % BOARD_SIZE;
    render();
    await sleep(140);
  }
}

function sendToJail(p) {
  p.pos = JAIL_POS;
  p.jailTurns = JAIL_TURNS;
  state.lastDouble = false;
  render();
}

// ===================== 돈 =====================
// 돈이 모자라면 싼 도시부터 반값에 자동 매각, 그래도 모자라면 파산
function pay(p, amount, creditor) {
  if (p.money < amount) raiseFunds(p, amount);
  if (p.money >= amount) {
    p.money -= amount;
    if (creditor) creditor.money += amount; else state.jackpot += amount;
    return true;
  }
  if (creditor) creditor.money += p.money; else state.jackpot += p.money;
  bankrupt(p);
  return false;
}

function raiseFunds(p, amount) {
  const props = TILES.filter(t => t.owner === p).sort((a, b) => a.price - b.price);
  for (const t of props) {
    if (p.money >= amount) break;
    const value = Math.floor((t.price + t.level * buildCost(t)) / 2);
    t.owner = null;
    t.level = 0;
    p.money += value;
    log(`${p.name}: ${t.name} 매각 +${fmt(value)}`);
  }
}

function bankrupt(p) {
  p.bankrupt = true;
  p.money = 0;
  TILES.forEach(t => { if (t.owner === p) { t.owner = null; t.level = 0; } });
  log(`💥 ${p.name} 파산!`);
  const alive = state.players.filter(x => !x.bankrupt);
  if (alive.length === 1) {
    state.phase = 'gameover';
    $('winner-text').textContent = `🏆 ${alive[0].name} 승리!`;
    $('gameover').classList.remove('hidden');
  }
}

// ===================== 칸 효과 =====================
async function resolveTile(p) {
  const t = TILES[p.pos];
  switch (t.type) {
    case 'city':
      if (!t.owner) {
        if (p.money >= t.price) {
          state.phase = 'action';
          setMessage(`${t.name}을(를) ${fmt(t.price)}에 살까요?`);
        } else {
          log(`${p.name}: ${t.name}을(를) 살 돈이 부족해요`);
        }
      } else if (t.owner === p) {
        if (t.level < MAX_LEVEL && p.money >= buildCost(t)) {
          state.phase = 'action';
          setMessage(`${t.name}에 건물을 올릴까요?`);
        }
      } else {
        const rent = rentOf(t);
        log(`${p.name} → ${t.owner.name}: ${t.name} 통행료 ${fmt(rent)}`);
        pay(p, rent, t.owner);
      }
      break;
    case 'chance': {
      const c = CHANCES[Math.floor(Math.random() * CHANCES.length)];
      log(`${p.name}: ❓ ${c.text}`);
      setMessage(`❓ ${c.text}`);
      await c.run(p);
      break;
    }
    case 'tax': {
      const amt = Math.max(5, Math.round(p.money * TAX_RATE));
      log(`${p.name}: 출국세 ${fmt(amt)} (휴게소 적립)`);
      pay(p, amt, null);
      break;
    }
    case 'rest':
      if (state.jackpot > 0) {
        log(`${p.name}: ☕ 휴게소 적립금 ${fmt(state.jackpot)} 획득!`);
        p.money += state.jackpot;
        state.jackpot = 0;
      } else {
        log(`${p.name}: 휴게소에서 쉬어가요`);
      }
      break;
    case 'airport':
      state.phase = 'flight';
      setMessage(`✈️ ${p.name}: 이동할 칸을 클릭하세요`);
      break;
    case 'jail':
      log(`${p.name}: 출입국 심사대 구경 중`);
      break;
  }
  render();
}

// ===================== 턴 진행 =====================
function afterMove() {
  if (state.phase !== 'action' && state.phase !== 'flight') finishMove();
  else render();
}

function finishMove() {
  if (state.phase === 'gameover') return;
  const p = cur();
  if (state.lastDouble && !p.bankrupt && p.jailTurns === 0) {
    state.lastDouble = false;
    state.phase = 'roll';
    setMessage(`${p.name}: 더블! 한 번 더 굴리세요`);
    render();
    return;
  }
  endTurn();
}

function endTurn() {
  if (state.phase === 'gameover') return;
  state.doubles = 0;
  state.lastDouble = false;
  do {
    state.turn = (state.turn + 1) % state.players.length;
  } while (state.players[state.turn].bankrupt);
  state.phase = 'roll';
  const p = cur();
  setMessage(`${p.name}의 차례${p.jailTurns ? ' (심사 대기 중: 더블이면 탈출)' : ''}`);
  render();
}

async function onRoll() {
  if (state.phase !== 'roll' || state.busy) return;
  state.busy = true;
  state.phase = 'moving';
  state.lastDouble = false;
  render();

  const p = cur();
  const [d1, d2] = await animateDice();
  const sum = d1 + d2;
  const isDouble = d1 === d2;
  log(`${p.name}: 🎲 ${d1} + ${d2} = ${sum}${isDouble ? ' (더블!)' : ''}`);

  if (p.jailTurns > 0) {
    if (!isDouble) {
      p.jailTurns--;
      log(`${p.name}: 심사 대기 중 (남은 ${p.jailTurns}턴)`);
      state.busy = false;
      endTurn();
      return;
    }
    p.jailTurns = 0;
    log(`${p.name}: 더블로 심사 통과!`);
  } else if (isDouble) {
    state.doubles++;
    if (state.doubles >= 3) {
      log(`${p.name}: 더블 3연속! 출입국 심사대로 🛂`);
      sendToJail(p);
      state.busy = false;
      endTurn();
      return;
    }
    state.lastDouble = true;
  }

  await moveSteps(p, sum);
  await resolveTile(p);
  state.busy = false;
  afterMove();
}

async function onTileClick(i) {
  if (state.phase !== 'flight' || state.busy || i === AIRPORT_POS) return;
  const p = cur();
  state.busy = true;
  state.phase = 'moving';
  log(`${p.name}: ✈️ ${TILES[i].name}(으)로 비행`);
  await moveSteps(p, (i - p.pos + BOARD_SIZE) % BOARD_SIZE, 50);
  await resolveTile(p);
  state.busy = false;
  afterMove();
}

function onBuy() {
  const p = cur(), t = TILES[p.pos];
  if (state.phase !== 'action' || t.type !== 'city' || t.owner || p.money < t.price) return;
  p.money -= t.price;
  t.owner = p;
  log(`${p.name}: 🏠 ${t.name} 구매 (${fmt(t.price)})`);
  finishMove();
}

function onBuild() {
  const p = cur(), t = TILES[p.pos], cost = buildCost(t);
  if (state.phase !== 'action' || t.owner !== p || t.level >= MAX_LEVEL || p.money < cost) return;
  p.money -= cost;
  t.level++;
  log(`${p.name}: 🏗️ ${t.name} ${t.level}단계 건설 (${fmt(cost)})`);
  finishMove();
}

function onPass() {
  if (state.phase === 'action') finishMove();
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
  state.players = Array.from({ length: n }, (_, i) => ({
    name: $(`name-${i}`).value.trim() || `플레이어 ${i + 1}`,
    color: PLAYER_COLORS[i],
    money: START_MONEY,
    pos: 0,
    jailTurns: 0,
    bankrupt: false,
  }));
  state.turn = 0;
  state.phase = 'roll';
  $('setup').classList.add('hidden');
  log(`게임 시작! 모두 ${fmt(START_MONEY)}으로 출발`);
  setMessage(`${cur().name}의 차례 (스페이스바로도 굴릴 수 있어요)`);
  render();
}

buildBoard();
renderNameInputs();
$('player-count').addEventListener('change', renderNameInputs);
$('btn-start').addEventListener('click', startGame);
$('btn-roll').addEventListener('click', onRoll);
$('btn-buy').addEventListener('click', onBuy);
$('btn-build').addEventListener('click', onBuild);
$('btn-end').addEventListener('click', onPass);
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && state.phase === 'roll') { e.preventDefault(); onRoll(); }
});
