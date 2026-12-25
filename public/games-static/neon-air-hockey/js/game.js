/* =========================================================
   霓虹冰球大作战 (Neon Air Hockey)
   双机实时联机对战（WebRTC P2P 直连 + HTTP 中继兜底） + 3 档智能 AI + 霓虹物理弹射 & 狂欢道具
   零外部依赖，严格符合同源静态 CSP。
   ========================================================= */
(function (global) {
  'use strict';

  const GAME_ID = 'neon-air-hockey';
  const WINS_KEY = 'neon_hockey_best_wins';
  const WIN_SCORE = 7;

  const kit = global.ArcadeKit;
  const params = kit.parseParams();
  const audio = kit.createAudio('neon_hockey');

  const isOnlineDuel = params.mode === 'duel-online' && Boolean(params.duelId);
  const isHost = isOnlineDuel && params.role !== 'opponent';
  const isGuest = isOnlineDuel && params.role === 'opponent';

  const dom = {
    canvas: document.getElementById('rink-canvas'),
    btnMode2P: document.getElementById('btn-mode-2p'),
    btnModeAI: document.getElementById('btn-mode-ai'),
    onlineStatusPill: document.getElementById('online-status-pill'),
    aiLevelGroup: document.getElementById('ai-level-group'),
    btnAiEasy: document.getElementById('btn-ai-easy'),
    btnAiMid: document.getElementById('btn-ai-mid'),
    btnAiHard: document.getElementById('btn-ai-hard'),
    btnPowerups: document.getElementById('btn-powerups'),
    btnSfx: document.getElementById('btn-sfx'),
    btnRestart: document.getElementById('btn-restart'),
    labelP1: document.getElementById('label-p1'),
    labelP2: document.getElementById('label-p2'),
    hudP2: document.querySelector('.hud-p2'),
    buffP1: document.getElementById('buff-p1'),
    buffP2: document.getElementById('buff-p2'),
    centerBanner: document.getElementById('center-banner'),
    modal: document.getElementById('result-modal'),
    modalBadge: document.getElementById('modal-badge'),
    modalTitle: document.getElementById('modal-title'),
    modalDesc: document.getElementById('modal-desc'),
    modalStats: document.getElementById('modal-stats'),
    btnRematch: document.getElementById('btn-rematch'),
    btnSwitchMode: document.getElementById('btn-switch-mode'),
  };

  const ctx = dom.canvas.getContext('2d');
  const rink = document.createElement('canvas');
  let rinkDirty = true;

  // Logical rink dimensions
  let W = 360;
  let H = 640;
  let PAD = 14;
  let BASE_GOAL_W = 132;
  let BASE_MALLET_R = 29;
  let PUCK_R = 17;

  let aiDifficulty = 'mid'; // 'easy' | 'mid' | 'hard'
  let powerupsEnabled = true;
  let aiWinStreak = 0;
  let bestAiWins = kit.readBestNumber(WINS_KEY);

  // p1 始终是当前手机屏幕下方（我方），p2 始终是屏幕上方（对手 / AI）
  let p1Score = 0;
  let p2Score = 0;
  let maxPuckSpeed = 0;
  let matchOver = false;
  let pauseTimer = 0;
  let shakeTimer = 0;
  let goalFlash = { color: '#38bdf8', alpha: 0 };
  let lastTs = 0;
  let rafId = 0;

  // 双机联机状态
  let netTransport = 'connecting'; // 'connecting' | 'p2p' | 'relay'
  let peerOnline = false;
  let waitingForPeer = isOnlineDuel;
  let lastNetSendAt = 0;
  let lastRemotePuckHit = 'none';
  let remotePuckTarget = null;

  const p1 = {
    x: 180, y: 520, vx: 0, vy: 0,
    tx: 180, ty: 520, r: 29,
    pointerId: null,
    bigTimer: 0,
    wideGoalTimer: 0,
  };

  const p2 = {
    x: 180, y: 120, vx: 0, vy: 0,
    tx: 180, ty: 120, r: 29,
    pointerId: null,
    bigTimer: 0,
    wideGoalTimer: 0,
  };

  const puck = {
    x: 180, y: 320, vx: 0, vy: 0,
    lastHit: 'none', // 'p1' | 'p2' | 'none'
    turboTimer: 0,
    trail: [],
  };

  let activePowerup = null;
  let powerupCooldown = 6.5;
  const sparks = [];
  const rings = [];

  const keys = {
    w: false, a: false, s: false, d: false,
    up: false, down: false, left: false, right: false,
  };

  const POWERUP_TYPES = [
    { id: 'turbo', icon: '⚡', color: '#facc15', label: '极速球' },
    { id: 'big', icon: '🛡️', color: '#4ade80', label: '巨型拍' },
    { id: 'wide', icon: '🎯', color: '#c084fc', label: '宽门陷阱' },
  ];

  const AI_PROFILES = {
    easy: { speed: 290, attackAggro: 0.45, error: 26 },
    mid: { speed: 470, attackAggro: 0.72, error: 11 },
    hard: { speed: 690, attackAggro: 0.92, error: 3 },
  };

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function resize() {
    const rect = dom.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    dom.canvas.width = Math.round(rect.width * dpr);
    dom.canvas.height = Math.round(rect.height * dpr);
    rink.width = dom.canvas.width;
    rink.height = dom.canvas.height;
    rinkDirty = true;
    W = rect.width;
    H = rect.height;
    PAD = Math.max(10, Math.round(Math.min(W, H) * 0.032));
    BASE_GOAL_W = Math.round(W * 0.37);
    BASE_MALLET_R = Math.max(22, Math.min(36, Math.round(Math.min(W, H) * 0.075)));
    PUCK_R = Math.max(13, Math.min(22, Math.round(BASE_MALLET_R * 0.58)));

    p1.r = p1.bigTimer > 0 ? BASE_MALLET_R * 1.32 : BASE_MALLET_R;
    p2.r = p2.bigTimer > 0 ? BASE_MALLET_R * 1.32 : BASE_MALLET_R;
    clampMallet(p1, true);
    clampMallet(p2, false);
    puck.x = Math.max(PAD + PUCK_R, Math.min(W - PAD - PUCK_R, puck.x));
    puck.y = Math.max(PAD + PUCK_R, Math.min(H - PAD - PUCK_R, puck.y));
    if (matchOver) render();
  }

  function clampMallet(m, isBottom) {
    m.x = Math.max(PAD + m.r, Math.min(W - PAD - m.r, m.x));
    m.tx = Math.max(PAD + m.r, Math.min(W - PAD - m.r, m.tx));
    if (isBottom) {
      const minY = H * 0.5 + m.r + 3;
      const maxY = H - PAD - m.r;
      m.y = Math.max(minY, Math.min(maxY, m.y));
      m.ty = Math.max(minY, Math.min(maxY, m.ty));
    } else {
      const minY = PAD + m.r;
      const maxY = H * 0.5 - m.r - 3;
      m.y = Math.max(minY, Math.min(maxY, m.y));
      m.ty = Math.max(minY, Math.min(maxY, m.ty));
    }
  }

  function showBanner(text, durationMs) {
    dom.centerBanner.textContent = text;
    dom.centerBanner.classList.remove('hidden');
    clearTimeout(dom.centerBanner._t);
    if (durationMs) {
      dom.centerBanner._t = setTimeout(() => {
        dom.centerBanner.classList.add('hidden');
      }, durationMs);
    }
  }

  function hideBanner() {
    clearTimeout(dom.centerBanner._t);
    dom.centerBanner.classList.add('hidden');
  }

  function spawnSparks(x, y, color, count, speedScale) {
    for (let i = 0; i < count; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (80 + Math.random() * 240) * (speedScale || 1);
      sparks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        size: 2 + Math.random() * 2.8,
        life: 0.25 + Math.random() * 0.24,
        maxLife: 0.5,
      });
    }
  }

  function spawnRing(x, y, color, maxR) {
    rings.push({ x, y, color, r: 8, maxR: maxR || 55, life: 0.32, maxLife: 0.32 });
  }

  function resetPositions(serveTo) {
    p1.x = W * 0.5; p1.y = H * 0.82; p1.tx = p1.x; p1.ty = p1.y; p1.vx = 0; p1.vy = 0;
    p2.x = W * 0.5; p2.y = H * 0.18; p2.tx = p2.x; p2.ty = p2.y; p2.vx = 0; p2.vy = 0;
    puck.x = W * 0.5;
    puck.y = serveTo === 'p1' ? H * 0.62 : serveTo === 'p2' ? H * 0.38 : H * 0.5;
    puck.vx = 0;
    puck.vy = 0;
    puck.trail = [];
    puck.lastHit = 'none';
    puck.turboTimer = 0;
  }

  function syncTopBarUI() {
    if (isOnlineDuel) {
      dom.btnModeAI.classList.add('hidden');
      dom.btnMode2P.classList.add('hidden');
      dom.aiLevelGroup.classList.add('hidden');
      dom.btnRestart.classList.add('hidden');
      dom.onlineStatusPill.classList.remove('hidden');
      dom.onlineStatusPill.textContent =
        netTransport === 'p2p'
          ? '⚡ 实时直连'
          : peerOnline
            ? '🌐 联机同步'
            : '📡 等待对手';
      if (isGuest) {
        dom.btnPowerups.classList.add('hidden');
      }
    } else {
      dom.btnModeAI.classList.remove('hidden');
      dom.btnMode2P.classList.remove('hidden');
      dom.onlineStatusPill.classList.add('hidden');
      dom.aiLevelGroup.classList.remove('hidden');
      dom.btnRestart.classList.remove('hidden');
      dom.btnModeAI.classList.add('active');
      dom.btnMode2P.classList.remove('active');
      [dom.btnAiEasy, dom.btnAiMid, dom.btnAiHard].forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.diff === aiDifficulty);
      });
    }

    dom.btnPowerups.classList.toggle('active', powerupsEnabled);
    dom.btnPowerups.textContent = powerupsEnabled ? '⚡道具开' : '⚡道具关';
    dom.btnSfx.textContent = audio.isEnabled() ? '🔊' : '🔇';

    dom.labelP1.textContent = `${params.p1} · ${p1Score}`;
    const p2Title = isOnlineDuel
      ? params.p2
      : aiDifficulty === 'easy'
        ? 'AI 新手'
        : aiDifficulty === 'hard'
          ? 'AI 球王'
          : 'AI 高手';
    dom.labelP2.textContent = `${p2Title} · ${p2Score}`;
    if (dom.hudP2) {
      dom.hudP2.classList.remove('face-flip');
    }
    syncBuffChips();
  }

  function syncBuffChips() {
    const p1Text = [];
    if (!matchOver && p1Score === WIN_SCORE - 1) p1Text.push('🔥 赛点');
    if (p1.bigTimer > 0) p1Text.push(`🛡️巨拍 ${Math.ceil(p1.bigTimer)}s`);
    if (p1.wideGoalTimer > 0) p1Text.push(`⚠️宽门 ${Math.ceil(p1.wideGoalTimer)}s`);
    dom.buffP1.textContent = p1Text.join(' ');
    dom.buffP1.classList.toggle('hidden', p1Text.length === 0);

    const p2Text = [];
    if (!matchOver && p2Score === WIN_SCORE - 1) p2Text.push('🔥 赛点');
    if (p2.bigTimer > 0) p2Text.push(`🛡️巨拍 ${Math.ceil(p2.bigTimer)}s`);
    if (p2.wideGoalTimer > 0) p2Text.push(`⚠️宽门 ${Math.ceil(p2.wideGoalTimer)}s`);
    dom.buffP2.textContent = p2Text.join(' ');
    dom.buffP2.classList.toggle('hidden', p2Text.length === 0);
  }

  function emitHostSnapshot(force) {
    if (!isHost) return;
    const now = performance.now();
    const minGap = netTransport === 'p2p' ? 25 : 80;
    if (!force && now - lastNetSendAt < minGap) return;
    lastNetSendAt = now;

    kit.postBridge(GAME_ID, 'duel-rtc-send', {
      mx: clamp01(p1.x / Math.max(1, W)),
      my: clamp01(p1.y / Math.max(1, H)),
      puck: {
        x: clamp01(puck.x / Math.max(1, W)),
        y: clamp01(puck.y / Math.max(1, H)),
        vx: puck.vx / Math.max(1, W),
        vy: puck.vy / Math.max(1, H),
        lastHit: puck.lastHit,
        turbo: Number(puck.turboTimer.toFixed(2)),
      },
      p1Score,
      p2Score,
      p1Big: Number(p1.bigTimer.toFixed(1)),
      p2Big: Number(p2.bigTimer.toFixed(1)),
      p1Wide: Number(p1.wideGoalTimer.toFixed(1)),
      p2Wide: Number(p2.wideGoalTimer.toFixed(1)),
      powerup: activePowerup
        ? {
            id: activePowerup.id,
            x: clamp01(activePowerup.x / Math.max(1, W)),
            y: clamp01(activePowerup.y / Math.max(1, H)),
          }
        : null,
      paused: pauseTimer > 0 || waitingForPeer,
      matchOver,
      winner: matchOver ? (p1Score >= WIN_SCORE ? 'p1' : 'p2') : null,
    });
  }

  function emitGuestInput(force) {
    if (!isGuest) return;
    const now = performance.now();
    const minGap = netTransport === 'p2p' ? 25 : 80;
    if (!force && now - lastNetSendAt < minGap) return;
    lastNetSendAt = now;

    // 客机在自己屏幕下方控制球拍，发给房主时做 180° 坐标映射到房主的上半场
    kit.postBridge(GAME_ID, 'duel-rtc-send', {
      mx: clamp01(1 - p1.tx / Math.max(1, W)),
      my: clamp01(1 - p1.ty / Math.max(1, H)),
    });
  }

  function activatePeerStart() {
    if (!waitingForPeer) return;
    waitingForPeer = false;
    pauseTimer = 0.85;
    audio.playCountdown(true);
    showBanner('⚡ 对手已就位 · 开球！', 950);
    if (isHost) emitHostSnapshot(true);
  }

  function startMatch() {
    if (!rafId) {
      lastTs = 0;
      rafId = requestAnimationFrame(loop);
    }
    goalFlash.alpha = shakeTimer = 0;
    sparks.length = rings.length = 0;
    rinkDirty = true;
    matchOver = false;
    p1Score = 0;
    p2Score = 0;
    maxPuckSpeed = 0;
    p1.bigTimer = 0; p1.wideGoalTimer = 0;
    p2.bigTimer = 0; p2.wideGoalTimer = 0;
    activePowerup = null;
    powerupCooldown = 6;
    remotePuckTarget = null;
    dom.modal.classList.add('hidden');
    syncTopBarUI();
    resize();
    resetPositions('center');

    if (isOnlineDuel) {
      waitingForPeer = !peerOnline;
      if (waitingForPeer) {
        showBanner('📡 等待对手进场…');
      } else {
        pauseTimer = 0.9;
        audio.playCountdown(true);
        showBanner('GO! 开球', 950);
      }
      if (isHost) emitHostSnapshot(true);
      if (isGuest) emitGuestInput(true);
      return;
    }

    pauseTimer = 1.0;
    audio.playCountdown(true);
    showBanner('GO! 开球', 950);
  }

  function triggerGoalEffects(scorer) {
    rinkDirty = true;
    syncTopBarUI();
    audio.playGoal();
    shakeTimer = 0.35;
    const isMyGoal = scorer === 'p1';
    const color = isMyGoal ? '#fb7185' : '#38bdf8';
    goalFlash = { color, alpha: 0.42 };
    spawnSparks(puck.x, isMyGoal ? PAD + 8 : H - PAD - 8, color, 26, 1.3);
    spawnRing(puck.x, isMyGoal ? PAD + 8 : H - PAD - 8, color, 110);
  }

  function handleGoal(scorer) {
    if (matchOver) return;
    if (scorer === 'p1') p1Score += 1;
    else p2Score += 1;

    triggerGoalEffects(scorer);

    if (isHost) {
      kit.postBridge(GAME_ID, 'duel-live-state', {
        score: p1Score,
        progress: Math.round((p1Score / WIN_SCORE) * 100),
        status: 'playing',
        immediate: true,
      });
    }

    if (p1Score >= WIN_SCORE || p2Score >= WIN_SCORE) {
      finishMatch(p1Score >= WIN_SCORE ? 'p1' : 'p2');
      return;
    }

    const who = scorer === 'p1' ? params.p1 : (isOnlineDuel ? params.p2 : 'AI');
    showBanner(`GOAL! ${who} +1`, 1050);
    resetPositions(scorer === 'p1' ? 'p2' : 'p1');
    pauseTimer = 0.95;
    if (isHost) emitHostSnapshot(true);
  }

  function finishMatch(winner, skipBridgeSubmit) {
    if (matchOver) return;
    matchOver = true;
    hideBanner();
    const p2Name = isOnlineDuel ? params.p2 : 'AI 对手';
    const winnerName = winner === 'p1' ? params.p1 : p2Name;

    if (winner === 'p1') {
      audio.playWin();
      if (!isOnlineDuel) {
        aiWinStreak += 1;
        bestAiWins = kit.saveBestNumber(WINS_KEY, aiWinStreak);
      }
    } else {
      audio.playLose();
      if (!isOnlineDuel) aiWinStreak = 0;
    }

    dom.modalBadge.textContent = isOnlineDuel ? '双机实时冰球结算' : 'SOLO AI MATCH';
    dom.modalTitle.textContent =
      isOnlineDuel
        ? (winner === 'p1' ? '🏆 你赢得了胜利！' : `🏆 ${winnerName} 获胜！`)
        : `🏆 ${winnerName} 获胜！`;
    dom.modalDesc.textContent = isOnlineDuel
      ? `${params.p1} ${p1Score} : ${p2Score} ${params.p2}，战绩已同步至双人账簿！`
      : winner === 'p1'
        ? `击败 ${p2Name}！当前 AI 连胜 ${aiWinStreak} 场（最高 ${bestAiWins} 连胜）。`
        : 'AI 险胜一筹，调整手感立刻复仇！';

    dom.modalStats.innerHTML = '';
    const stats = [
      { label: `${params.p1} 得分`, value: String(p1Score) },
      { label: `${p2Name} 得分`, value: String(p2Score) },
    ];
    stats.forEach((s) => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const sp = document.createElement('span');
      sp.textContent = s.label;
      const st = document.createElement('strong');
      st.textContent = s.value;
      box.appendChild(sp);
      box.appendChild(st);
      dom.modalStats.appendChild(box);
    });

    if (isOnlineDuel) {
      dom.btnRematch.textContent = '⚔️ 再约一局双机对战';
      dom.btnSwitchMode.textContent = '返回小游戏大厅';
    } else {
      dom.btnRematch.textContent = '⚔️ 再来一局';
      dom.btnSwitchMode.textContent = '📱 邀请好友双机对战';
    }
    dom.modal.classList.remove('hidden');

    if (isHost) {
      emitHostSnapshot(true);
    }

    if (isHost && !skipBridgeSubmit) {
      kit.postBridge(GAME_ID, 'duel-finish', {
        mode: 'duel-online',
        duelId: params.duelId || undefined,
        p1Name: params.p1,
        p2Name: params.p2,
        p1Score,
        p2Score,
        winner,
      });
    }
  }

  // ===== Pointer Controls (Bottom half ONLY — each phone operates its own side!) =====
  function canvasPoint(e) {
    const rect = dom.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * W,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * H,
    };
  }

  dom.canvas.addEventListener('pointerdown', (e) => {
    if (matchOver) return;
    audio.unlock();
    const pt = canvasPoint(e);
    if (p1.pointerId === null) {
      p1.pointerId = e.pointerId;
      p1.tx = pt.x;
      p1.ty = Math.max(H * 0.5 + p1.r + 3, pt.y);
      clampMallet(p1, true);
      try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      if (isGuest) emitGuestInput(true);
    }
  });

  dom.canvas.addEventListener('pointermove', (e) => {
    if (matchOver) return;
    if (e.pointerId !== p1.pointerId) return;
    const pt = canvasPoint(e);
    p1.tx = pt.x;
    p1.ty = Math.max(H * 0.5 + p1.r + 3, pt.y);
    clampMallet(p1, true);
    if (isGuest) emitGuestInput(false);
  });

  function releasePointer(e) {
    if (e.pointerId === p1.pointerId) p1.pointerId = null;
  }

  dom.canvas.addEventListener('pointerup', releasePointer);
  dom.canvas.addEventListener('pointercancel', releasePointer);

  // ===== AI Controller (for Solo Mode) =====
  function updateAI(dt) {
    const prof = AI_PROFILES[aiDifficulty] || AI_PROFILES.mid;
    let targetX = W * 0.5;
    let targetY = PAD + p2.r + 28;

    const puckInTop = puck.y < H * 0.52;
    const comingUp = puck.vy < -15;

    if (puckInTop) {
      if (puck.y >= p2.y - 6) {
        targetX = puck.x + Math.sin(performance.now() * 0.004) * prof.error;
        targetY = Math.min(H * 0.5 - p2.r - 4, puck.y + 8);
      } else {
        targetX = puck.x + (puck.x < W * 0.5 ? 42 : -42);
        targetY = Math.max(PAD + p2.r + 6, puck.y - 24);
      }
    } else if (comingUp) {
      const timeToReach = Math.max(0, (puck.y - (PAD + p2.r + 42)) / Math.max(40, -puck.vy));
      let predX = puck.x + puck.vx * timeToReach * prof.attackAggro;
      while (predX < PAD || predX > W - PAD) {
        if (predX < PAD) predX = PAD + (PAD - predX);
        if (predX > W - PAD) predX = (W - PAD) - (predX - (W - PAD));
      }
      targetX = predX;
      targetY = PAD + p2.r + 36;
    } else {
      targetX = W * 0.5 + (puck.x - W * 0.5) * 0.38;
      targetY = PAD + p2.r + 34;
    }

    const dx = targetX - p2.x;
    const dy = targetY - p2.y;
    const dist = Math.hypot(dx, dy);
    const maxStep = prof.speed * dt;
    if (dist > 1) {
      const step = Math.min(dist, maxStep);
      p2.tx = p2.x + (dx / dist) * step;
      p2.ty = p2.y + (dy / dist) * step;
    }
    clampMallet(p2, false);
  }

  // ===== Physics Step (Solo AI & Online Host) =====
  function collideMallet(m, who) {
    const dx = puck.x - m.x;
    const dy = puck.y - m.y;
    const minDist = m.r + PUCK_R;
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist || distSq === 0) return;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;

    const overlap = minDist - dist;
    puck.x += nx * (overlap + 0.8);
    puck.y += ny * (overlap + 0.8);

    const rvx = puck.vx - m.vx;
    const rvy = puck.vy - m.vy;
    const vn = rvx * nx + rvy * ny;

    if (vn < 0) {
      const restitution = 0.88;
      const impulse = -(1 + restitution) * vn;
      puck.vx += impulse * nx + m.vx * 0.32;
      puck.vy += impulse * ny + m.vy * 0.32;
    } else {
      puck.vx += nx * 160 + m.vx * 0.45;
      puck.vy += ny * 160 + m.vy * 0.45;
    }

    const spd = Math.hypot(puck.vx, puck.vy);
    const maxSpd = puck.turboTimer > 0 ? 1280 : 1020;
    const minSpd = 210;
    if (spd < minSpd && spd > 0.1) {
      puck.vx = (puck.vx / spd) * minSpd;
      puck.vy = (puck.vy / spd) * minSpd;
    } else if (spd > maxSpd) {
      puck.vx = (puck.vx / spd) * maxSpd;
      puck.vy = (puck.vy / spd) * maxSpd;
    }

    const finalSpd = Math.hypot(puck.vx, puck.vy);
    if (finalSpd > maxPuckSpeed) maxPuckSpeed = finalSpd;

    puck.lastHit = who;
    const color = who === 'p1' ? '#fb7185' : '#38bdf8';
    const power = Math.min(1, finalSpd / 900);
    audio.playHit(power);
    spawnSparks(m.x + nx * m.r, m.y + ny * m.r, color, 8 + Math.round(power * 10), 0.7 + power * 0.6);
    spawnRing(m.x + nx * m.r, m.y + ny * m.r, color, 34 + power * 36);
    if (power > 0.75) shakeTimer = Math.max(shakeTimer, 0.12);
  }

  function applyPowerup(pu) {
    rinkDirty = true;
    const owner = puck.lastHit === 'p2' ? 'p2' : 'p1';
    const opp = owner === 'p1' ? p2 : p1;
    const self = owner === 'p1' ? p1 : p2;

    if (pu.id === 'turbo') {
      puck.turboTimer = 5;
      puck.vx *= 1.35;
      puck.vy *= 1.35;
      showBanner('⚡ 极速充能球！', 950);
    } else if (pu.id === 'big') {
      self.bigTimer = 7.5;
      self.r = BASE_MALLET_R * 1.32;
      clampMallet(self, owner === 'p1');
      showBanner(`🛡️ ${owner === 'p1' ? params.p1 : (isOnlineDuel ? params.p2 : 'AI')} 巨型球拍！`, 950);
    } else if (pu.id === 'wide') {
      opp.wideGoalTimer = 7.5;
      showBanner('🎯 对手球门变宽！', 950);
    }

    audio.playPop(4);
    spawnSparks(pu.x, pu.y, pu.color, 18, 1.1);
    spawnRing(pu.x, pu.y, pu.color, 72);
    syncBuffChips();
  }

  function stepGuest(dt) {
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    // 客机本地键盘控制己方球拍
    const kbSpeed = 520 * dt;
    if (keys.a || keys.left) p1.tx -= kbSpeed;
    if (keys.d || keys.right) p1.tx += kbSpeed;
    if (keys.w || keys.up) p1.ty -= kbSpeed;
    if (keys.s || keys.down) p1.ty += kbSpeed;
    clampMallet(p1, true);

    const selfLerp = Math.min(1, dt * 32);
    const oppLerp = Math.min(1, dt * 20);
    p1.x += (p1.tx - p1.x) * selfLerp;
    p1.y += (p1.ty - p1.y) * selfLerp;
    p2.x += (p2.tx - p2.x) * oppLerp;
    p2.y += (p2.ty - p2.y) * oppLerp;

    if (activePowerup) activePowerup.phase += dt * 4;

    if (!matchOver && !waitingForPeer) {
      // 本地速度外推 + 平滑逼近房主权威球位，避免帧间抖动
      puck.x += puck.vx * dt;
      puck.y += puck.vy * dt;
      if (remotePuckTarget) {
        const blend = Math.min(1, dt * 18);
        puck.x += (remotePuckTarget.x - puck.x) * blend;
        puck.y += (remotePuckTarget.y - puck.y) * blend;
      }
      puck.x = Math.max(PAD + PUCK_R, Math.min(W - PAD - PUCK_R, puck.x));
      puck.y = Math.max(PAD + PUCK_R, Math.min(H - PAD - PUCK_R, puck.y));
      puck.trail.push({ x: puck.x, y: puck.y });
      if (puck.trail.length > 14) puck.trail.shift();
      emitGuestInput(false);
    }

    updateFx(dt);
  }

  function step(dt) {
    if (isGuest) {
      stepGuest(dt);
      return;
    }

    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    // Local player keyboard movement (WASD or Arrow keys)
    const kbSpeed = 520 * dt;
    if (keys.a || keys.left) p1.tx -= kbSpeed;
    if (keys.d || keys.right) p1.tx += kbSpeed;
    if (keys.w || keys.up) p1.ty -= kbSpeed;
    if (keys.s || keys.down) p1.ty += kbSpeed;
    clampMallet(p1, true);

    if (!isOnlineDuel && !matchOver && pauseTimer <= 0) {
      updateAI(dt);
    }

    // Update buff timers
    let buffChanged = false;
    for (let idx = 0; idx < 2; idx++) {
      const m = idx === 0 ? p1 : p2;
      if (m.bigTimer > 0) {
        const seconds = Math.ceil(m.bigTimer);
        m.bigTimer = Math.max(0, m.bigTimer - dt);
        if (m.bigTimer === 0) {
          m.r = BASE_MALLET_R;
          clampMallet(m, idx === 0);
        }
        if (seconds !== Math.ceil(m.bigTimer)) buffChanged = true;
      }
      if (m.wideGoalTimer > 0) {
        const seconds = Math.ceil(m.wideGoalTimer);
        m.wideGoalTimer = Math.max(0, m.wideGoalTimer - dt);
        if (m.wideGoalTimer === 0) rinkDirty = true;
        if (seconds !== Math.ceil(m.wideGoalTimer)) buffChanged = true;
      }
    }
    if (puck.turboTimer > 0) puck.turboTimer = Math.max(0, puck.turboTimer - dt);
    if (buffChanged) syncBuffChips();

    const prevP1X = p1.x, prevP1Y = p1.y;
    const prevP2X = p2.x, prevP2Y = p2.y;
    const lerp = Math.min(1, dt * 30);
    p1.x += (p1.tx - p1.x) * lerp;
    p1.y += (p1.ty - p1.y) * lerp;
    p2.x += (p2.tx - p2.x) * lerp;
    p2.y += (p2.ty - p2.y) * lerp;
    p1.vx = (p1.x - prevP1X) / Math.max(0.001, dt);
    p1.vy = (p1.y - prevP1Y) / Math.max(0.001, dt);
    p2.vx = (p2.x - prevP2X) / Math.max(0.001, dt);
    p2.vy = (p2.y - prevP2Y) / Math.max(0.001, dt);

    if (matchOver) {
      updateFx(dt);
      return;
    }

    if (waitingForPeer) {
      updateFx(dt);
      emitHostSnapshot(false);
      return;
    }

    if (pauseTimer > 0) {
      pauseTimer = Math.max(0, pauseTimer - dt);
      updateFx(dt);
      if (isHost) emitHostSnapshot(false);
      return;
    }

    // Powerup spawn
    if (powerupsEnabled && !activePowerup) {
      powerupCooldown -= dt;
      if (powerupCooldown <= 0) {
        const pick = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
        activePowerup = {
          ...pick,
          x: PAD + 52 + Math.random() * Math.max(20, W - 2 * PAD - 104),
          y: H * 0.5 + (Math.random() - 0.5) * 90,
          r: 18,
          phase: 0,
        };
        powerupCooldown = 8.5 + Math.random() * 4;
      }
    } else if (!powerupsEnabled) {
      activePowerup = null;
    }

    if (activePowerup) {
      activePowerup.phase += dt * 4;
    }

    const subSteps = 8;
    const subDt = dt / subSteps;
    const p1GoalHalf = (p1.wideGoalTimer > 0 ? BASE_GOAL_W * 1.36 : BASE_GOAL_W) * 0.5;
    const p2GoalHalf = (p2.wideGoalTimer > 0 ? BASE_GOAL_W * 1.36 : BASE_GOAL_W) * 0.5;

    for (let s = 0; s < subSteps; s += 1) {
      puck.x += puck.vx * subDt;
      puck.y += puck.vy * subDt;
      puck.vx *= 0.9992;
      puck.vy *= 0.9992;

      if (puck.x - PUCK_R < PAD) {
        puck.x = PAD + PUCK_R;
        puck.vx = Math.abs(puck.vx) * 0.94;
        audio.playWall();
        spawnSparks(PAD, puck.y, '#94a3b8', 5, 0.5);
      } else if (puck.x + PUCK_R > W - PAD) {
        puck.x = W - PAD - PUCK_R;
        puck.vx = -Math.abs(puck.vx) * 0.94;
        audio.playWall();
        spawnSparks(W - PAD, puck.y, '#94a3b8', 5, 0.5);
      }

      const inP2Goal = Math.abs(puck.x - W * 0.5) < p2GoalHalf - PUCK_R * 0.25;
      if (puck.y - PUCK_R < PAD) {
        if (inP2Goal) {
          if (puck.y < PAD - PUCK_R * 0.5) {
            handleGoal('p1');
            return;
          }
        } else {
          puck.y = PAD + PUCK_R;
          puck.vy = Math.abs(puck.vy) * 0.94;
          audio.playWall();
          spawnSparks(puck.x, PAD, '#38bdf8', 5, 0.5);
        }
      }

      const inP1Goal = Math.abs(puck.x - W * 0.5) < p1GoalHalf - PUCK_R * 0.25;
      if (puck.y + PUCK_R > H - PAD) {
        if (inP1Goal) {
          if (puck.y > H - PAD + PUCK_R * 0.5) {
            handleGoal('p2');
            return;
          }
        } else {
          puck.y = H - PAD - PUCK_R;
          puck.vy = -Math.abs(puck.vy) * 0.94;
          audio.playWall();
          spawnSparks(puck.x, H - PAD, '#fb7185', 5, 0.5);
        }
      }

      collideMallet(p1, 'p1');
      collideMallet(p2, 'p2');

      if (activePowerup) {
        const pdx = puck.x - activePowerup.x;
        const pdy = puck.y - activePowerup.y;
        const pr = PUCK_R + activePowerup.r;
        if (pdx * pdx + pdy * pdy < pr * pr) {
          const picked = activePowerup;
          activePowerup = null;
          applyPowerup(picked);
        }
      }
    }

    puck.trail.push({ x: puck.x, y: puck.y });
    if (puck.trail.length > 14) puck.trail.shift();

    updateFx(dt);
    if (isHost) emitHostSnapshot(false);
  }

  function updateFx(dt) {
    if (goalFlash.alpha > 0) {
      goalFlash.alpha = Math.max(0, goalFlash.alpha - dt * 1.15);
    }
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const sp = sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) { sparks.splice(i, 1); continue; }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 0.94;
      sp.vy *= 0.94;
    }
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const rg = rings[i];
      rg.life -= dt;
      if (rg.life <= 0) { rings.splice(i, 1); continue; }
      rg.r += (rg.maxR - rg.r) * Math.min(1, dt * 10);
    }
  }

  // ===== Render Neon Rink =====
  function drawMallet(m, primary, glow) {
    ctx.save();
    ctx.shadowBlur = 18;
    ctx.shadowColor = glow;

    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = primary;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = primary;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(m.x - m.r * 0.12, m.y - m.r * 0.12, m.r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fill();
    ctx.restore();
  }

  function paintRink(rctx, dpr, p1GoalHalf, p2GoalHalf) {
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rctx.clearRect(0, 0, W, H);

    rctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    rctx.lineWidth = 1;
    for (let gx = PAD; gx < W - PAD; gx += 32) {
      rctx.beginPath(); rctx.moveTo(gx, PAD); rctx.lineTo(gx, H - PAD); rctx.stroke();
    }
    for (let gy = PAD; gy < H - PAD; gy += 32) {
      rctx.beginPath(); rctx.moveTo(PAD, gy); rctx.lineTo(W - PAD, gy); rctx.stroke();
    }

    // Watermark scores (both upright since each phone faces its own player!)
    rctx.save();
    rctx.textAlign = 'center';
    rctx.textBaseline = 'middle';
    rctx.font = `900 ${Math.round(Math.min(W, H) * 0.19)}px sans-serif`;

    rctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    rctx.fillText(String(p2Score), W * 0.5, H * 0.31);

    rctx.fillStyle = 'rgba(251, 113, 133, 0.14)';
    rctx.fillText(String(p1Score), W * 0.5, H * 0.69);
    rctx.restore();

    rctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    rctx.lineWidth = 2;
    rctx.beginPath();
    rctx.moveTo(PAD, H * 0.5);
    rctx.lineTo(W - PAD, H * 0.5);
    rctx.stroke();

    rctx.beginPath();
    rctx.arc(W * 0.5, H * 0.5, Math.min(W, H) * 0.14, 0, Math.PI * 2);
    rctx.stroke();

    // Top half border (Opponent Cyan)
    rctx.save();
    rctx.lineWidth = 4;
    rctx.lineCap = 'round';
    rctx.strokeStyle = '#38bdf8';
    rctx.shadowBlur = 12;
    rctx.shadowColor = '#0ea5e9';
    rctx.beginPath();
    rctx.moveTo(PAD, H * 0.5);
    rctx.lineTo(PAD, PAD);
    rctx.lineTo(W * 0.5 - p2GoalHalf, PAD);
    rctx.moveTo(W * 0.5 + p2GoalHalf, PAD);
    rctx.lineTo(W - PAD, PAD);
    rctx.lineTo(W - PAD, H * 0.5);
    rctx.stroke();

    rctx.lineWidth = 2;
    rctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    rctx.beginPath();
    rctx.arc(W * 0.5, PAD, p2GoalHalf, 0, Math.PI);
    rctx.stroke();
    rctx.restore();

    // Bottom half border (Self Coral Pink)
    rctx.save();
    rctx.lineWidth = 4;
    rctx.lineCap = 'round';
    rctx.strokeStyle = '#fb7185';
    rctx.shadowBlur = 12;
    rctx.shadowColor = '#f43f5e';
    rctx.beginPath();
    rctx.moveTo(PAD, H * 0.5);
    rctx.lineTo(PAD, H - PAD);
    rctx.lineTo(W * 0.5 - p1GoalHalf, H - PAD);
    rctx.moveTo(W * 0.5 + p1GoalHalf, H - PAD);
    rctx.lineTo(W - PAD, H - PAD);
    rctx.lineTo(W - PAD, H * 0.5);
    rctx.stroke();

    rctx.lineWidth = 2;
    rctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
    rctx.beginPath();
    rctx.arc(W * 0.5, H - PAD, p1GoalHalf, Math.PI, Math.PI * 2);
    rctx.stroke();
    rctx.restore();
  }

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const p1GoalHalf = (p1.wideGoalTimer > 0 ? BASE_GOAL_W * 1.36 : BASE_GOAL_W) * 0.5;
    const p2GoalHalf = (p2.wideGoalTimer > 0 ? BASE_GOAL_W * 1.36 : BASE_GOAL_W) * 0.5;
    if (rinkDirty) {
      paintRink(rink.getContext('2d'), dpr, p1GoalHalf, p2GoalHalf);
      rinkDirty = false;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (shakeTimer > 0) {
      const amp = shakeTimer * 16;
      ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    }
    ctx.drawImage(rink, 0, 0, W, H);

    const laserPulse = 0.32 + Math.sin(performance.now() * 0.006) * 0.16;
    ctx.save();
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = `rgba(56, 189, 248, ${laserPulse.toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - p2GoalHalf, PAD);
    ctx.lineTo(W * 0.5 + p2GoalHalf, PAD);
    ctx.stroke();

    ctx.strokeStyle = `rgba(251, 113, 133, ${laserPulse.toFixed(2)})`;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - p1GoalHalf, H - PAD);
    ctx.lineTo(W * 0.5 + p1GoalHalf, H - PAD);
    ctx.stroke();
    ctx.restore();

    if (activePowerup) {
      const pulse = 1 + Math.sin(activePowerup.phase) * 0.1;
      ctx.save();
      ctx.translate(activePowerup.x, activePowerup.y);
      ctx.scale(pulse, pulse);
      ctx.shadowBlur = 16;
      ctx.shadowColor = activePowerup.color;
      ctx.beginPath();
      ctx.arc(0, 0, activePowerup.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = activePowerup.color;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(activePowerup.icon, 0, 1);
      ctx.restore();
    }

    for (const rg of rings) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, rg.life / rg.maxLife) * 0.7;
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const puckColor =
      puck.turboTimer > 0
        ? '#facc15'
        : puck.lastHit === 'p1'
          ? '#fb7185'
          : puck.lastHit === 'p2'
            ? '#38bdf8'
            : '#f8fafc';

    for (let i = 0; i < puck.trail.length; i += 1) {
      const pt = puck.trail[i];
      const frac = (i + 1) / puck.trail.length;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, PUCK_R * frac * 0.85, 0, Math.PI * 2);
      ctx.fillStyle = puckColor;
      ctx.globalAlpha = frac * 0.24;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.shadowBlur = puck.turboTimer > 0 ? 24 : 14;
    ctx.shadowColor = puckColor;
    ctx.beginPath();
    ctx.arc(puck.x, puck.y, PUCK_R, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = puckColor;
    ctx.stroke();
    ctx.restore();

    drawMallet(p2, '#38bdf8', '#0ea5e9');
    drawMallet(p1, '#fb7185', '#f43f5e');

    for (const sp of sparks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (goalFlash.alpha > 0.01) {
      ctx.save();
      ctx.fillStyle = goalFlash.color;
      ctx.globalAlpha = goalFlash.alpha;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    ctx.restore();
  }

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.032, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    step(dt);
    render();
    rafId = !matchOver || sparks.length || rings.length || goalFlash.alpha > 0
      ? requestAnimationFrame(loop) : 0;
  }

  // ===== Two-Phone Host Shell Messages =====
  if (isOnlineDuel && typeof kit.onHostMessage === 'function') {
    kit.onHostMessage(GAME_ID, (type, payload) => {
      if (type === 'duel-connection') {
        netTransport = payload.transport || netTransport;
        const wasOnline = peerOnline;
        peerOnline = Boolean(payload.peerOnline);
        syncTopBarUI();
        if (peerOnline && !wasOnline) {
          activatePeerStart();
        }
        return;
      }

      if (type === 'duel-rtc-msg') {
        if (!peerOnline) {
          peerOnline = true;
          syncTopBarUI();
        }
        if (waitingForPeer) {
          activatePeerStart();
        }

        if (isHost) {
          // 房主接收客机的球拍目标位置（已在房主上半场坐标系内）
          if (typeof payload.mx === 'number' && typeof payload.my === 'number') {
            p2.tx = clamp01(payload.mx) * W;
            p2.ty = clamp01(payload.my) * H;
            clampMallet(p2, false);
          }
          return;
        }

        if (isGuest) {
          // 客机接收房主权威冰球与对手状态，并做 180° 翻转映射到己方屏幕
          if (typeof payload.mx === 'number' && typeof payload.my === 'number') {
            p2.tx = clamp01(1 - payload.mx) * W;
            p2.ty = clamp01(1 - payload.my) * H;
            clampMallet(p2, false);
          }

          if (payload.puck && typeof payload.puck === 'object') {
            const rp = payload.puck;
            const gx = clamp01(1 - rp.x) * W;
            const gy = clamp01(1 - rp.y) * H;
            const gvx = -(Number(rp.vx) || 0) * W;
            const gvy = -(Number(rp.vy) || 0) * H;
            const mappedHit = rp.lastHit === 'p1' ? 'p2' : rp.lastHit === 'p2' ? 'p1' : 'none';
            if (mappedHit !== 'none' && mappedHit !== lastRemotePuckHit) {
              lastRemotePuckHit = mappedHit;
              audio.playHit(0.55);
              spawnSparks(gx, gy, mappedHit === 'p1' ? '#fb7185' : '#38bdf8', 8, 0.8);
            }
            puck.vx = gvx;
            puck.vy = gvy;
            puck.lastHit = mappedHit;
            puck.turboTimer = Number(rp.turbo) || 0;
            if (!remotePuckTarget || Math.hypot(gx - puck.x, gy - puck.y) > W * 0.28) {
              puck.x = gx;
              puck.y = gy;
            }
            remotePuckTarget = { x: gx, y: gy };
          }

          // 客机比分：客机自身(p1) 对应房主的 p2Score；客机对手(p2) 对应房主的 p1Score
          const nextMyScore = typeof payload.p2Score === 'number' ? payload.p2Score : p1Score;
          const nextOppScore = typeof payload.p1Score === 'number' ? payload.p1Score : p2Score;
          if (nextMyScore !== p1Score || nextOppScore !== p2Score) {
            const scorer = nextMyScore > p1Score ? 'p1' : 'p2';
            p1Score = nextMyScore;
            p2Score = nextOppScore;
            triggerGoalEffects(scorer);
            if (!payload.matchOver) {
              showBanner(`GOAL! ${scorer === 'p1' ? params.p1 : params.p2} +1`, 950);
            }
          }

          const nextMyBig = typeof payload.p2Big === 'number' ? payload.p2Big : 0;
          const nextOppBig = typeof payload.p1Big === 'number' ? payload.p1Big : 0;
          const nextMyWide = typeof payload.p2Wide === 'number' ? payload.p2Wide : 0;
          const nextOppWide = typeof payload.p1Wide === 'number' ? payload.p1Wide : 0;
          if (
            (p1.wideGoalTimer > 0) !== (nextMyWide > 0) ||
            (p2.wideGoalTimer > 0) !== (nextOppWide > 0)
          ) {
            rinkDirty = true;
          }
          p1.bigTimer = nextMyBig;
          p2.bigTimer = nextOppBig;
          p1.wideGoalTimer = nextMyWide;
          p2.wideGoalTimer = nextOppWide;
          p1.r = p1.bigTimer > 0 ? BASE_MALLET_R * 1.32 : BASE_MALLET_R;
          p2.r = p2.bigTimer > 0 ? BASE_MALLET_R * 1.32 : BASE_MALLET_R;
          syncBuffChips();

          if (payload.powerup && typeof payload.powerup === 'object') {
            const meta = POWERUP_TYPES.find((t) => t.id === payload.powerup.id) || POWERUP_TYPES[0];
            activePowerup = {
              ...meta,
              x: clamp01(1 - payload.powerup.x) * W,
              y: clamp01(1 - payload.powerup.y) * H,
              r: 18,
              phase: activePowerup ? activePowerup.phase : 0,
            };
          } else if (payload.powerup === null) {
            activePowerup = null;
          }

          if (payload.matchOver && !matchOver) {
            const guestWinner = payload.winner === 'p2' ? 'p1' : 'p2';
            finishMatch(guestWinner, true);
          }
        }
        return;
      }

      if (type === 'duel-resolved' && !matchOver) {
        p1Score = typeof payload.myScore === 'number' ? payload.myScore : p1Score;
        p2Score = typeof payload.rivalScore === 'number' ? payload.rivalScore : p2Score;
        rinkDirty = true;
        syncTopBarUI();
        finishMatch(payload.outcome === 'win' ? 'p1' : 'p2', true);
      }
    });
  }

  // ===== Button & Keyboard Bindings =====
  dom.btnMode2P.addEventListener('click', () => {
    audio.playTap();
    kit.postBridge(GAME_ID, 'request-duel', {});
  });

  dom.btnModeAI.addEventListener('click', () => {
    audio.playTap();
    startMatch();
  });

  [dom.btnAiEasy, dom.btnAiMid, dom.btnAiHard].forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.playTap();
      aiDifficulty = btn.dataset.diff || 'mid';
      startMatch();
    });
  });

  dom.btnPowerups.addEventListener('click', () => {
    audio.playTap();
    powerupsEnabled = !powerupsEnabled;
    if (!powerupsEnabled) activePowerup = null;
    syncTopBarUI();
  });

  dom.btnSfx.addEventListener('click', () => {
    audio.toggleSfx();
    syncTopBarUI();
  });

  dom.btnRestart.addEventListener('click', () => {
    audio.playTap();
    startMatch();
  });

  dom.btnRematch.addEventListener('click', () => {
    audio.playTap();
    if (isOnlineDuel) {
      kit.postBridge(GAME_ID, 'request-duel', {});
    } else {
      startMatch();
    }
  });

  dom.btnSwitchMode.addEventListener('click', () => {
    audio.playTap();
    if (isOnlineDuel) {
      kit.postBridge(GAME_ID, 'request-exit', {});
    } else {
      kit.postBridge(GAME_ID, 'request-duel', {});
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'w' || e.key === 'W') keys.w = true;
    if (e.key === 's' || e.key === 'S') keys.s = true;
    if (e.key === 'a' || e.key === 'A') keys.a = true;
    if (e.key === 'd' || e.key === 'D') keys.d = true;
    if (e.key === 'ArrowUp') { keys.up = true; e.preventDefault(); }
    if (e.key === 'ArrowDown') { keys.down = true; e.preventDefault(); }
    if (e.key === 'ArrowLeft') { keys.left = true; e.preventDefault(); }
    if (e.key === 'ArrowRight') { keys.right = true; e.preventDefault(); }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'w' || e.key === 'W') keys.w = false;
    if (e.key === 's' || e.key === 'S') keys.s = false;
    if (e.key === 'a' || e.key === 'A') keys.a = false;
    if (e.key === 'd' || e.key === 'D') keys.d = false;
    if (e.key === 'ArrowUp') keys.up = false;
    if (e.key === 'ArrowDown') keys.down = false;
    if (e.key === 'ArrowLeft') keys.left = false;
    if (e.key === 'ArrowRight') keys.right = false;
  });

  window.addEventListener('resize', resize);

  // Boot
  startMatch();
  kit.postBridge(GAME_ID, 'ready', { mode: isOnlineDuel ? 'duel-online' : 'solo' });
})(window);
