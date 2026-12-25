/* =========================================================
   羊羊叠叠乐 (Sheep Stack)
   抖音经典多层堆叠三消：支持单人闯关 / 双人同屏镜像竞速 / 好友同局挑战码
   零外部依赖，严格符合同源静态 CSP。
   ========================================================= */
(function (global) {
  'use strict';

  const GAME_ID = 'sheep-stack';
  const HIGHEST_LVL_KEY = 'sheep_stack_highest_lvl';

  const SYMBOLS = [
    { id: 'cabbage', icon: '🥬', bg: '#dcfce7' },
    { id: 'carrot', icon: '🥕', bg: '#ffedd5' },
    { id: 'yarn', icon: '🧶', bg: '#fce7f3' },
    { id: 'bell', icon: '🔔', bg: '#fef9c3' },
    { id: 'corn', icon: '🌽', bg: '#fef08a' },
    { id: 'milk', icon: '🥛', bg: '#e0f2fe' },
    { id: 'berry', icon: '🍓', bg: '#ffe4e6' },
    { id: 'fire', icon: '🔥', bg: '#fee2e2' },
    { id: 'shroom', icon: '🍄', bg: '#f3e8ff' },
    { id: 'clover', icon: '🍀', bg: '#d1fae5' },
    { id: 'sheep', icon: '🐑', bg: '#f1f5f9' },
    { id: 'wood', icon: '🪵', bg: '#fef3c7' },
  ];

  const kit = global.ArcadeKit;
  const params = kit.parseParams();
  const audio = kit.createAudio('sheep_stack');

  const dom = {
    soloHud: document.getElementById('solo-hud'),
    hudLevelText: document.getElementById('hud-level-text'),
    hudRemain: document.getElementById('hud-remain'),
    btnModeDuel: document.getElementById('btn-mode-duel'),
    btnSfx: document.getElementById('btn-sfx'),
    btnRestart: document.getElementById('btn-restart'),
    seedBanner: document.getElementById('seed-banner'),
    seedRivalText: document.getElementById('seed-rival-text'),
    seedClock: document.getElementById('seed-clock'),
    seedProgress: document.getElementById('seed-progress'),
    soloStage: document.getElementById('solo-stage'),
    soloBoard: document.getElementById('solo-board'),
    soloToast: document.getElementById('solo-toast'),
    soloTempRow: document.getElementById('solo-temp-row'),
    soloDockWrap: document.getElementById('solo-dock-wrap'),
    soloDock: document.getElementById('solo-dock'),
    soloBoosters: document.getElementById('solo-boosters'),
    btnMoveout: document.getElementById('btn-moveout'),
    btnUndo: document.getElementById('btn-undo'),
    btnShuffle: document.getElementById('btn-shuffle'),
    btnSeedPk: document.getElementById('btn-seed-pk'),
    cntMoveout: document.getElementById('cnt-moveout'),
    cntUndo: document.getElementById('cnt-undo'),
    cntShuffle: document.getElementById('cnt-shuffle'),

    duelStage: document.getElementById('duel-stage'),
    p1Panel: document.getElementById('p1-panel'),
    p2Panel: document.getElementById('p2-panel'),
    p1Board: document.getElementById('p1-board'),
    p2Board: document.getElementById('p2-board'),
    p1Dock: document.getElementById('p1-dock'),
    p2Dock: document.getElementById('p2-dock'),
    p1Toast: document.getElementById('p1-toast'),
    p2Toast: document.getElementById('p2-toast'),
    p1NameLabel: document.getElementById('p1-name-label'),
    p2NameLabel: document.getElementById('p2-name-label'),
    p1Remain: document.getElementById('p1-remain'),
    p2Remain: document.getElementById('p2-remain'),
    p2StatusBadge: document.getElementById('p2-status-badge'),
    duelNetPill: document.getElementById('duel-net-pill'),
    btnP1Shuffle: document.getElementById('btn-p1-shuffle'),
    btnP2Shuffle: document.getElementById('btn-p2-shuffle'),
    p1ShufCnt: document.getElementById('p1-shuf-cnt'),
    p2ShufCnt: document.getElementById('p2-shuf-cnt'),
    divP1Name: document.getElementById('div-p1-name'),
    divP2Name: document.getElementById('div-p2-name'),
    divP1Cleared: document.getElementById('div-p1-cleared'),
    divP2Cleared: document.getElementById('div-p2-cleared'),
    duelClock: document.getElementById('duel-clock'),
    btnFlip: document.getElementById('btn-flip'),
    btnDuelSfx: document.getElementById('btn-duel-sfx'),
    btnDuelRestart: document.getElementById('btn-duel-restart'),
    btnBackSolo: document.getElementById('btn-back-solo'),

    modal: document.getElementById('result-modal'),
    modalBadge: document.getElementById('modal-badge'),
    modalTitle: document.getElementById('modal-title'),
    modalDesc: document.getElementById('modal-desc'),
    modalStats: document.getElementById('modal-stats'),
    btnModalShare: document.getElementById('btn-modal-share'),
    btnModalRevive: document.getElementById('btn-modal-revive'),
    btnModalPrimary: document.getElementById('btn-modal-primary'),
    btnModalSecondary: document.getElementById('btn-modal-secondary'),
  };

  let currentMode = params.mode === 'duel-local' ? 'solo' : params.mode;
  let currentSeed = params.seed;
  let activeChallenge = params.challenge;
  let highestLevel = Math.max(1, kit.readBestNumber(HIGHEST_LVL_KEY) || 1);
  let soloLevel = highestLevel;
  let faceFlip = true;
  let roundOver = false;
  let elapsedSec = 0;
  let timerId = null;
  let lastShareCode = '';
  let rivalLive = { score: 0, progress: 0, status: 'ready', finishedScore: null, peerOnline: false, transport: 'connecting' };
  let boardSeq = 0;
  let startsAt = 0;

  let soloBoardState = null;
  let p1State = null;
  let p2State = null;

  function showToast(el, text) {
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add('hidden'), 1300);
  }

  /** 弧线飞牌动画：将点击的牌从桌面坐标平滑抛入木质卡槽目标格 */
  function spawnFlyTile(fromRect, toRect, tile, isFlipped) {
    if (!fromRect || !toRect || fromRect.width < 4 || toRect.width < 4) return;
    const fly = document.createElement('div');
    fly.className = 'fly-tile';
    fly.style.left = `${fromRect.left}px`;
    fly.style.top = `${fromRect.top}px`;
    fly.style.width = `${fromRect.width}px`;
    fly.style.height = `${fromRect.height}px`;
    fly.style.fontSize = `${Math.round(fromRect.width * 0.56)}px`;
    const inner = document.createElement('span');
    inner.className = 'tile-inner';
    inner.style.background = tile.sym.bg;
    inner.textContent = tile.sym.icon;
    fly.appendChild(inner);
    document.body.appendChild(fly);

    const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
    const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
    const scaleX = toRect.width / fromRect.width;
    const scaleY = toRect.height / fromRect.height;
    const midY = dy * 0.42 + (isFlipped ? 26 : -26);
    const rot = isFlipped ? 180 : 0;

    const anim = fly.animate(
      [
        { transform: `translate(0px, 0px) rotate(${rot}deg) scale(1.06)`, opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${midY}px) rotate(${rot + (dx >= 0 ? 8 : -8)}deg) scale(1.12)`, opacity: 1, offset: 0.48 },
        { transform: `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${scaleX.toFixed(2)}, ${scaleY.toFixed(2)})`, opacity: 0.92 },
      ],
      { duration: 170, easing: 'cubic-bezier(0.22, 0.88, 0.36, 1)', fill: 'forwards' },
    );
    anim.onfinish = () => fly.remove();
    setTimeout(() => { if (fly.parentNode) fly.remove(); }, 240);
  }

  /** 三消瞬间在卡槽处绽放彩色星点与连消飘字 */
  function spawnDockBurst(dockEl, matchIndices, comboCount, isFlipped) {
    const slots = dockEl.children;
    const midIndex = matchIndices.length > 0 ? matchIndices[Math.floor(matchIndices.length / 2)] : 1;
    const anchor = slots[midIndex] || dockEl;
    const rect = anchor.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const colors = ['#fef08a', '#4ade80', '#fb923c', '#38bdf8', '#f472b6', '#ffffff'];

    for (let i = 0; i < 14; i += 1) {
      const dot = document.createElement('div');
      dot.className = 'burst-dot';
      dot.style.left = `${cx}px`;
      dot.style.top = `${cy}px`;
      dot.style.background = colors[i % colors.length];
      document.body.appendChild(dot);

      const ang = (Math.PI * 2 * i) / 14 + (Math.random() - 0.5) * 0.35;
      const dist = 28 + Math.random() * 44;
      const tx = Math.cos(ang) * dist;
      const ty = Math.sin(ang) * dist + (isFlipped ? 14 : -14);

      const anim = dot.animate(
        [
          { transform: 'translate(-50%, -50%) scale(1.2)', opacity: 1 },
          { transform: `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(0.15)`, opacity: 0 },
        ],
        { duration: 420 + Math.random() * 140, easing: 'cubic-bezier(0.16, 0.9, 0.3, 1)', fill: 'forwards' },
      );
      anim.onfinish = () => dot.remove();
      setTimeout(() => { if (dot.parentNode) dot.remove(); }, 620);
    }

    const label = document.createElement('div');
    label.className = 'combo-float';
    label.style.left = `${cx}px`;
    label.style.top = `${cy + (isFlipped ? 18 : -18)}px`;
    label.textContent = comboCount >= 3 ? `⚡ 爆消 x${comboCount}!` : comboCount === 2 ? '🔥 连消 x2!' : '✨ 消除 +3';
    document.body.appendChild(label);
    setTimeout(() => label.remove(), 900);
  }

  function shuffleArray(arr, rng) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * 生成保证 3 的倍数、层叠错位的牌堆坐标与花色。
   * 坐标单位为半张牌宽（单张牌占 2×2 网格），相邻层错开 1 格形成逼真叠压！
   */
  function generateLayout(config, rng) {
    const { triples, symbolCount, cols, rows, layers } = config;
    const total = triples * 3;
    const slots = [];

    for (let z = 0; z < layers; z += 1) {
      const offset = z % 2 === 1 ? 1 : 0;
      const maxX = cols * 2 - 2 - offset;
      const maxY = rows * 2 - 2 - offset;
      const layerCoords = [];
      for (let gx = offset; gx <= maxX; gx += 2) {
        for (let gy = offset; gy <= maxY; gy += 2) {
          // 轻微向中心聚集，高层更紧凑形成金字塔感
          const cx = (cols - 1);
          const cy = (rows - 1);
          const dist = Math.hypot((gx - cx) / Math.max(1, cols), (gy - cy) / Math.max(1, rows));
          if (z >= 2 && dist > 1.05 - z * 0.1) continue;
          layerCoords.push({ gx, gy, z });
        }
      }
      shuffleArray(layerCoords, rng);
      slots.push(...layerCoords);
    }

    // 如果候选位不够，补充中心层叠位确保数量充足
    let extraZ = layers;
    while (slots.length < total) {
      const offset = extraZ % 2;
      for (let gx = offset; gx <= cols * 2 - 2 - offset && slots.length < total; gx += 2) {
        for (let gy = offset; gy <= rows * 2 - 2 - offset && slots.length < total; gy += 2) {
          slots.push({ gx, gy, z: extraZ });
        }
      }
      extraZ += 1;
    }

    const chosen = slots.slice(0, total);
    chosen.sort((a, b) => a.z - b.z || a.gy - b.gy || a.gx - b.gx);

    // 构造精确 3 张一组的牌面池，保证百分百可配对
    const chosenSymbols = SYMBOLS.slice(0, Math.min(SYMBOLS.length, symbolCount));
    const faces = [];
    for (let t = 0; t < triples; t += 1) {
      const sym = chosenSymbols[t % chosenSymbols.length];
      faces.push(sym, sym, sym);
    }
    shuffleArray(faces, rng);

    return chosen.map((pos, idx) => ({
      id: idx + 1,
      gx: pos.gx,
      gy: pos.gy,
      z: pos.z,
      sym: faces[idx],
      status: 'board', // 'board' | 'dock' | 'temp' | 'cleared'
      fogUntil: 0,
    }));
  }

  function cloneTiles(tiles) {
    return tiles.map((t) => ({ ...t }));
  }

  function levelConfigFor(level) {
    if (level === 1) return { triples: 6, symbolCount: 4, cols: 4, rows: 4, layers: 2 };
    if (level === 2) return { triples: 15, symbolCount: 6, cols: 5, rows: 5, layers: 4 };
    if (level === 3) return { triples: 22, symbolCount: 8, cols: 5, rows: 6, layers: 5 };
    const triples = Math.min(34, 22 + (level - 3) * 3);
    const symbolCount = Math.min(12, 8 + Math.floor((level - 2) / 2));
    return { triples, symbolCount, cols: 6, rows: 6, layers: 6 };
  }

  class StackBoard {
    constructor(options) {
      this.boardEl = options.boardEl;
      this.dockEl = options.dockEl;
      this.tempRowEl = options.tempRowEl || null;
      this.toastEl = options.toastEl || null;
      this.dockLimit = options.dockLimit || 7;
      this.isFlipped = options.isFlipped || (() => false);
      this.cols = options.cols;
      this.rows = options.rows;
      this.tiles = options.tiles;
      this.totalCount = options.tiles.length;
      this.rng = options.rng;
      this.onUpdate = options.onUpdate || (() => {});
      this.onCombo = options.onCombo || (() => {});
      this.onWin = options.onWin || (() => {});
      this.onLose = options.onLose || (() => {});

      this.dock = [];
      this.temp = [];
      this.history = [];
      this.clearedCount = 0;
      this.comboCount = 0;
      this.lastMatchAt = 0;
      this.boosters = options.boosters || { moveout: 2, undo: 2, shuffle: 2 };
      this.revivedOnce = false;
      this.locked = false;

      // 每局牌位固定，只有状态和花色变化。撤回后沿用同一组遮挡关系。
      this.blockers = new Map();
      this.boardEl.replaceChildren();
      this.dockEl.replaceChildren();
      this.slots = Array.from({ length: this.dockLimit }, () => {
        const slot = document.createElement('div');
        slot.className = 'dock-slot';
        this.dockEl.appendChild(slot);
        return slot;
      });
      this.buttons = this.tiles.map((tile) => {
        this.blockers.set(tile, this.tiles.filter(other => other.z > tile.z &&
          Math.abs(other.gx - tile.gx) < 2 && Math.abs(other.gy - tile.gy) < 2));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'card-tile';
        btn.style.zIndex = String(tile.z * 10 + 1);
        const inner = document.createElement('span');
        inner.className = 'tile-inner';
        btn.appendChild(inner);
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.pickTile(tile, btn);
        });
        this.boardEl.appendChild(btn);
        return btn;
      });
      this.render();
      this.layoutTiles();
    }

    isCovered(tile) {
      return tile.status === 'board' && this.blockers.get(tile).some(other => other.status === 'board');
    }

    remainingCount() {
      return this.totalCount - this.clearedCount;
    }

    exportSnapshot(seq) {
      const now = Date.now();
      const removedIds = [];
      const fogIds = [];
      for (let i = 0; i < this.tiles.length; i += 1) {
        const t = this.tiles[i];
        if (t.status !== 'board') removedIds.push(t.id);
        else if (t.fogUntil > now) fogIds.push(t.id);
      }
      return {
        kind: 'sheep-stack',
        seq,
        removedIds,
        fogIds,
        // 洗牌使用本机随机数，此后的全量快照按牌 ID 保留牌面，允许中间帧丢失。
        ...(this.boosters.shuffle === 0 ? { faces: this.tiles.map((tile) => tile.sym.id) } : {}),
        dock: this.dock.map((t) => t.sym.id),
      };
    }

    applyRemoteSnapshot(board) {
      if (board?.kind !== 'sheep-stack' || board.seq <= (this.remoteSeq || 0)) return;
      this.remoteSeq = board.seq;
      this.boosters.shuffle = board.faces ? 0 : 1;
      const removed = new Set(Array.isArray(board.removedIds) ? board.removedIds : []);
      const fogged = new Set(Array.isArray(board.fogIds) ? board.fogIds : []);
      const future = Date.now() + 2400;
      if (fogged.size) setTimeout(() => this.render(), 2450);
      for (let i = 0; i < this.tiles.length; i += 1) {
        const t = this.tiles[i];
        t.status = removed.has(t.id) ? 'cleared' : 'board';
        if (board.faces) t.sym = SYMBOLS.find((sym) => sym.id === board.faces[t.id - 1]) || t.sym;
        t.fogUntil = fogged.has(t.id) ? (t.fogUntil || future) : 0;
      }
      const dockIds = Array.isArray(board.dock) ? board.dock : [];
      this.dock = dockIds.slice(0, this.dockLimit).map((symId, idx) => ({
        id: 9000 + idx,
        sym: SYMBOLS.find((s) => s.id === symId) || SYMBOLS[0],
      }));
      this.clearedCount = Math.max(0, removed.size - this.dock.length);
      this.render();
    }

    applyFogAttack(count) {
      const openTiles = this.tiles.filter((t) => t.status === 'board' && !this.isCovered(t));
      if (openTiles.length === 0) return;
      shuffleArray(openTiles, Math.random);
      const expire = Date.now() + 2400;
      for (let i = 0; i < Math.min(count, openTiles.length); i += 1) {
        openTiles[i].fogUntil = expire;
      }
      audio.playAttack();
      showToast(this.toastEl, '☁️ 对手放来云雾干扰！');
      this.render();
      setTimeout(() => {
        if (!roundOver && p1State === this) {
          this.render();
          this.onUpdate();
        }
      }, 2450);
    }

    pickTile(tile, sourceEl) {
      if (roundOver || this.locked) return;
      if (tile.status === 'board' && this.isCovered(tile)) {
        audio.playWall();
        return;
      }
      if (this.dock.length >= this.dockLimit) return;

      const fromRect = sourceEl ? sourceEl.getBoundingClientRect() : null;

      audio.unlock();
      audio.playTap();

      const prevStatus = tile.status;
      if (prevStatus === 'temp') {
        const idx = this.temp.indexOf(tile);
        if (idx >= 0) this.temp.splice(idx, 1);
      }

      tile.status = 'dock';
      tile.fogUntil = 0;
      this.history.push({ tile, prevStatus });

      // 同花色自动靠拢插入
      let insertAt = this.dock.length;
      for (let i = this.dock.length - 1; i >= 0; i -= 1) {
        if (this.dock[i].sym.id === tile.sym.id) {
          insertAt = i + 1;
          break;
        }
      }
      this.dock.splice(insertAt, 0, tile);

      // 计算卡槽目标格位置并播放弧线飞牌动效
      const targetSlot = this.dockEl.children[insertAt];
      if (fromRect && targetSlot) {
        spawnFlyTile(fromRect, targetSlot.getBoundingClientRect(), tile, this.isFlipped());
      }

      // 检测是否凑齐 3 张相同
      const sameTiles = this.dock.filter((t) => t.sym.id === tile.sym.id);
      if (sameTiles.length >= 3) {
        const toClear = sameTiles.slice(0, 3);
        const matchIndices = toClear.map((t) => this.dock.indexOf(t)).filter((i) => i >= 0);
        const now = Date.now();
        this.comboCount = now - this.lastMatchAt < 4000 ? this.comboCount + 1 : 1;
        this.lastMatchAt = now;

        this.render(toClear.map((t) => t.id));
        spawnDockBurst(this.dockEl, matchIndices, this.comboCount, this.isFlipped());
        audio.playPop(this.comboCount);
        this.locked = true;

        setTimeout(() => {
          this.locked = false;
          const clearSet = new Set(toClear.map((t) => t.id));
          this.dock = this.dock.filter((t) => !clearSet.has(t.id));
          toClear.forEach((t) => { t.status = 'cleared'; });
          this.clearedCount += 3;
          this.history = this.history.filter((h) => !clearSet.has(h.tile.id));

          if (this.comboCount >= 2) {
            showToast(this.toastEl, `🔥 连消 x${this.comboCount}！`);
            this.onCombo(this.comboCount);
          }

          this.render();
          this.onUpdate();

          if (this.clearedCount >= this.totalCount) {
            this.onWin();
          }
        }, 180);
        return;
      }

      this.render();
      this.onUpdate();

      if (this.dock.length >= this.dockLimit) {
        this.onLose();
      }
    }

    useMoveOut() {
      if (roundOver || this.locked || this.boosters.moveout <= 0) return false;
      if (this.dock.length === 0) {
        showToast(this.toastEl, '卡槽还是空的哦');
        return false;
      }
      const count = Math.min(3, this.dock.length);
      const moved = this.dock.splice(0, count);
      moved.forEach((t) => {
        t.status = 'temp';
        this.temp.push(t);
      });
      this.boosters.moveout -= 1;
      audio.playPop(2);
      showToast(this.toastEl, `📤 已移出 ${count} 张到暂存区`);
      this.render();
      this.onUpdate();
      return true;
    }

    useRevive() {
      const count = Math.min(3, this.dock.length);
      if (count === 0) return false;
      const moved = this.dock.splice(0, count);
      moved.forEach((t) => {
        t.status = 'temp';
        this.temp.push(t);
      });
      this.revivedOnce = true;
      roundOver = false;
      audio.playWin();
      showToast(this.toastEl, '✨ 复活成功！继续冲关');
      this.render();
      this.onUpdate();
      return true;
    }

    useUndo() {
      if (roundOver || this.locked || this.boosters.undo <= 0) return false;
      const last = this.history.pop();
      if (!last) {
        showToast(this.toastEl, '没有可撤回的步骤啦');
        return false;
      }
      const idx = this.dock.indexOf(last.tile);
      if (idx >= 0) this.dock.splice(idx, 1);
      last.tile.status = last.prevStatus;
      if (last.prevStatus === 'temp') this.temp.push(last.tile);
      this.boosters.undo -= 1;
      audio.playTap();
      showToast(this.toastEl, '↩️ 已撤回一步');
      this.render();
      this.onUpdate();
      return true;
    }

    useShuffle() {
      if (roundOver || this.locked || this.boosters.shuffle <= 0) return false;
      const onBoard = this.tiles.filter((t) => t.status === 'board');
      if (onBoard.length <= 1) return false;
      const faces = onBoard.map((t) => t.sym);
      shuffleArray(faces, Math.random);
      onBoard.forEach((t, i) => {
        t.sym = faces[i];
        t.fogUntil = 0;
      });
      this.boosters.shuffle -= 1;
      audio.playPop(3);
      showToast(this.toastEl, '🔀 牌面已全部重新洗牌！');
      this.render();
      this.onUpdate();
      return true;
    }

    layoutTiles() {
      const rect = this.boardEl.getBoundingClientRect();
      const bw = Math.max(180, rect.width || 320);
      const bh = Math.max(140, rect.height || 320);

      // 计算单张牌像素尺寸，保证完整居中落入画幅
      const unitW = bw / (this.cols * 2 + 0.6);
      const unitH = bh / (this.rows * 2 + 0.8);
      const unit = Math.min(unitW, unitH);
      const tileW = Math.max(30, Math.min(54, Math.floor(unit * 1.94)));
      const tileH = Math.round(tileW * 1.08);
      const gridTotalW = (this.cols * 2 - 2) * unit + tileW;
      const gridTotalH = (this.rows * 2 - 2) * unit + tileH;
      const offsetX = Math.max(4, (bw - gridTotalW) / 2);
      const offsetY = Math.max(4, (bh - gridTotalH) / 2);

      this.tiles.forEach((tile, index) => {
        const btn = this.buttons[index];
        btn.style.width = `${tileW}px`;
        btn.style.height = `${tileH}px`;
        btn.style.left = `${Math.round(offsetX + tile.gx * unit)}px`;
        btn.style.top = `${Math.round(offsetY + tile.gy * unit - tile.z * 2)}px`;
        btn.style.fontSize = `${Math.round(tileW * 0.56)}px`;
      });
    }

    render(matchingIds) {
      const now = Date.now();
      this.tiles.forEach((tile, index) => {
        const btn = this.buttons[index];
        btn.classList.toggle('hidden', tile.status !== 'board');
        if (tile.status !== 'board') return;
        btn.classList.toggle('blocked', this.isCovered(tile));
        btn.classList.toggle('fogged', tile.fogUntil > now);
        if (btn.getAttribute('aria-label') !== tile.sym.id) {
          btn.setAttribute('aria-label', tile.sym.id);
          btn.firstChild.style.background = tile.sym.bg;
          btn.firstChild.textContent = tile.sym.icon;
        }
      });

      // 渲染临时移出区
      if (this.tempRowEl && (this.tempRowEl.childElementCount !== this.temp.length ||
          this.tempRowEl.classList.contains('hidden') !== (this.temp.length === 0))) {
        if (this.temp.length > 0) {
          this.tempRowEl.classList.remove('hidden');
          this.tempRowEl.innerHTML = '';
          this.temp.forEach((tile) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'card-tile temp-tile';
            const inner = document.createElement('span');
            inner.className = 'tile-inner';
            inner.style.background = tile.sym.bg;
            inner.textContent = tile.sym.icon;
            btn.appendChild(inner);
            btn.addEventListener('pointerdown', (e) => {
              e.preventDefault();
              this.pickTile(tile, btn);
            });
            this.tempRowEl.appendChild(btn);
          });
        } else {
          this.tempRowEl.classList.add('hidden');
          this.tempRowEl.innerHTML = '';
        }
        this.layoutTiles();
      }

      this.slots.forEach((slot, i) => {
        const tile = this.dock[i];
        if (!tile) {
          if (slot.firstChild) slot.replaceChildren();
          return;
        }
        let el = slot.firstChild;
        if (!el) {
          el = document.createElement('div');
          el.className = 'dock-tile';
          const inner = document.createElement('span');
          inner.className = 'tile-inner';
          el.appendChild(inner);
          slot.appendChild(el);
        }
        el.classList.toggle('matching', Boolean(matchingIds?.includes(tile.id)));
        if (el.firstChild.textContent !== tile.sym.icon) {
          el.firstChild.style.background = tile.sym.bg;
          el.firstChild.textContent = tile.sym.icon;
        }
      });
    }
  }

  // ===== Lifecycle & UI =====
  function stopClock() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startClock() {
    stopClock();
    elapsedSec = 0;
    dom.seedClock.textContent = '0s';
    dom.duelClock.textContent = '0s';
    timerId = setInterval(() => {
      if (roundOver) return;
      elapsedSec = startsAt ? Math.max(0, Math.floor((Date.now() - startsAt) / 1000)) : elapsedSec + 1;
      dom.seedClock.textContent = `${elapsedSec}s`;
      dom.duelClock.textContent = `${elapsedSec}s`;
    }, 1000);
  }

  function updateSfxButtons() {
    const icon = audio.isEnabled() ? '🔊' : '🔇';
    dom.btnSfx.textContent = icon;
    dom.btnDuelSfx.textContent = icon;
  }

  function isDuelRaceMode() {
    return currentMode === 'duel-online' || currentMode === 'duel-seed';
  }

  function pushOnlineRaceState(force, overrideStatus, finishedScore) {
    const activeBoard = currentMode === 'duel-online' ? p1State : soloBoardState;
    if (currentMode !== 'duel-online' || !params.duelId || !activeBoard) return;
    const cleared = activeBoard.clearedCount;
    const total = Math.max(1, activeBoard.totalCount);
    const pct = Math.round((cleared / total) * 100);
    const remaining = activeBoard.remainingCount();
    const status = overrideStatus || (remaining <= 9 ? 'danger' : 'playing');
    boardSeq += 1;
    kit.postBridge(GAME_ID, 'duel-live-state', {
      score: cleared,
      progress: pct,
      remaining,
      status,
      ...(typeof finishedScore === 'number' ? { finishedScore } : {}),
      board: activeBoard.exportSnapshot(boardSeq),
      immediate: Boolean(force),
    });
  }

  function syncSoloHud() {
    if (!soloBoardState) return;
    dom.hudRemain.textContent = String(soloBoardState.remainingCount());
    dom.cntMoveout.textContent = String(soloBoardState.boosters.moveout);
    dom.cntUndo.textContent = String(soloBoardState.boosters.undo);
    dom.cntShuffle.textContent = String(soloBoardState.boosters.shuffle);
    dom.btnMoveout.disabled = soloBoardState.boosters.moveout <= 0;
    dom.btnUndo.disabled = soloBoardState.boosters.undo <= 0;
    dom.btnShuffle.disabled = soloBoardState.boosters.shuffle <= 0;

    if (currentMode === 'duel-online') {
      const total = Math.max(1, soloBoardState.totalCount);
      const myCleared = soloBoardState.clearedCount;
      const pct = Math.round((myCleared / total) * 100);
      dom.seedProgress.style.width = `${pct}%`;
      const tag =
        rivalLive.status === 'finished'
          ? `🏁 ${params.p2}已清盘`
          : rivalLive.status === 'overflow'
            ? `💥 ${params.p2}爆槽`
            : rivalLive.status === 'danger'
              ? `🔥 ${params.p2}快清盘`
              : rivalLive.peerOnline
                ? '⚡ 双机竞速中'
                : '📡 等待对手进场';
      dom.seedRivalText.textContent = `${params.p1} ${myCleared}/${total} VS ${rivalLive.score}/${total} ${params.p2} · ${tag}`;
      pushOnlineRaceState(false);
    } else if (currentMode === 'duel-seed') {
      const pct = Math.round((soloBoardState.clearedCount / soloBoardState.totalCount) * 100);
      dom.seedProgress.style.width = `${pct}%`;
      if (activeChallenge) {
        dom.seedRivalText.textContent = `挑战 ${activeChallenge.challenger}（用时 ${activeChallenge.score}s）· 已清 ${pct}%`;
      } else {
        dom.seedRivalText.textContent = params.duelId
          ? `⚔️ 双机镜像 PK：${params.p1} VS ${params.p2} · 已清 ${pct}%`
          : `同局镜像挑战（种子 #${currentSeed % 10000}）· 已清 ${pct}%`;
      }
    }
  }

  function syncDuelHud() {
    if (!p1State || !p2State) return;
    dom.p1Remain.textContent = String(p1State.remainingCount());
    const rivalCleared = p2State.clearedCount;
    const rivalRemain = Math.max(0, p2State.totalCount - rivalCleared);
    dom.p2Remain.textContent = String(rivalRemain);
    dom.divP1Cleared.textContent = String(p1State.clearedCount);
    dom.divP2Cleared.textContent = String(rivalCleared);
    dom.p1ShufCnt.textContent = String(p1State.boosters.shuffle);
    dom.p2ShufCnt.textContent = String(p2State.boosters.shuffle);
    dom.btnP1Shuffle.disabled = p1State.boosters.shuffle <= 0;
    dom.btnP2Shuffle.disabled = true;

    if (dom.p2StatusBadge) {
      dom.p2StatusBadge.textContent =
        rivalLive.status === 'finished'
          ? '🏁 已清盘'
          : rivalLive.status === 'overflow'
            ? '💥 爆槽'
            : rivalLive.status === 'danger'
              ? '🔥 快清盘'
              : rivalLive.peerOnline
                ? '👀 实时观战'
                : '📡 等待对手';
    }
    if (dom.duelNetPill) {
      dom.duelNetPill.textContent =
        rivalLive.transport === 'p2p' ? '⚡直连' : rivalLive.peerOnline ? '🌐联机' : '📡';
    }
  }

  function renderStats(items) {
    dom.modalStats.innerHTML = '';
    items.forEach((item) => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const label = document.createElement('span');
      label.textContent = item.label;
      const val = document.createElement('strong');
      val.textContent = item.value;
      box.appendChild(label);
      box.appendChild(val);
      dom.modalStats.appendChild(box);
    });
  }

  function startMode(mode, options) {
    const opts = options || {};
    roundOver = false;
    currentMode = mode;
    dom.modal.classList.add('hidden');
    dom.btnModalRevive.classList.add('hidden');
    dom.btnModalShare.classList.add('hidden');

    if (opts.seed) currentSeed = opts.seed;
    else if (!isDuelRaceMode() || !opts.keepSeed) currentSeed = kit.randomSeed();
    if (opts.clearChallenge) activeChallenge = null;

    if (mode === 'duel-local') {
      currentMode = 'solo';
    }

    if (currentMode === 'duel-online') {
      // 双机上下分屏实时竞速：上方对手镜像牌桌与卡槽（直立只读），下方我方操控牌桌
      dom.soloHud.classList.add('hidden');
      dom.seedBanner.classList.add('hidden');
      dom.soloStage.classList.add('hidden');
      dom.soloTempRow.classList.add('hidden');
      dom.soloDockWrap.classList.add('hidden');
      dom.soloBoosters.classList.add('hidden');
      dom.duelStage.classList.remove('hidden');

      dom.p1NameLabel.textContent = `${params.p1} · 我方`;
      dom.p2NameLabel.textContent = `👀 ${params.p2}`;
      dom.divP1Name.textContent = params.p1;
      dom.divP2Name.textContent = params.p2;
      dom.p2Panel.classList.remove('face-flip');

      const duelCfg = { triples: 12, symbolCount: 6, cols: 5, rows: 3, layers: 3 };
      const templateTiles = generateLayout(duelCfg, kit.createRng(currentSeed));

      p1State = new StackBoard({
        boardEl: dom.p1Board,
        dockEl: dom.p1Dock,
        toastEl: dom.p1Toast,
        dockLimit: 7,
        cols: duelCfg.cols,
        rows: duelCfg.rows,
        tiles: cloneTiles(templateTiles),
        rng: kit.createRng(currentSeed + 1),
        boosters: { moveout: 0, undo: 0, shuffle: 1 },
        onUpdate: () => {
          syncDuelHud();
          pushOnlineRaceState(true);
        },
        onCombo: () => {
          if (params.duelId) {
            kit.postBridge(GAME_ID, 'duel-attack', { kind: 'fog', power: 2 });
            showToast(dom.p1Toast, `☁️ 向 ${params.p2} 释放云雾干扰！`);
          }
        },
        onWin: () => finishSolo(true),
        onLose: () => finishSolo(false),
      });

      p2State = new StackBoard({
        boardEl: dom.p2Board,
        dockEl: dom.p2Dock,
        toastEl: dom.p2Toast,
        dockLimit: 7,
        cols: duelCfg.cols,
        rows: duelCfg.rows,
        tiles: cloneTiles(templateTiles),
        rng: kit.createRng(currentSeed + 2),
        boosters: { moveout: 0, undo: 0, shuffle: 0 },
      });

      syncDuelHud();
      roundOver = true;
      return;
    }

    // Solo / Friend Seed PK（全屏单桌）
    dom.duelStage.classList.add('hidden');
    dom.soloHud.classList.remove('hidden');
    dom.soloStage.classList.remove('hidden');
    dom.soloDockWrap.classList.remove('hidden');
    dom.soloBoosters.classList.remove('hidden');

    const isRace = currentMode === 'duel-seed';
    dom.seedBanner.classList.toggle('hidden', !isRace);
    dom.btnModeDuel.classList.remove('hidden');
    dom.btnRestart.classList.remove('hidden');
    dom.btnSeedPk.classList.remove('hidden');

    const cfg = isRace
      ? { triples: 15, symbolCount: 6, cols: 5, rows: 5, layers: 4 }
      : levelConfigFor(soloLevel);

    dom.hudLevelText.textContent = isRace ? '镜像 PK' : `第 ${soloLevel} 关`;
    const layoutSeed = isRace ? currentSeed : soloLevel * 9187 + 1337;
    const tiles = generateLayout(cfg, kit.createRng(layoutSeed));

    soloBoardState = new StackBoard({
      boardEl: dom.soloBoard,
      dockEl: dom.soloDock,
      tempRowEl: dom.soloTempRow,
      toastEl: dom.soloToast,
      dockLimit: 7,
      cols: cfg.cols,
      rows: cfg.rows,
      tiles,
      rng: kit.createRng(layoutSeed + 7),
      boosters: isRace ? { moveout: 1, undo: 1, shuffle: 1 } : { moveout: 2, undo: 2, shuffle: 2 },
      onUpdate: syncSoloHud,
      onWin: () => finishSolo(true),
      onLose: () => finishSolo(false),
    });

    syncSoloHud();
    startClock();
  }

  function applyOnlineResolvedModal(payload) {
    const myScore = typeof payload.myScore === 'number' ? payload.myScore : 0;
    const rivalScore = typeof payload.rivalScore === 'number' ? payload.rivalScore : 0;
    const outcome = payload.outcome || (myScore > rivalScore ? 'win' : myScore < rivalScore ? 'lose' : 'draw');
    if (outcome === 'win') audio.playWin();
    else audio.playLose();

    dom.btnModalShare.classList.add('hidden');
    dom.btnModalRevive.classList.add('hidden');
    dom.modalBadge.textContent = '双机镜像竞速结算';
    dom.modalTitle.textContent =
      outcome === 'win'
        ? '🏆 你赢得竞速胜利！'
        : outcome === 'lose'
          ? '惜败一筹！'
          : '🤝 难分高下平局！';
    dom.modalDesc.textContent =
      outcome === 'win'
        ? `你以综合分 ${myScore} : ${rivalScore} 战胜 ${params.p2}，战绩已同步至双人账簿！`
        : outcome === 'lose'
          ? `${params.p2} 以综合分 ${rivalScore} : ${myScore} 领先，再约一局复仇吧！`
          : `双方打成平手（${myScore} 分），再来一局决出胜负！`;
    renderStats([
      { label: `${params.p1} 战绩分`, value: String(myScore) },
      { label: `${params.p2} 战绩分`, value: String(rivalScore) },
    ]);
    dom.btnModalPrimary.textContent = '⚔️ 再约一局双机对战';
    dom.btnModalSecondary.textContent = '返回游戏大厅';
    dom.modal.classList.remove('hidden');
  }

  function finishSolo(won) {
    if (roundOver) return;
    roundOver = true;
    stopClock();

    const activeBoard = currentMode === 'duel-online' ? p1State : soloBoardState;
    const cleared = activeBoard ? activeBoard.clearedCount : 0;
    const total = activeBoard ? activeBoard.totalCount : 1;

    if (currentMode === 'duel-online' && params.duelId) {
      elapsedSec = Math.max(0, Math.floor((Date.now() - startsAt) / 1000));
      if (won) audio.playWin();
      else audio.playLose();
      const duelScore = won ? Math.max(100, 1000 - elapsedSec * 5) : cleared;
      pushOnlineRaceState(true, won ? 'finished' : 'overflow', duelScore);

      dom.btnModalShare.classList.add('hidden');
      dom.btnModalRevive.classList.add('hidden');
      dom.modalBadge.textContent = '双机镜像竞速完赛';
      dom.modalTitle.textContent = won ? `🐑 ${elapsedSec}s 极速清盘！` : '卡槽爆满啦';
      dom.modalDesc.textContent = `正在提交成绩，请稍候。`;
      renderStats([
        { label: '已消除', value: `${cleared}/${total}` },
        { label: '用时', value: `${elapsedSec}s` },
      ]);
      dom.btnModalPrimary.textContent = '⚔️ 再约一局双机对战';
      dom.btnModalSecondary.textContent = '返回游戏大厅';
      dom.modal.classList.remove('hidden');

      kit.postBridge(GAME_ID, 'duel-finish', {
        mode: 'duel-online',
        duelId: params.duelId,
        p1Name: params.p1,
        p2Name: params.p2,
        p1Score: duelScore,
        p2Score: 0,
        score: duelScore,
        winner: 'draw',
      });
      return;
    }

    if (currentMode === 'duel-seed') {
      if (won) {
        lastShareCode = kit.encodeChallenge({
          slug: GAME_ID,
          seed: currentSeed,
          challenger: params.p1,
          score: Math.max(1, elapsedSec),
          metric: 'time',
        });
        dom.btnModalShare.classList.remove('hidden');
      }

      if (activeChallenge) {
        const rivalTime = activeChallenge.score;
        const winner = !won ? 'p2' : elapsedSec < rivalTime ? 'p1' : elapsedSec > rivalTime ? 'p2' : 'draw';
        if (winner === 'p1') audio.playWin();
        else audio.playLose();

        dom.modalBadge.textContent = '好友镜像 PK 结算';
        dom.modalTitle.textContent =
          winner === 'p1' ? '🎉 极速通关胜出！' : winner === 'draw' ? '🤝 毫秒不差平局！' : '惜败一筹！';
        dom.modalDesc.textContent = won
          ? `同一套堆叠牌局，你用时 ${elapsedSec} 秒清盘！`
          : `卡槽爆满未能清盘，共消除了 ${cleared}/${total} 张。`;
        renderStats([
          { label: '你的用时', value: won ? `${elapsedSec}s` : '未清盘' },
          { label: `${activeChallenge.challenger} 用时`, value: `${rivalTime}s` },
        ]);
        dom.btnModalPrimary.textContent = '同局再战一次';
        dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';

        kit.postBridge(GAME_ID, 'duel-finish', {
          mode: 'duel-seed',
          p1Name: params.p1,
          p2Name: activeChallenge.challenger,
          p1Score: won ? Math.max(1, 300 - elapsedSec) : cleared,
          p2Score: Math.max(1, 300 - rivalTime),
          winner,
        });
      } else {
        if (won) audio.playWin();
        else audio.playLose();
        dom.modalBadge.textContent = params.duelId ? '双机镜像 PK 完赛' : '镜像挑战完成';
        dom.modalTitle.textContent = won ? `🐑 ${elapsedSec}s 极速清盘！` : '卡槽爆满啦';
        dom.modalDesc.textContent = params.duelId
          ? '本局成绩已自动上报，等待另一位记账成员完赛后即刻公布胜负！'
          : won
            ? '复制下方同局挑战码发给好友，看看谁能在自己手机上更快清空同一副牌！'
            : '差一点就能清盘，再试一次挑战更快速度吧！';
        renderStats([
          { label: '已消除', value: `${cleared}/${total}` },
          { label: '用时', value: `${elapsedSec}s` },
        ]);
        dom.btnModalPrimary.textContent = '再来一局';
        dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';

        if (params.duelId) {
          const duelScore = won ? Math.max(100, 1000 - elapsedSec * 5) : cleared;
          kit.postBridge(GAME_ID, 'duel-finish', {
            mode: 'duel-seed',
            duelId: params.duelId,
            p1Name: params.p1,
            p2Name: params.p2,
            p1Score: duelScore,
            p2Score: 0,
            score: duelScore,
            winner: 'draw',
          });
        }
      }

      dom.modal.classList.remove('hidden');
      return;
    }

    // Normal Solo Campaign
    if (won) {
      audio.playWin();
      highestLevel = kit.saveBestNumber(HIGHEST_LVL_KEY, soloLevel + 1);
      dom.modalBadge.textContent = `第 ${soloLevel} 关通关`;
      dom.modalTitle.textContent = soloLevel === 1 ? '🎉 有手就行！' : '🐑 羊群王者！';
      dom.modalDesc.textContent = `仅用时 ${elapsedSec} 秒就清空了全部 ${total} 张牧场牌！`;
      renderStats([
        { label: '本关用时', value: `${elapsedSec}s` },
        { label: '已解锁关卡', value: `第 ${highestLevel} 关` },
      ]);
      dom.btnModalPrimary.textContent = `挑战第 ${soloLevel + 1} 关 →`;
      dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';
    } else {
      audio.playLose();
      dom.modalBadge.textContent = '卡槽爆满';
      dom.modalTitle.textContent = '差一点就过了！';
      dom.modalDesc.textContent = `已消除 ${cleared}/${total} 张，还差最后几组！`;
      renderStats([
        { label: '已消除', value: `${cleared}/${total}` },
        { label: '本关用时', value: `${elapsedSec}s` },
      ]);
      if (soloBoardState && !soloBoardState.revivedOnce) {
        dom.btnModalRevive.classList.remove('hidden');
      }
      dom.btnModalPrimary.textContent = '重新挑战本关';
      dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';
    }

    dom.modal.classList.remove('hidden');
  }

  function finishDuel(winner, reason) {
    if (roundOver) return;
    roundOver = true;
    stopClock();
    audio.playWin();

    const p1Cleared = p1State ? p1State.clearedCount : 0;
    const p2Cleared = p2State ? p2State.clearedCount : 0;

    dom.modalBadge.textContent = '双人镜像竞速结算';
    dom.modalTitle.textContent = `🏆 ${winner === 'p1' ? params.p1 : params.p2} 获胜！`;
    dom.modalDesc.textContent = `${reason} 全程用时 ${elapsedSec} 秒。`;
    renderStats([
      { label: `${params.p1} 已消`, value: `${p1Cleared} 张` },
      { label: `${params.p2} 已消`, value: `${p2Cleared} 张` },
    ]);
    dom.btnModalPrimary.textContent = '⚔️ 再战一局';
    dom.btnModalSecondary.textContent = '切回单人闯关';
    dom.modal.classList.remove('hidden');

    kit.postBridge(GAME_ID, 'duel-finish', {
      mode: 'duel-local',
      duelId: params.duelId || undefined,
      p1Name: params.p1,
      p2Name: params.p2,
      p1Score: p1Cleared,
      p2Score: p2Cleared,
      winner,
    });
  }

  // ===== Event Bindings =====
  dom.btnSfx.addEventListener('click', () => { audio.toggleSfx(); updateSfxButtons(); });
  dom.btnDuelSfx.addEventListener('click', () => { audio.toggleSfx(); updateSfxButtons(); });

  dom.btnRestart.addEventListener('click', () => {
    audio.playTap();
    startMode(currentMode, { keepSeed: Boolean(activeChallenge) });
  });
  dom.btnModeDuel.addEventListener('click', () => {
    audio.playTap();
    kit.postBridge(GAME_ID, 'request-duel', {});
  });
  dom.btnBackSolo.addEventListener('click', () => { audio.playTap(); startMode('solo', { clearChallenge: true }); });
  dom.btnDuelRestart.addEventListener('click', () => {
    audio.playTap();
    kit.postBridge(GAME_ID, 'request-duel', {});
  });

  dom.btnFlip.addEventListener('click', () => {
    audio.playTap();
    faceFlip = !faceFlip;
    dom.p2Panel.classList.toggle('face-flip', faceFlip);
    showToast(dom.p2Toast, faceFlip ? '已切换：面对面翻转' : '已切换：同向直立');
  });

  dom.btnMoveout.addEventListener('click', () => { if (soloBoardState) soloBoardState.useMoveOut(); });
  dom.btnUndo.addEventListener('click', () => { if (soloBoardState) soloBoardState.useUndo(); });
  dom.btnShuffle.addEventListener('click', () => { if (soloBoardState) soloBoardState.useShuffle(); });
  dom.btnSeedPk.addEventListener('click', () => { audio.playTap(); startMode('duel-seed', { clearChallenge: true }); });

  dom.btnP1Shuffle.addEventListener('click', () => { if (p1State) p1State.useShuffle(); });
  dom.btnP2Shuffle.addEventListener('click', () => { if (p2State) p2State.useShuffle(); });

  dom.btnModalRevive.addEventListener('click', () => {
    if (soloBoardState && soloBoardState.useRevive()) {
      dom.modal.classList.add('hidden');
      startClock();
    }
  });

  dom.btnModalShare.addEventListener('click', async () => {
    if (!lastShareCode) return;
    audio.playTap();
    kit.postBridge(GAME_ID, 'duel-share', { challengeCode: lastShareCode });
    const copied = await kit.copyText(lastShareCode);
    dom.btnModalShare.textContent = copied ? '✅ 挑战码已复制！' : `挑战码：${lastShareCode}`;
    setTimeout(() => {
      dom.btnModalShare.textContent = '📩 复制同局镜像挑战码';
    }, 2200);
  });

  dom.btnModalPrimary.addEventListener('click', () => {
    audio.playTap();
    if (currentMode === 'duel-online') {
      kit.postBridge(GAME_ID, 'request-duel', {});
      return;
    }
    if (currentMode === 'solo' && soloBoardState && soloBoardState.remainingCount() === 0) {
      soloLevel += 1;
    }
    startMode(currentMode, { keepSeed: Boolean(activeChallenge) });
  });

  dom.btnModalSecondary.addEventListener('click', () => {
    audio.playTap();
    if (currentMode === 'duel-online') {
      kit.postBridge(GAME_ID, 'request-exit', {});
      return;
    }
    kit.postBridge(GAME_ID, 'request-duel', {});
  });

  if (typeof kit.onHostMessage === 'function') {
    kit.onHostMessage(GAME_ID, (type, payload) => {
      if (currentMode !== 'duel-online') return;
      if (type === 'duel-start' && !startsAt) {
        startsAt = payload.startsAt;
        roundOver = false;
        startClock();
        pushOnlineRaceState(true, 'playing');
        return;
      }
      if (type === 'duel-submitted') {
        dom.modalDesc.textContent = '成绩已提交，等待对方完赛。';
        return;
      }
      if (type === 'duel-connection') {
        rivalLive.peerOnline = Boolean(payload.peerOnline);
        if (typeof payload.transport === 'string') rivalLive.transport = payload.transport;
        syncDuelHud();
        return;
      }
      if (type === 'duel-remote-state') {
        rivalLive.peerOnline = true;
        if (typeof payload.score === 'number') rivalLive.score = payload.score;
        if (typeof payload.progress === 'number') rivalLive.progress = payload.progress;
        if (typeof payload.status === 'string') rivalLive.status = payload.status;
        if (typeof payload.finishedScore === 'number') rivalLive.finishedScore = payload.finishedScore;
        if (payload.board && p2State) {
          p2State.applyRemoteSnapshot(payload.board);
        }
        syncDuelHud();
        return;
      }
      if (type === 'duel-remote-attack' && !roundOver && p1State) {
        p1State.applyFogAttack(Math.max(1, Math.min(4, Number(payload.power) || 2)));
        pushOnlineRaceState(true);
        return;
      }
      if (type === 'duel-resolved') {
        roundOver = true;
        stopClock();
        applyOnlineResolvedModal(payload);
      }
    });
  }

  window.addEventListener('resize', () => {
    if (currentMode === 'duel-online') {
      if (p1State) p1State.layoutTiles();
      if (p2State) p2State.layoutTiles();
    } else if (soloBoardState) {
      soloBoardState.layoutTiles();
    }
  });

  // Boot
  updateSfxButtons();
  startMode(currentMode, { seed: currentSeed, keepSeed: true });
  kit.postBridge(GAME_ID, 'ready', { mode: currentMode });
})(window);
