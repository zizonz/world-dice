'use strict';

// 게임 규칙. 화면(DOM)을 전혀 모르기 때문에 브라우저와 Node 서버에서 똑같이 쓸 수 있다.
//
//   const game = Rules.createGame(['민지', '준호']);
//   const events = Rules.act(game, { type: 'roll' });
//
// act()는 game을 바로 바꾸고, 그동안 일어난 일을 순서대로 돌려준다.
// 각 이벤트의 state는 그 순간의 게임 상태 사본이라 화면은 이걸 차례로 그리면 된다.
// 지금 할 수 없는 행동이면 빈 배열을 돌려준다.
const Rules = (() => {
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

  const city = (name, country, group, price) => ({ type: 'city', name, country, group, price });

  // 변하지 않는 보드 정보. 소유자와 건물 단계는 game.cities에 있다.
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
    { text: '복권 당첨! 50만 받기', run: (c, p) => { p.money += 50; } },
    { text: '여행 경비 지출. 30만 내기 (휴게소 적립)', run: (c, p) => pay(c, p, 30, null) },
    { text: '출발점으로 이동 (월급 받기)', run: (c, p) => moveSteps(c, p, (BOARD_SIZE - p.pos) % BOARD_SIZE) },
    { text: '뒤로 3칸 이동', run: (c, p) => { moveBack(c, p, 3); resolveTile(c, p); } },
    { text: '여권 분실! 출입국 심사대로', run: (c, p) => sendToJail(c, p) },
    { text: '공항으로 이동', run: (c, p) => {
        moveSteps(c, p, (AIRPORT_POS - p.pos + BOARD_SIZE) % BOARD_SIZE);
        resolveTile(c, p);
      } },
    { text: '생일 축하! 모두에게 10만씩 받기', run: (c, p) =>
        c.game.players.filter(o => o !== p && !o.bankrupt).forEach(o => pay(c, o, 10, p)) },
    { text: '건물 수리비: 건물 1단계당 10만 내기', run: (c, p) => {
        const levels = citiesOf(c.game, indexOf(c.game, p)).reduce((s, i) => s + c.game.cities[i].level, 0);
        if (levels > 0) pay(c, p, levels * 10, null);
      } },
  ];

  // ===================== 상태 =====================
  // JSON으로 그대로 저장하거나 전송할 수 있는 값만 담는다. 플레이어는 번호로 가리킨다.
  function createGame(names) {
    return {
      players: names.map(name => ({ name, money: START_MONEY, pos: 0, jailTurns: 0, bankrupt: false })),
      cities: TILES.map(t => (t.type === 'city' ? { owner: null, level: 0 } : null)),
      turn: 0,
      phase: 'roll',   // roll | moving | action | flight | gameover
      doubles: 0,
      lastDouble: false,
      jackpot: 0,
      winner: null,
      message: `${names[0]}의 차례`,
    };
  }

  // ===================== 조회 =====================
  const fmt = n => `${n}만`;
  const indexOf = (game, p) => game.players.indexOf(p);
  const buildCost = i => Math.round(TILES[i].price * 0.5);
  const citiesOf = (game, player) =>
    TILES.map((_, i) => i).filter(i => game.cities[i] && game.cities[i].owner === player);
  const ownsGroup = (game, player, group) =>
    TILES.every((t, i) => t.group !== group || game.cities[i].owner === player);

  function rentOf(game, i) {
    const { owner, level } = game.cities[i];
    const r = Math.round(TILES[i].price * RENT_MULT[level]);
    // 같은 색 독점 시 땅 통행료 2배
    return level === 0 && ownsGroup(game, owner, TILES[i].group) ? r * 2 : r;
  }

  function canBuy(game) {
    const p = game.players[game.turn], c = game.cities[p.pos];
    return game.phase === 'action' && !!c && c.owner === null && p.money >= TILES[p.pos].price;
  }

  function canBuild(game) {
    const p = game.players[game.turn], c = game.cities[p.pos];
    return game.phase === 'action' && !!c && c.owner === game.turn
      && c.level < MAX_LEVEL && p.money >= buildCost(p.pos);
  }

  // ===================== 이벤트 =====================
  // c = { game, events, rng }. text가 있는 이벤트는 기록창에도 표시된다.
  function emit(c, type, data) {
    c.events.push({ type, ...data, state: JSON.parse(JSON.stringify(c.game)) });
  }

  // ===================== 이동 =====================
  function moveSteps(c, p, n, fast = false) {
    const player = indexOf(c.game, p);
    for (let i = 0; i < n; i++) {
      p.pos = (p.pos + 1) % BOARD_SIZE;
      if (p.pos === 0) {
        p.money += SALARY;
        emit(c, 'salary', { player, amount: SALARY, text: `${p.name}: 출발점 통과 +${fmt(SALARY)}` });
      }
      emit(c, 'step', { player, fast });
    }
  }

  function moveBack(c, p, n) {
    for (let i = 0; i < n; i++) {
      p.pos = (p.pos - 1 + BOARD_SIZE) % BOARD_SIZE;
      emit(c, 'step', { player: indexOf(c.game, p), fast: false });
    }
  }

  function sendToJail(c, p) {
    p.pos = JAIL_POS;
    p.jailTurns = JAIL_TURNS;
    c.game.lastDouble = false;
    emit(c, 'jail', { player: indexOf(c.game, p) });
  }

  // ===================== 돈 =====================
  // 돈이 모자라면 싼 도시부터 반값에 자동 매각, 그래도 모자라면 파산
  function pay(c, p, amount, creditor) {
    if (p.money < amount) raiseFunds(c, p, amount);
    const paid = Math.min(p.money, amount);
    const broke = p.money < amount;
    p.money -= paid;
    if (creditor) creditor.money += paid; else c.game.jackpot += paid;
    emit(c, 'pay', {
      player: indexOf(c.game, p),
      to: creditor ? indexOf(c.game, creditor) : null,
      amount: paid,
    });
    if (broke) bankrupt(c, p);
  }

  function raiseFunds(c, p, amount) {
    const player = indexOf(c.game, p);
    const owned = citiesOf(c.game, player).sort((a, b) => TILES[a].price - TILES[b].price);
    for (const i of owned) {
      if (p.money >= amount) break;
      const lot = c.game.cities[i];
      const value = Math.floor((TILES[i].price + lot.level * buildCost(i)) / 2);
      lot.owner = null;
      lot.level = 0;
      p.money += value;
      emit(c, 'sell', { player, tile: i, amount: value, text: `${p.name}: ${TILES[i].name} 매각 +${fmt(value)}` });
    }
  }

  function bankrupt(c, p) {
    const { game } = c;
    const player = indexOf(game, p);
    p.bankrupt = true;
    citiesOf(game, player).forEach(i => { game.cities[i] = { owner: null, level: 0 }; });
    emit(c, 'bankrupt', { player, text: `💥 ${p.name} 파산!` });
    const alive = game.players.filter(x => !x.bankrupt);
    if (alive.length === 1) {
      game.phase = 'gameover';
      game.winner = indexOf(game, alive[0]);
      emit(c, 'gameover', { player: game.winner });
    }
  }

  // ===================== 칸 효과 =====================
  function resolveTile(c, p) {
    const { game } = c;
    const player = indexOf(game, p);
    const tile = p.pos;
    const t = TILES[tile];
    switch (t.type) {
      case 'city': {
        const lot = game.cities[tile];
        if (lot.owner === null) {
          if (p.money >= t.price) {
            game.phase = 'action';
            game.message = `${t.name}을(를) ${fmt(t.price)}에 살까요?`;
          } else {
            emit(c, 'info', { player, text: `${p.name}: ${t.name}을(를) 살 돈이 부족해요` });
          }
        } else if (lot.owner === player) {
          if (lot.level < MAX_LEVEL && p.money >= buildCost(tile)) {
            game.phase = 'action';
            game.message = `${t.name}에 건물을 올릴까요?`;
          }
        } else {
          const owner = game.players[lot.owner];
          const rent = rentOf(game, tile);
          emit(c, 'rent', { player, to: lot.owner, tile, amount: rent,
            text: `${p.name} → ${owner.name}: ${t.name} 통행료 ${fmt(rent)}` });
          pay(c, p, rent, owner);
        }
        break;
      }
      case 'chance': {
        const card = CHANCES[Math.floor(c.rng() * CHANCES.length)];
        game.message = `❓ ${card.text}`;
        emit(c, 'chance', { player, card: card.text, text: `${p.name}: ❓ ${card.text}` });
        card.run(c, p);
        break;
      }
      case 'tax': {
        const amt = Math.max(5, Math.round(p.money * TAX_RATE));
        emit(c, 'tax', { player, amount: amt, text: `${p.name}: 출국세 ${fmt(amt)} (휴게소 적립)` });
        pay(c, p, amt, null);
        break;
      }
      case 'rest':
        if (game.jackpot > 0) {
          const amount = game.jackpot;
          p.money += amount;
          game.jackpot = 0;
          emit(c, 'jackpot', { player, amount, text: `${p.name}: ☕ 휴게소 적립금 ${fmt(amount)} 획득!` });
        } else {
          emit(c, 'info', { player, text: `${p.name}: 휴게소에서 쉬어가요` });
        }
        break;
      case 'airport':
        game.phase = 'flight';
        game.message = `✈️ ${p.name}: 이동할 칸을 클릭하세요`;
        break;
      case 'jail':
        emit(c, 'info', { player, text: `${p.name}: 출입국 심사대 구경 중` });
        break;
    }
  }

  // ===================== 턴 진행 =====================
  function finishMove(c) {
    const { game } = c;
    if (game.phase === 'gameover') return;
    const p = game.players[game.turn];
    if (game.lastDouble && !p.bankrupt && p.jailTurns === 0) {
      game.lastDouble = false;
      game.phase = 'roll';
      game.message = `${p.name}: 더블! 한 번 더 굴리세요`;
      return;
    }
    endTurn(c);
  }

  function endTurn(c) {
    const { game } = c;
    game.doubles = 0;
    game.lastDouble = false;
    do {
      game.turn = (game.turn + 1) % game.players.length;
    } while (game.players[game.turn].bankrupt);
    game.phase = 'roll';
    const p = game.players[game.turn];
    game.message = `${p.name}의 차례${p.jailTurns ? ' (심사 대기 중: 더블이면 탈출)' : ''}`;
    emit(c, 'turn', { player: game.turn });
  }

  function land(c, p) {
    resolveTile(c, p);
    if (c.game.phase !== 'action' && c.game.phase !== 'flight') finishMove(c);
  }

  // ===================== 행동 =====================
  const ACTIONS = {
    roll(c, p) {
      const { game } = c;
      const player = game.turn;
      if (game.phase !== 'roll') return;
      game.phase = 'moving';
      game.lastDouble = false;

      const d1 = 1 + Math.floor(c.rng() * 6);
      const d2 = 1 + Math.floor(c.rng() * 6);
      const isDouble = d1 === d2;
      emit(c, 'dice', { player, dice: [d1, d2], isDouble,
        text: `${p.name}: 🎲 ${d1} + ${d2} = ${d1 + d2}${isDouble ? ' (더블!)' : ''}` });

      if (p.jailTurns > 0) {
        if (!isDouble) {
          p.jailTurns--;
          emit(c, 'info', { player, text: `${p.name}: 심사 대기 중 (남은 ${p.jailTurns}턴)` });
          endTurn(c);
          return;
        }
        p.jailTurns = 0;
        emit(c, 'info', { player, text: `${p.name}: 더블로 심사 통과!` });
      } else if (isDouble) {
        game.doubles++;
        if (game.doubles >= 3) {
          emit(c, 'info', { player, text: `${p.name}: 더블 3연속! 출입국 심사대로 🛂` });
          sendToJail(c, p);
          endTurn(c);
          return;
        }
        game.lastDouble = true;
      }

      moveSteps(c, p, d1 + d2);
      land(c, p);
    },

    fly(c, p, { tile }) {
      if (c.game.phase !== 'flight' || !Number.isInteger(tile) || !TILES[tile] || tile === AIRPORT_POS) return;
      c.game.phase = 'moving';
      emit(c, 'fly', { player: c.game.turn, tile, text: `${p.name}: ✈️ ${TILES[tile].name}(으)로 비행` });
      moveSteps(c, p, (tile - p.pos + BOARD_SIZE) % BOARD_SIZE, true);
      land(c, p);
    },

    buy(c, p) {
      if (!canBuy(c.game)) return;
      const tile = p.pos, { name, price } = TILES[tile];
      p.money -= price;
      c.game.cities[tile].owner = c.game.turn;
      emit(c, 'buy', { player: c.game.turn, tile, amount: price, text: `${p.name}: 🏠 ${name} 구매 (${fmt(price)})` });
      finishMove(c);
    },

    build(c, p) {
      if (!canBuild(c.game)) return;
      const tile = p.pos, cost = buildCost(tile), lot = c.game.cities[tile];
      p.money -= cost;
      lot.level++;
      emit(c, 'build', { player: c.game.turn, tile, level: lot.level, amount: cost,
        text: `${p.name}: 🏗️ ${TILES[tile].name} ${lot.level}단계 건설 (${fmt(cost)})` });
      finishMove(c);
    },

    pass(c) {
      if (c.game.phase !== 'action') return;
      emit(c, 'pass', { player: c.game.turn });
      finishMove(c);
    },
  };

  // rng는 0 이상 1 미만의 수를 돌려주는 함수. 테스트할 때 바꿔 끼울 수 있다.
  function act(game, action, rng = Math.random) {
    const c = { game, events: [], rng };
    if (Object.hasOwn(ACTIONS, action.type)) ACTIONS[action.type](c, game.players[game.turn], action);
    return c.events;
  }

  return {
    TILES, START_MONEY, AIRPORT_POS,
    createGame, act, fmt, buildCost, citiesOf, rentOf, canBuy, canBuild,
  };
})();

if (typeof module !== 'undefined') module.exports = Rules;
