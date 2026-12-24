/* =========================================================
   霓虹冰球大作战 (Neon Air Hockey)
   原生多点触控面对面双人对战 + 3 档智能 AI + 霓虹物理弹射 & 狂欢道具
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

  const dom = {
    canvas: document.getElementById('rink-canvas'),
    btnMode2P: document.getElementById('btn-mode-2p'),
    btnModeAI: document.getElementById('btn-mode-ai'),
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

  // Logical rink dimensions (dynamically matched to canvas ratio for full-bleed crispness)
  let W = 360;
  let H = 640;
  let PAD = 14;
  let BASE_GOAL_W = 132;
  let BASE_MALLET_R = 29;
  let PUCK_R = 17;

  let isTwoPlayer = params.mode !== 'solo';
  let aiDifficulty = 'mid'; // 'easy' | 'mid' | 'hard'
  let powerupsEnabled = true;
  let aiWinStreak = 0;
  let bestAiWins = kit.readBestNumber(WINS_KEY);

  let p1Score = 0;
  let p2Score = 0;
  let maxPuckSpeed = 0;
  let matchOver = false;
  let pauseTimer = 0;
  let shakeTimer = 0;
  let goalFlash = { color: '#38bdf8', alpha: 0 };
  let lastTs = 0;
  let rafId = 0;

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
    dom.btnMode2P.classList.toggle('active', isTwoPlayer);
    dom.btnModeAI.classList.toggle('active', !isTwoPlayer);
    dom.aiLevelGroup.classList.toggle('hidden', isTwoPlayer);

    [dom.btnAiEasy, dom.btnAiMid, dom.btnAiHard].forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === aiDifficulty);
    });

    dom.btnPowerups.classList.toggle('active', powerupsEnabled);
    dom.btnPowerups.textContent = powerupsEnabled ? '⚡道具开' : '⚡道具关';
    dom.btnSfx.textContent = audio.isEnabled() ? '🔊' : '🔇';

    dom.labelP1.textContent = `${params.p1} · ${p1Score}`;
    const p2Title = isTwoPlayer
      ? params.p2
      : aiDifficulty === 'easy'
        ? 'AI 新手'
        : aiDifficulty === 'hard'
          ? 'AI 球王'
          : 'AI 高手';
    dom.labelP2.textContent = `${p2Title} · ${p2Score}`;
    if (dom.hudP2) {
      dom.hudP2.classList.toggle('face-flip', isTwoPlayer);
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
    p1.r = BASE_MALLET_R; p2.r = BASE_MALLET_R;
    activePowerup = null;
    powerupCooldown = 6;
    dom.modal.classList.add('hidden');
    resetPositions('center');
    syncTopBarUI();

    pauseTimer = 1.1;
    audio.playCountdown(true);
    showBanner('GO! 开球', 950);
  }

  function handleGoal(scorer) {
    if (matchOver) return;
    rinkDirty = true;
    if (scorer === 'p1') p1Score += 1;
    else p2Score += 1;

    syncTopBarUI();
    audio.playGoal();
    shakeTimer = 0.35;
    goalFlash = { color: scorer === 'p1' ? '#fb7185' : '#38bdf8', alpha: 0.42 };
    spawnSparks(puck.x, scorer === 'p1' ? PAD + 8 : H - PAD - 8, scorer === 'p1' ? '#fb7185' : '#38bdf8', 26, 1.3);
    spawnRing(puck.x, scorer === 'p1' ? PAD + 8 : H - PAD - 8, scorer === 'p1' ? '#fb7185' : '#38bdf8', 110);

    if (p1Score >= WIN_SCORE || p2Score >= WIN_SCORE) {
      finishMatch(p1Score >= WIN_SCORE ? 'p1' : 'p2');
      return;
    }

    const who = scorer === 'p1' ? params.p1 : (isTwoPlayer ? params.p2 : 'AI');
    showBanner(`GOAL! ${who} +1`, 1050);
    resetPositions(scorer === 'p1' ? 'p2' : 'p1');
    pauseTimer = 0.95;
  }

  function finishMatch(winner) {
    matchOver = true;
    const p2Name = isTwoPlayer ? params.p2 : 'AI 对手';
    const winnerName = winner === 'p1' ? params.p1 : p2Name;

    if (winner === 'p1') {
      audio.playWin();
      if (!isTwoPlayer) {
        aiWinStreak += 1;
        bestAiWins = kit.saveBestNumber(WINS_KEY, aiWinStreak);
      }
    } else {
      audio.playLose();
      if (!isTwoPlayer) aiWinStreak = 0;
    }

    dom.modalBadge.textContent = isTwoPlayer ? '2P NEON DUEL' : 'SOLO AI MATCH';
    dom.modalTitle.textContent = `🏆 ${winnerName} 获胜！`;
    dom.modalDesc.textContent = isTwoPlayer
      ? `${params.p1} 与 ${params.p2} 奉献了一场高燃霓虹对决！`
      : winner === 'p1'
        ? `击败 ${p2Name}！当前 AI 连胜 ${aiWinStreak} 场（最高 ${bestAiWins} 连胜）。`
        : 'AI 险胜一筹，调整手感立刻复仇！';

    dom.modalStats.innerHTML = '';
    const stats = [
      { label: '最终比分', value: `${p1Score} : ${p2Score}` },
      { label: '最高球速', value: `${Math.round(maxPuckSpeed)} px/s` },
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

    dom.btnSwitchMode.textContent = isTwoPlayer ? '切到单人挑战 AI' : '切到双人面对面对战';
    dom.modal.classList.remove('hidden');

    if (isTwoPlayer) {
      kit.postBridge(GAME_ID, 'duel-finish', {
        mode: 'duel-local',
        duelId: params.duelId || undefined,
        p1Name: params.p1,
        p2Name: params.p2,
        p1Score,
        p2Score,
        winner,
      });
    }
  }

  // ===== Multi-Touch & Pointer Controls =====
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
    if (pt.y >= H * 0.5) {
      if (p1.pointerId === null) {
        p1.pointerId = e.pointerId;
        p1.tx = pt.x;
        p1.ty = pt.y;
        clampMallet(p1, true);
        try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
    } else if (isTwoPlayer) {
      if (p2.pointerId === null) {
        p2.pointerId = e.pointerId;
        p2.tx = pt.x;
        p2.ty = pt.y;
        clampMallet(p2, false);
        try { dom.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
    }
  });

  dom.canvas.addEventListener('pointermove', (e) => {
    if (matchOver) return;
    const pt = canvasPoint(e);
    if (e.pointerId === p1.pointerId) {
      p1.tx = pt.x;
      p1.ty = pt.y;
      clampMallet(p1, true);
    } else if (isTwoPlayer && e.pointerId === p2.pointerId) {
      p2.tx = pt.x;
      p2.ty = pt.y;
      clampMallet(p2, false);
    }
  });

  function releasePointer(e) {
    if (e.pointerId === p1.pointerId) p1.pointerId = null;
    if (e.pointerId === p2.pointerId) p2.pointerId = null;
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
      // Attack the puck if it's in front of AI, otherwise wrap behind it to avoid own-goal!
      if (puck.y >= p2.y - 6) {
        targetX = puck.x + Math.sin(performance.now() * 0.004) * prof.error;
        targetY = Math.min(H * 0.5 - p2.r - 4, puck.y + 8);
      } else {
        targetX = puck.x + (puck.x < W * 0.5 ? 42 : -42);
        targetY = Math.max(PAD + p2.r + 6, puck.y - 24);
      }
    } else if (comingUp) {
      // Predict intercept X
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

  // ===== Physics Step =====
  function collideMallet(m, who) {
    const dx = puck.x - m.x;
    const dy = puck.y - m.y;
    const minDist = m.r + PUCK_R;
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist || distSq === 0) return;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;

    // Separate overlap cleanly
    const overlap = minDist - dist;
    puck.x += nx * (overlap + 0.8);
    puck.y += ny * (overlap + 0.8);

    // Relative velocity along normal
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

    // Enforce crisp minimum bounce and cap max speed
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
      showBanner(`🛡️ ${owner === 'p1' ? params.p1 : (isTwoPlayer ? params.p2 : 'AI')} 巨型球拍！`, 950);
    } else if (pu.id === 'wide') {
      opp.wideGoalTimer = 7.5;
      showBanner('🎯 对手球门变宽！', 950);
    }

    audio.playPop(4);
    spawnSparks(pu.x, pu.y, pu.color, 18, 1.1);
    spawnRing(pu.x, pu.y, pu.color, 72);
    syncBuffChips();
  }

  function step(dt) {
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    // Keyboard movement
    const kbSpeed = 520 * dt;
    if (keys.a) p1.tx -= kbSpeed;
    if (keys.d) p1.tx += kbSpeed;
    if (keys.w) p1.ty -= kbSpeed;
    if (keys.s) p1.ty += kbSpeed;
    clampMallet(p1, true);

    if (isTwoPlayer) {
      if (keys.left) p2.tx -= kbSpeed;
      if (keys.right) p2.tx += kbSpeed;
      if (keys.up) p2.ty -= kbSpeed;
      if (keys.down) p2.ty += kbSpeed;
      clampMallet(p2, false);
    } else if (!matchOver && pauseTimer <= 0) {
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

    // Smoothly move mallets & compute true velocity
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

    if (pauseTimer > 0) {
      pauseTimer = Math.max(0, pauseTimer - dt);
      updateFx(dt);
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
      // Low air-table friction
      puck.vx *= 0.9992;
      puck.vy *= 0.9992;

      // Side wall bounce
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

      // Top wall / P2 goal check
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

      // Bottom wall / P1 goal check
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

      // Powerup pickup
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

    // Record puck trail
    puck.trail.push({ x: puck.x, y: puck.y });
    if (puck.trail.length > 14) puck.trail.shift();

    updateFx(dt);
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

    // Outer neon ring
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = primary;
    ctx.stroke();

    // Inner glowing grip knob
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = primary;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(m.x - m.r * 0.12, m.y - m.r * 0.12, m.r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fill();
    // Goal flash overlay
    if (goalFlash.alpha > 0.01) {
      ctx.save();
      ctx.fillStyle = goalFlash.color;
      ctx.globalAlpha = goalFlash.alpha;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    ctx.restore();
  }

  // 冰面、比分和发光边框仅在尺寸、模式、比分或球门宽度变化时重绘。
  function paintRink(ctx, dpr, p1GoalHalf, p2GoalHalf) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Rink surface subtle grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    ctx.lineWidth = 1;
    for (let gx = PAD; gx < W - PAD; gx += 32) {
      ctx.beginPath(); ctx.moveTo(gx, PAD); ctx.lineTo(gx, H - PAD); ctx.stroke();
    }
    for (let gy = PAD; gy < H - PAD; gy += 32) {
      ctx.beginPath(); ctx.moveTo(PAD, gy); ctx.lineTo(W - PAD, gy); ctx.stroke();
    }

    // Giant watermark scoreboard on ice (top half rotated 180° in 2P face-to-face mode!)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(Math.min(W, H) * 0.19)}px sans-serif`;

    ctx.save();
    ctx.translate(W * 0.5, H * 0.31);
    if (isTwoPlayer) ctx.rotate(Math.PI);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fillText(String(p2Score), 0, 0);
    ctx.restore();

    ctx.fillStyle = 'rgba(251, 113, 133, 0.14)';
    ctx.fillText(String(p1Score), W * 0.5, H * 0.69);
    ctx.restore();

    // Center line & circle
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, H * 0.5);
    ctx.lineTo(W - PAD, H * 0.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, Math.min(W, H) * 0.14, 0, Math.PI * 2);
    ctx.stroke();

    // Top half border (Cyan)
    ctx.save();
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#38bdf8';
    ctx.shadowBlur = 12;
    ctx.shadowColor = '#0ea5e9';
    ctx.beginPath();
    ctx.moveTo(PAD, H * 0.5);
    ctx.lineTo(PAD, PAD);
    ctx.lineTo(W * 0.5 - p2GoalHalf, PAD);
    ctx.moveTo(W * 0.5 + p2GoalHalf, PAD);
    ctx.lineTo(W - PAD, PAD);
    ctx.lineTo(W - PAD, H * 0.5);
    ctx.stroke();

    // Top Goal Crease
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.beginPath();
    ctx.arc(W * 0.5, PAD, p2GoalHalf, 0, Math.PI);
    ctx.stroke();
    ctx.restore();

    // Bottom half border (Coral Pink)
    ctx.save();
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#fb7185';
    ctx.shadowBlur = 12;
    ctx.shadowColor = '#f43f5e';
    ctx.beginPath();
    ctx.moveTo(PAD, H * 0.5);
    ctx.lineTo(PAD, H - PAD);
    ctx.lineTo(W * 0.5 - p1GoalHalf, H - PAD);
    ctx.moveTo(W * 0.5 + p1GoalHalf, H - PAD);
    ctx.lineTo(W - PAD, H - PAD);
    ctx.lineTo(W - PAD, H * 0.5);
    ctx.stroke();

    // Bottom Goal Crease
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
    ctx.beginPath();
    ctx.arc(W * 0.5, H - PAD, p1GoalHalf, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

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

    // Goal laser glow pulse at both goal mouths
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

    // Active Powerup Orb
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

    // Shockwave rings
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

    // Puck comet trail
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

    // Puck body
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

    // Mallets
    drawMallet(p2, '#38bdf8', '#0ea5e9');
    drawMallet(p1, '#fb7185', '#f43f5e');

    // Sparks
    for (const sp of sparks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Goal flash overlay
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

  // ===== Button & Keyboard Bindings =====
  dom.btnMode2P.addEventListener('click', () => {
    audio.playTap();
    isTwoPlayer = true;
    startMatch();
  });

  dom.btnModeAI.addEventListener('click', () => {
    audio.playTap();
    isTwoPlayer = false;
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
    startMatch();
  });

  dom.btnSwitchMode.addEventListener('click', () => {
    audio.playTap();
    isTwoPlayer = !isTwoPlayer;
    startMatch();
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
  resize();
  startMatch();
  kit.postBridge(GAME_ID, 'ready', { mode: isTwoPlayer ? 'duel-local' : 'solo' });
})(window);
