/* =========================================================
   合成大西瓜 · 爆爽版 (Fruit Merge)
   支持：单人无尽 / 双人同屏实时对战 / 好友同种子 90s PK
   零外部依赖，严格符合同源静态 CSP。
   ========================================================= */
(function (global) {
  'use strict';

  const GAME_ID = 'fruit-merge';
  const BEST_KEY = 'fruit_merge_best_score';
  const SEED_DURATION = 90;
  const DUEL_DURATION = 90;

  const FRUITS = [
    { name: '樱桃', emoji: '🍒', r: 16, color: '#ef4444', rim: '#b91c1c', juice: '#fca5a5', score: 2, leaf: '#22c55e' },
    { name: '草莓', emoji: '🍓', r: 21, color: '#f43f5e', rim: '#be123c', juice: '#fda4af', score: 4, leaf: '#16a34a' },
    { name: '葡萄', emoji: '🍇', r: 26, color: '#8b5cf6', rim: '#5b21b6', juice: '#c4b5fd', score: 8, leaf: '#22c55e' },
    { name: '蜜橘', emoji: '🍊', r: 32, color: '#fb923c', rim: '#c2410c', juice: '#fed7aa', score: 16, leaf: '#16a34a' },
    { name: '柠檬', emoji: '🍋', r: 38, color: '#facc15', rim: '#a16207', juice: '#fef08a', score: 30, leaf: '#65a30d' },
    { name: '猕猴桃', emoji: '🥝', r: 44, color: '#84cc16', rim: '#3f6212', juice: '#bef264', score: 50, leaf: '#15803d' },
    { name: '番茄', emoji: '🍅', r: 51, color: '#f97316', rim: '#9a3412', juice: '#fdba74', score: 80, leaf: '#16a34a' },
    { name: '水蜜桃', emoji: '🍑', r: 58, color: '#fb7185', rim: '#be123c', juice: '#fbcfe8', score: 120, leaf: '#22c55e' },
    { name: '菠萝', emoji: '🍍', r: 66, color: '#eab308', rim: '#854d0e', juice: '#fde047', score: 180, leaf: '#15803d' },
    { name: '椰子', emoji: '🥥', r: 74, color: '#a16207', rim: '#573612', juice: '#f5f5f4', score: 260, leaf: '#16a34a' },
    { name: '大西瓜', emoji: '🍉', r: 84, color: '#16a34a', rim: '#14532d', juice: '#f43f5e', score: 420, leaf: '#facc15', crown: true },
  ];

  const kit = global.ArcadeKit;
  const params = kit.parseParams();
  const audio = kit.createAudio('fruit_merge');

  const dom = {
    soloHud: document.getElementById('solo-hud'),
    soloScore: document.getElementById('solo-score'),
    soloBest: document.getElementById('solo-best'),
    soloBestLabel: document.getElementById('solo-best-label'),
    nextPreview: document.getElementById('next-preview'),
    btnModeToggle: document.getElementById('btn-mode-toggle'),
    btnSfx: document.getElementById('btn-sfx'),
    btnRestart: document.getElementById('btn-restart'),
    seedBanner: document.getElementById('seed-banner'),
    seedRivalText: document.getElementById('seed-rival-text'),
    seedTimer: document.getElementById('seed-timer'),
    seedBarFill: document.getElementById('seed-bar-fill'),
    evoStrip: document.getElementById('evo-strip'),
    soloStage: document.getElementById('solo-stage'),
    soloCanvas: document.getElementById('solo-canvas'),
    soloToast: document.getElementById('solo-toast'),
    soloBoosters: document.getElementById('solo-boosters'),
    btnShake: document.getElementById('btn-shake'),
    btnClean: document.getElementById('btn-clean'),
    btnSwap: document.getElementById('btn-swap'),
    btnSeedPk: document.getElementById('btn-seed-pk'),
    cntShake: document.getElementById('cnt-shake'),
    cntClean: document.getElementById('cnt-clean'),
    cntSwap: document.getElementById('cnt-swap'),

    duelStage: document.getElementById('duel-stage'),
    p1Panel: document.getElementById('p1-panel'),
    p2Panel: document.getElementById('p2-panel'),
    p1Canvas: document.getElementById('p1-canvas'),
    p2Canvas: document.getElementById('p2-canvas'),
    p2Waiting: document.getElementById('p2-waiting'),
    duelNetPill: document.getElementById('duel-net-pill'),
    p1Toast: document.getElementById('p1-toast'),
    p2Toast: document.getElementById('p2-toast'),
    p1NameTag: document.getElementById('p1-name-tag'),
    p2NameTag: document.getElementById('p2-name-tag'),
    duelP1Name: document.getElementById('duel-p1-name'),
    duelP2Name: document.getElementById('duel-p2-name'),
    duelP1Score: document.getElementById('duel-p1-score'),
    duelP2Score: document.getElementById('duel-p2-score'),
    duelTimer: document.getElementById('duel-timer'),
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
    btnModalPrimary: document.getElementById('btn-modal-primary'),
    btnModalSecondary: document.getElementById('btn-modal-secondary'),
  };

  let currentMode = params.mode === 'duel-local' ? 'solo' : params.mode;
  let currentSeed = params.seed;
  let activeChallenge = params.challenge;
  let faceFlip = true;
  let bestScore = kit.readBestNumber(BEST_KEY);
  let lastShareCode = '';
  let rivalLive = { score: 0, status: 'ready', finishedScore: null, peerOnline: false, transport: 'connecting' };
  let lastLiveSyncAt = 0;
  let lastDangerSent = false;
  let boardSeq = 0;
  let startsAt = 0;
  let remoteMirror = null;

  const keyState = {
    a: false,
    d: false,
    left: false,
    right: false,
  };

  let soloJar = null;
  let p1Jar = null;
  let p2Jar = null;
  let roundTimeLeft = SEED_DURATION;
  let roundOver = false;
  let lastFrameTs = 0;

  let boosters = { shake: 2, clean: 2, swap: 3 };
  let unlockedMaxTier = 0;

  // ===== Evo Strip =====
  function buildEvoStrip() {
    dom.evoStrip.innerHTML = '';
    FRUITS.forEach((f, idx) => {
      const el = document.createElement('span');
      el.className = 'evo-dot' + (idx <= unlockedMaxTier ? ' unlocked' : '');
      el.textContent = f.emoji;
      el.title = f.name;
      dom.evoStrip.appendChild(el);
    });
  }

  function updateEvoStrip(tier) {
    if (tier <= unlockedMaxTier) return;
    unlockedMaxTier = Math.min(FRUITS.length - 1, tier);
    const nodes = dom.evoStrip.children;
    for (let i = 0; i < nodes.length; i += 1) {
      if (i <= unlockedMaxTier) nodes[i].classList.add('unlocked');
    }
  }

  // ===== Toast helper =====
  function showToast(el, text) {
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.classList.add('hidden');
    }, 1350);
  }

  // ===== Fruit Drawing (Glossy Cute Vector + Per-Tier Peel Texture + Rotation) =====
  function drawFruitTexture(ctx, r, tier) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.clip();

    if (tier === 1) {
      // 草莓：金色草莓籽点
      ctx.fillStyle = 'rgba(254, 240, 138, 0.78)';
      const seeds = [
        [-0.45, -0.2], [0.46, -0.18], [-0.52, 0.25], [0.5, 0.28],
        [-0.22, 0.56], [0.22, 0.56], [0, -0.58],
      ];
      for (const [sx, sy] of seeds) {
        ctx.beginPath();
        ctx.ellipse(sx * r, sy * r, r * 0.05, r * 0.08, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tier === 2) {
      // 葡萄：晶莹果粒反光泡
      ctx.fillStyle = 'rgba(221, 214, 254, 0.26)';
      const pods = [[-0.4, -0.35], [0.42, -0.32], [-0.45, 0.3], [0.44, 0.34], [0, 0.55]];
      for (const [px, py] of pods) {
        ctx.beginPath();
        ctx.arc(px * r, py * r, r * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tier === 3 || tier === 4) {
      // 蜜橘 / 柠檬：柑橘细腻气孔与微弧瓣纹
      ctx.fillStyle = tier === 3 ? 'rgba(154, 52, 18, 0.16)' : 'rgba(161, 98, 7, 0.18)';
      for (let i = 0; i < 9; i += 1) {
        const ang = (Math.PI * 2 * i) / 9 + 0.3;
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * r * 0.72, Math.sin(ang) * r * 0.72, r * 0.045, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tier === 5) {
      // 猕猴桃：嫩绿果心环 + 放射状黑色小籽
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(236, 252, 203, 0.38)';
      ctx.fill();
      ctx.fillStyle = 'rgba(30, 41, 59, 0.65)';
      for (let i = 0; i < 12; i += 1) {
        const ang = (Math.PI * 2 * i) / 12;
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(ang) * r * 0.64,
          Math.sin(ang) * r * 0.64,
          r * 0.055,
          r * 0.03,
          ang,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    } else if (tier === 6) {
      // 番茄：柔和纵瓣光泽
      ctx.strokeStyle = 'rgba(255, 237, 213, 0.24)';
      ctx.lineWidth = r * 0.08;
      ctx.beginPath();
      ctx.arc(-r * 0.25, 0, r * 0.72, -1.1, 1.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.25, 0, r * 0.72, Math.PI - 1.1, Math.PI + 1.1);
      ctx.stroke();
    } else if (tier === 7) {
      // 水蜜桃：顶部柔美桃心纹与粉晕
      ctx.strokeStyle = 'rgba(190, 18, 60, 0.24)';
      ctx.lineWidth = r * 0.07;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.quadraticCurveTo(r * 0.14, -r * 0.58, 0, -r * 0.34);
      ctx.stroke();
    } else if (tier === 8) {
      // 菠萝：经典斜格菱纹
      ctx.strokeStyle = 'rgba(146, 64, 14, 0.26)';
      ctx.lineWidth = Math.max(1.5, r * 0.045);
      const step = r * 0.36;
      for (let offset = -r * 2; offset <= r * 2; offset += step) {
        ctx.beginPath();
        ctx.moveTo(offset, -r);
        ctx.lineTo(offset + r * 1.4, r);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(offset, -r);
        ctx.lineTo(offset - r * 1.4, r);
        ctx.stroke();
      }
    } else if (tier === 9) {
      // 椰子：温暖木质纤维纹路与三颗椰眼
      ctx.strokeStyle = 'rgba(255, 247, 237, 0.16)';
      ctx.lineWidth = Math.max(1.5, r * 0.04);
      for (let i = -2; i <= 2; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * r * 0.3, -r);
        ctx.quadraticCurveTo(i * r * 0.38, 0, i * r * 0.26, r);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(67, 20, 7, 0.35)';
      ctx.beginPath();
      ctx.arc(-r * 0.14, -r * 0.58, r * 0.07, 0, Math.PI * 2);
      ctx.arc(r * 0.14, -r * 0.58, r * 0.07, 0, Math.PI * 2);
      ctx.arc(0, -r * 0.44, r * 0.075, 0, Math.PI * 2);
      ctx.fill();
    } else if (tier === 10) {
      // 金冠大西瓜：经典波浪深绿条纹
      ctx.strokeStyle = 'rgba(13, 62, 26, 0.5)';
      ctx.lineWidth = r * 0.12;
      for (let i = -2; i <= 2; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * r * 0.36, -r);
        ctx.quadraticCurveTo(i * r * 0.52, -r * 0.3, i * r * 0.34, 0);
        ctx.quadraticCurveTo(i * r * 0.18, r * 0.35, i * r * 0.36, r);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  // ===== Offscreen HiDPI Fruit Sprite Atlas (30x-100x faster than per-frame clip/gradient) =====
  const spriteCache = new Map();

  function getFruitSprite(r, tier, isGarbage, dpr) {
    const rKey = Math.max(8, Math.round(r * 2) / 2);
    const key = `${tier}|${isGarbage ? 1 : 0}|${rKey}|${dpr}`;
    const cached = spriteCache.get(key);
    if (cached) return cached;

    if (spriteCache.size > 96) spriteCache.clear();

    const pad = Math.ceil(rKey * 0.34) + 4;
    const half = rKey + pad;
    const size = half * 2;
    const off = document.createElement('canvas');
    off.width = Math.ceil(size * dpr);
    off.height = Math.ceil(size * dpr);
    const octx = off.getContext('2d');
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFruitBodyVector(octx, half, half, rKey, tier, 1, isGarbage, 0);

    const entry = { canvas: off, half, size };
    spriteCache.set(key, entry);
    return entry;
  }

  function drawFruitBody(ctx, x, y, r, tier, scale, isGarbage, angle, dpr) {
    const entry = getFruitSprite(r, tier, isGarbage, dpr || 1);
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.drawImage(entry.canvas, -entry.half, -entry.half, entry.size, entry.size);
    ctx.restore();
  }

  function drawFruitBodyVector(ctx, x, y, r, tier, scale, isGarbage, angle) {
    const f = FRUITS[Math.min(tier, FRUITS.length - 1)];
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.scale(scale, scale);

    // Base radial gradient
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.32, r * 0.12, 0, 0, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.18, f.color);
    grad.addColorStop(1, f.rim);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Per-fruit peel detail texture
    drawFruitTexture(ctx, r, tier);

    ctx.lineWidth = Math.max(1.5, r * 0.065);
    ctx.strokeStyle = isGarbage ? '#1e293b' : 'rgba(255,255,255,0.58)';
    ctx.stroke();

    // Specular gloss highlight
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.34, r * 0.28, r * 0.15, -Math.PI / 5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fill();

    // Little leaf, pineapple tuft, or watermelon gold crown
    if (f.crown) {
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#a16207';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-r * 0.26, -r * 0.78);
      ctx.lineTo(-r * 0.18, -r * 1.08);
      ctx.lineTo(0, -r * 0.9);
      ctx.lineTo(r * 0.18, -r * 1.08);
      ctx.lineTo(r * 0.26, -r * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (tier === 8) {
      // 菠萝三叶皇冠叶簇
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.moveTo(-r * 0.22, -r * 0.84);
      ctx.lineTo(-r * 0.28, -r * 1.12);
      ctx.lineTo(-r * 0.06, -r * 0.96);
      ctx.lineTo(0, -r * 1.18);
      ctx.lineTo(r * 0.06, -r * 0.96);
      ctx.lineTo(r * 0.28, -r * 1.12);
      ctx.lineTo(r * 0.22, -r * 0.84);
      ctx.closePath();
      ctx.fill();
    } else if (r >= 14) {
      ctx.fillStyle = f.leaf;
      ctx.beginPath();
      ctx.ellipse(r * 0.12, -r * 0.88, r * 0.22, r * 0.1, -0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cute Kawaii face
    const eyeY = -r * 0.04;
    const eyeX = r * 0.27;
    const eyeR = Math.max(1.8, r * 0.09);

    ctx.fillStyle = '#3b1f0b';
    if (isGarbage) {
      // Mischievous >< eyes
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(-eyeX - eyeR, eyeY - eyeR);
      ctx.lineTo(-eyeX + eyeR, eyeY + eyeR * 0.4);
      ctx.moveTo(eyeX + eyeR, eyeY - eyeR);
      ctx.lineTo(eyeX - eyeR, eyeY + eyeR * 0.4);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(-eyeX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.arc(eyeX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();

      // Eye shine
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-eyeX - eyeR * 0.28, eyeY - eyeR * 0.3, eyeR * 0.35, 0, Math.PI * 2);
      ctx.arc(eyeX - eyeR * 0.28, eyeY - eyeR * 0.3, eyeR * 0.35, 0, Math.PI * 2);
      ctx.fill();

      // Cheeks
      ctx.fillStyle = 'rgba(255, 110, 145, 0.36)';
      ctx.beginPath();
      ctx.ellipse(-eyeX * 1.25, eyeY + r * 0.16, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeX * 1.25, eyeY + r * 0.16, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();

      // Smile
      ctx.strokeStyle = '#3b1f0b';
      ctx.lineWidth = Math.max(1.3, r * 0.065);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, eyeY + r * 0.08, r * 0.14, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();
    }

    ctx.restore();
  }

  function renderNextPreview(tier) {
    const ctx = dom.nextPreview.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (dom.nextPreview.width !== 36 * dpr) {
      dom.nextPreview.width = 36 * dpr;
      dom.nextPreview.height = 36 * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, 36, 36);
    drawFruitBody(ctx, 18, 19, 13, tier, 1, false, 0, dpr);
  }

  function swapPopRemove(arr, index) {
    const last = arr.length - 1;
    if (index !== last) arr[index] = arr[last];
    arr.pop();
  }

  // ===== Physics Jar Instance (reused for Solo, P1, P2) =====
  function jarGeometry(width, height, compact) {
    const fit = compact ? Math.min(width / 430, height / 375) : Math.min(width / 375, height / 560);
    const scale = Math.max(0.42, Math.min(1.12, fit));
    const spawnY = Math.max(24, FRUITS[4].r * scale + 8);
    const dangerY = spawnY + FRUITS[3].r * scale + (compact ? 18 : 28);
    return { scale, spawnY, dangerY };
  }

  class FruitJar {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.id = options.id;
      this.compact = Boolean(options.compact);
      this.rng = options.rng;
      this.onScore = options.onScore || (() => {});
      this.onAttack = options.onAttack || (() => {});
      this.onOverflow = options.onOverflow || (() => {});
      this.onMergeTier = options.onMergeTier || (() => {});
      this.toastEl = options.toastEl || null;
      this.isFlipped = options.isFlipped || (() => false);

      this.w = 360;
      this.h = this.compact ? 290 : 520;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.scale = 1;
      this.dangerY = 72;
      this.spawnY = 36;
      this.bgCache = null;

      this.balls = [];
      this.merges = [];
      this.particles = [];
      this.rings = [];
      this.popups = [];
      this.nextId = 1;
      this.score = 0;
      this.maxTier = 0;
      this.comboCount = 0;
      this.comboTimer = 0;
      this.dangerTimer = 0;
      this.cooldown = 0;
      this.aimX = 180;
      this.pointerActive = false;
      this.activePointerId = null;
      this.dead = false;
      this.shakeTimer = 0;

      this.currentTier = this.pickDropTier();
      this.nextTier = this.pickDropTier();
      this.resize();
      this.bindInput();
    }

    pickDropTier() {
      const r = this.rng();
      if (r < 0.3) return 0;
      if (r < 0.56) return 1;
      if (r < 0.78) return 2;
      if (r < 0.93) return 3;
      return 4;
    }

    radiusFor(tier) {
      const base = FRUITS[Math.min(tier, FRUITS.length - 1)].r;
      return base * this.scale;
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.bgCache && this.dpr === dpr && this.w === rect.width && this.h === rect.height) return;
      this.dpr = dpr;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.w = rect.width;
      this.h = rect.height;
      Object.assign(this, jarGeometry(this.w, this.h, this.compact));
      this.aimX = Math.max(30, Math.min(this.w - 30, this.aimX));

      // 烘焙静态竖纹背景层，渲染循环每帧仅需 1 次 drawImage
      const bg = document.createElement('canvas');
      bg.width = this.canvas.width;
      bg.height = this.canvas.height;
      const bctx = bg.getContext('2d');
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.strokeStyle = 'rgba(180, 120, 40, 0.07)';
      bctx.lineWidth = 1;
      bctx.beginPath();
      for (let gx = 40; gx < this.w; gx += 40) {
        bctx.moveTo(gx, 0);
        bctx.lineTo(gx, this.h);
      }
      bctx.stroke();
      this.bgCache = bg;

      // Keep existing balls inside resized bounds
      for (const b of this.balls) {
        b.r = this.radiusFor(b.tier);
        b.x = Math.max(b.r, Math.min(this.w - b.r, b.x));
        b.y = Math.min(this.h - b.r, b.y);
      }
      requestTick();
    }

    clientToLocalX(clientX) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0) return this.w / 2;
      const ratio = this.isFlipped()
        ? (rect.right - clientX) / rect.width
        : (clientX - rect.left) / rect.width;
      const r = this.radiusFor(this.currentTier);
      return Math.max(r + 6, Math.min(this.w - r - 6, ratio * this.w));
    }

    bindInput() {
      const onDown = (e) => {
        if (roundOver || this.dead) return;
        audio.unlock();
        if (this.activePointerId !== null) return;
        this.activePointerId = e.pointerId;
        this.pointerActive = true;
        this.aimX = this.clientToLocalX(e.clientX);
        requestTick();
        try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      };
      const onMove = (e) => {
        if (roundOver || this.dead) return;
        if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
        if (this.pointerActive || e.pointerType === 'mouse') {
          this.aimX = this.clientToLocalX(e.clientX);
          requestTick();
        }
      };
      const onUp = (e) => {
        if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
        const wasActive = this.pointerActive;
        this.pointerActive = false;
        this.activePointerId = null;
        if (wasActive && !roundOver && !this.dead) {
          this.aimX = this.clientToLocalX(e.clientX);
          this.drop();
        }
      };
      const onCancel = (e) => {
        if (e.pointerId === this.activePointerId) {
          this.pointerActive = false;
          this.activePointerId = null;
        }
      };
      this.canvas.addEventListener('pointerdown', onDown);
      this.canvas.addEventListener('pointermove', onMove);
      this.canvas.addEventListener('pointerup', onUp);
      this.canvas.addEventListener('pointercancel', onCancel);
      this._unbind = () => {
        this.canvas.removeEventListener('pointerdown', onDown);
        this.canvas.removeEventListener('pointermove', onMove);
        this.canvas.removeEventListener('pointerup', onUp);
        this.canvas.removeEventListener('pointercancel', onCancel);
      };
    }

    destroy() {
      if (this._unbind) this._unbind();
    }

    moveAim(deltaX) {
      const r = this.radiusFor(this.currentTier);
      this.aimX = Math.max(r + 6, Math.min(this.w - r - 6, this.aimX + deltaX));
    }

    drop() {
      if (roundOver || this.dead || this.cooldown > 0) return false;
      requestTick();
      const tier = this.currentTier;
      const r = this.radiusFor(tier);
      const x = Math.max(r + 4, Math.min(this.w - r - 4, this.aimX));
      this.balls.push({
        id: this.nextId++,
        tier,
        x,
        y: this.spawnY,
        vx: (this.rng() - 0.5) * 14,
        vy: 30,
        angle: 0,
        omega: (this.rng() - 0.5) * 1.2,
        r,
        age: 0,
        pop: 1.18,
        garbage: false,
        merged: false,
      });
      this.cooldown = this.compact ? 0.34 : 0.38;
      this.currentTier = this.nextTier;
      this.nextTier = this.pickDropTier();
      if (!this.compact) renderNextPreview(this.currentTier);
      audio.playDrop();
      if (currentMode === 'duel-online' && this.id === 'p1') {
        pushOnlineLiveState(this.score, true);
      }
      return true;
    }

    exportSnapshot(seq) {
      return {
        kind: 'fruit-merge',
        seq,
        jar: { width: this.w, height: this.h },
        balls: this.balls.slice(0, 80).map((b) => ({
          x: Number((b.x / Math.max(1, this.w)).toFixed(3)),
          y: Number((b.y / Math.max(1, this.h)).toFixed(3)),
          t: b.tier,
          ...(b.garbage ? { g: true } : {}),
        })),
        ...(!roundOver && !this.dead && this.cooldown <= 0.1 ? {
          aimX: Number((this.aimX / Math.max(1, this.w)).toFixed(3)),
          curTier: this.currentTier,
        } : {}),
        danger: this.dangerTimer > 0.35,
      };
    }

    injectGarbage() {
      if (roundOver || this.dead) return;
      const tier = this.rng() < 0.65 ? 0 : 1;
      const r = this.radiusFor(tier);
      const x = r + 14 + this.rng() * Math.max(20, this.w - 2 * r - 28);
      this.balls.push({
        id: this.nextId++,
        tier,
        x,
        y: this.spawnY + 4,
        vx: (this.rng() - 0.5) * 90,
        vy: 140,
        angle: 0,
        omega: (this.rng() - 0.5) * 5,
        r,
        age: 0,
        pop: 1.35,
        garbage: true,
        merged: false,
      });
      this.shakeTimer = 0.25;
      audio.playAttack();
      showToast(this.toastEl, '⚡ 对手投来捣蛋果！');
    }

    shakeJar() {
      if (this.balls.length === 0) return false;
      requestTick();
      this.shakeTimer = 0.35;
      for (const b of this.balls) {
        b.vx += (Math.random() - 0.5) * 320;
        b.vy -= 140 + Math.random() * 140;
      }
      audio.playAttack();
      showToast(this.toastEl, '📳 晃一晃！碰撞合体吧！');
      return true;
    }

    cleanSmallFruits() {
      const removed = [];
      this.balls = this.balls.filter((b) => {
        if (b.tier <= 1) {
          removed.push(b);
          return false;
        }
        return true;
      });
      if (removed.length === 0) {
        showToast(this.toastEl, '目前没有小果可以清除哦');
        return false;
      }
      for (const b of removed) {
        this.spawnBurst(b.x, b.y, FRUITS[b.tier].juice, 8);
      }
      requestTick();
      audio.playPop(3);
      showToast(this.toastEl, `✨ 清除了 ${removed.length} 颗小果！`);
      return true;
    }

    swapFruit() {
      requestTick();
      const old = this.currentTier;
      this.currentTier = (old + 1 + Math.floor(Math.random() * 3)) % 5;
      if (!this.compact) renderNextPreview(this.currentTier);
      audio.playTap();
      showToast(this.toastEl, `🔄 换成了 ${FRUITS[this.currentTier].name}`);
      return true;
    }

    spawnBurst(x, y, color, count) {
      for (let i = 0; i < count; i += 1) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
        const spd = 60 + Math.random() * 170;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 40,
          size: 3 + Math.random() * 4.5,
          color,
          life: 0.45 + Math.random() * 0.22,
          maxLife: 0.65,
        });
      }
    }

    spawnPopup(x, y, text, color) {
      this.popups.push({
        x,
        y,
        text,
        color: color || '#b45309',
        life: 0.85,
        maxLife: 0.85,
      });
    }

    // 只让空罐或已落底的水果休眠，堆叠、超线和连击计时仍需持续模拟。
    needsSimulation() {
      if (this.cooldown > 0 || this.comboTimer > 0 || this.dangerTimer > 0 || this.shakeTimer > 0 ||
          this.rings.length || this.particles.length || this.popups.length) return true;
      return this.balls.some(b => b.age < 0.9 || b.y + b.r < this.h - 0.001 ||
        Math.abs(b.vx) > 0.001 || b.vy !== 0 || b.pop > 1);
    }

    step(dt) {
      if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.comboCount = 0;
      }
      if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt);

      const subSteps = 6;
      const subDt = dt / subSteps;
      const gravity = (this.compact ? 960 : 1200) * this.scale;

      for (let s = 0; s < subSteps; s += 1) {
        for (const b of this.balls) {
          b.age += subDt;
          b.vy += gravity * subDt;
          b.vx *= 0.998;
          b.vy *= 0.998;
          b.x += b.vx * subDt;
          b.y += b.vy * subDt;
          b.angle = (b.angle || 0) + (b.omega || 0) * subDt;
          b.omega = (b.omega || 0) * 0.992;

          // Wall & floor collision + natural rolling spin
          if (b.x - b.r < 0) {
            b.x = b.r;
            b.vx = Math.abs(b.vx) * 0.35;
            b.omega = -b.vy / Math.max(12, b.r) * 0.4;
          } else if (b.x + b.r > this.w) {
            b.x = this.w - b.r;
            b.vx = -Math.abs(b.vx) * 0.35;
            b.omega = b.vy / Math.max(12, b.r) * 0.4;
          }
          if (b.y + b.r > this.h) {
            b.y = this.h - b.r;
            if (Math.abs(b.vy) < 28) b.vy = 0;
            else b.vy = -Math.abs(b.vy) * 0.24;
            b.vx *= 0.94;
            b.omega = b.vx / Math.max(12, b.r);
          }
        }

        // X-轴扫掠裁剪（Sweep-and-Prune）：插入排序近 O(N)，跳过大量无交集对
        const balls = this.balls;
        const len = balls.length;
        for (let i = 1; i < len; i += 1) {
          const cur = balls[i];
          const curLeft = cur.x - cur.r;
          let k = i - 1;
          while (k >= 0 && balls[k].x - balls[k].r > curLeft) {
            balls[k + 1] = balls[k];
            k -= 1;
          }
          balls[k + 1] = cur;
        }

        // Pairwise collision + merge detection
        const merges = this.merges;
        merges.length = 0;
        for (let i = 0; i < len; i += 1) {
          const a = balls[i];
          if (a.merged) continue;
          const aRight = a.x + a.r;
          for (let j = i + 1; j < len; j += 1) {
            const b = balls[j];
            if (b.x - b.r >= aRight) break;
            if (b.merged) continue;

            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const minDist = a.r + b.r;
            const distSq = dx * dx + dy * dy;
            if (distSq >= minDist * minDist) continue;

            // Merge same-tier fruits!
            if (a.tier === b.tier) {
              a.merged = true;
              b.merged = true;
              merges.push([a, b]);
              continue;
            }

            const dist = Math.sqrt(distSq) || 0.001;
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = minDist - dist;
            const aMass = a.r * a.r;
            const bMass = b.r * b.r;
            const invTotalMass = 1 / (aMass + bMass);
            const aRatio = bMass * invTotalMass;
            const bRatio = aMass * invTotalMass;

            const corr = overlap * 0.85;
            a.x -= nx * corr * aRatio;
            a.y -= ny * corr * aRatio;
            b.x += nx * corr * bRatio;
            b.y += ny * corr * bRatio;

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const vn = rvx * nx + rvy * ny;
            if (vn < 0) {
              const impulse = -1.2 * vn;
              a.vx -= impulse * nx * aRatio;
              a.vy -= impulse * ny * aRatio;
              b.vx += impulse * nx * bRatio;
              b.vy += impulse * ny * bRatio;

              // Tangential damping & realistic rolling spin transfer
              const tx = -ny;
              const ty = nx;
              const vt = rvx * tx + rvy * ty;
              const friction = vt * 0.08;
              a.vx += friction * tx * aRatio;
              a.vy += friction * ty * aRatio;
              b.vx -= friction * tx * bRatio;
              b.vy -= friction * ty * bRatio;
              a.omega = (a.omega || 0) - (vt / Math.max(14, a.r)) * 0.06;
              b.omega = (b.omega || 0) + (vt / Math.max(14, b.r)) * 0.06;
            }
          }
        }

        if (merges.length > 0) {
          // 原地压缩移除已合体果体，避免每帧分配新数组
          let write = 0;
          for (let i = 0; i < balls.length; i += 1) {
            if (!balls[i].merged) balls[write++] = balls[i];
          }
          balls.length = write;
          for (const [a, b] of merges) {
            const mx = (a.x + b.x) * 0.5;
            const my = (a.y + b.y) * 0.5;
            const nextTier = a.tier + 1;

            this.comboCount += 1;
            this.comboTimer = 1.6;
            const comboBonus = this.comboCount > 1 ? Math.round((this.comboCount - 1) * 15) : 0;

            if (nextTier < FRUITS.length) {
              const r = this.radiusFor(nextTier);
              const clampedX = Math.max(r, Math.min(this.w - r, mx));
              const clampedY = Math.min(this.h - r, my);
              this.balls.push({
                id: this.nextId++,
                tier: nextTier,
                x: clampedX,
                y: clampedY,
                vx: (a.vx + b.vx) * 0.25,
                vy: Math.min(-45, (a.vy + b.vy) * 0.25 - 35),
                angle: ((a.angle || 0) + (b.angle || 0)) * 0.5,
                omega: ((a.omega || 0) + (b.omega || 0)) * 0.3,
                r,
                age: 0.35,
                pop: 1.32,
                garbage: false,
                merged: false,
              });
              this.rings.push({
                x: clampedX,
                y: clampedY,
                r: r * 0.65,
                maxR: r * 2.05,
                color: FRUITS[nextTier].color,
                life: 0.34,
                maxLife: 0.34,
              });
              const gain = FRUITS[nextTier].score + comboBonus;
              this.score += gain;
              if (nextTier > this.maxTier) {
                this.maxTier = nextTier;
                this.onMergeTier(nextTier);
              }
              this.spawnBurst(clampedX, clampedY, FRUITS[nextTier].juice, 12 + nextTier * 2);
              this.spawnPopup(
                clampedX,
                clampedY - r * 0.4,
                this.comboCount > 1 ? `+${gain} 🔥x${this.comboCount}` : `+${gain}`,
                this.comboCount > 1 ? '#dc2626' : '#b45309',
              );
              audio.playMerge(nextTier, this.comboCount);
              if (nextTier === FRUITS.length - 1) {
                showToast(this.toastEl, '🍉 恭喜合出金冠大西瓜！');
              }
              if (nextTier >= 4 || this.comboCount >= 2) {
                this.onAttack(nextTier, this.comboCount);
              }
            } else {
              // Double Watermelon Super Burst!
              const gain = 600 + comboBonus;
              this.score += gain;
              this.spawnBurst(mx, my, '#facc15', 26);
              this.spawnPopup(mx, my, `🍉双瓜爆分 +${gain}!`, '#15803d');
              audio.playWin();
              this.onAttack(10, this.comboCount + 1);
            }

            this.onScore(this.score);
          }
        }
      }

      // Animate squash/pop springs & particles
      for (const b of this.balls) {
        if (b.pop > 1) {
          b.pop = Math.max(1, b.pop - dt * 2.8);
        }
      }

      for (let i = this.rings.length - 1; i >= 0; i -= 1) {
        const rg = this.rings[i];
        rg.life -= dt;
        if (rg.life <= 0) {
          swapPopRemove(this.rings, i);
          continue;
        }
        rg.r += (rg.maxR - rg.r) * Math.min(1, dt * 11);
      }

      for (let i = this.particles.length - 1; i >= 0; i -= 1) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          swapPopRemove(this.particles, i);
          continue;
        }
        p.vy += 420 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      for (let i = this.popups.length - 1; i >= 0; i -= 1) {
        const p = this.popups[i];
        p.life -= dt;
        if (p.life <= 0) {
          swapPopRemove(this.popups, i);
          continue;
        }
        p.y -= 42 * dt;
      }

      // Danger line check
      let overflowing = false;
      for (const b of this.balls) {
        if (b.age > 0.85 && b.y - b.r < this.dangerY) {
          overflowing = true;
          break;
        }
      }
      if (overflowing) {
        this.dangerTimer += dt;
        if (this.dangerTimer >= 2.6 && !this.dead) {
          this.dead = true;
          this.onOverflow();
        }
      } else {
        this.dangerTimer = Math.max(0, this.dangerTimer - dt * 2.2);
      }
    }

    render() {
      const ctx = this.ctx;
      const dpr = this.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);

      ctx.save();
      if (this.shakeTimer > 0) {
        const amp = this.shakeTimer * 14;
        ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
      }

      // 1 次 blit 绘制静态果罐竖纹背景层
      if (this.bgCache) {
        ctx.drawImage(this.bgCache, 0, 0, this.w, this.h);
      }

      // Danger line
      const dangerAlpha = this.dangerTimer > 0 ? 0.55 + Math.sin(performance.now() * 0.015) * 0.35 : 0.32;
      ctx.save();
      ctx.setLineDash([7, 6]);
      ctx.lineWidth = this.dangerTimer > 0 ? 2.5 : 1.6;
      ctx.strokeStyle = `rgba(239, 68, 68, ${dangerAlpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(8, this.dangerY);
      ctx.lineTo(this.w - 8, this.dangerY);
      ctx.stroke();
      ctx.restore();

      if (this.dangerTimer > 0.35 && !this.dead) {
        const remain = Math.max(0, 2.6 - this.dangerTimer).toFixed(1);
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`⚠️ 超线 ${remain}s`, this.w - 10, this.dangerY - 6);
      }

      // Aim guide line & preview drop fruit
      if (!roundOver && !this.dead && this.cooldown <= 0.1) {
        const r = this.radiusFor(this.currentTier);
        const ax = Math.max(r + 4, Math.min(this.w - r - 4, this.aimX));
        ctx.save();
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = 'rgba(180, 110, 35, 0.36)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ax, this.spawnY + r);
        ctx.lineTo(ax, this.h - 4);
        ctx.stroke();
        ctx.restore();

        drawFruitBody(ctx, ax, this.spawnY, r, this.currentTier, 1, false, 0, dpr);
      }

      // Draw merge shockwave rings
      for (const rg of this.rings) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, rg.life / rg.maxLife) * 0.65;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Draw all fruits via pre-baked HiDPI sprite atlas (1 drawImage per fruit!)
      for (const b of this.balls) {
        drawFruitBody(ctx, b.x, b.y, b.r, b.tier, b.pop, b.garbage, b.angle || 0, dpr);
      }

      // Draw particles
      for (const p of this.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Draw popups
      ctx.textAlign = 'center';
      for (const p of this.popups) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.font = '900 15px sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(p.text, p.x + 1, p.y + 1);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
      }
      ctx.globalAlpha = 1;

      ctx.restore();
    }
  }

  // ===== Remote Opponent Live Mirror Canvas (Read-Only Top Half in Two-Phone Duel) =====
  class RemoteFruitMirror {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.w = 360;
      this.h = 220;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.snapshot = null;
      this.shakeTimer = 0;
      this.resize();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(rect.width * this.dpr);
      this.canvas.height = Math.round(rect.height * this.dpr);
      this.w = rect.width;
      this.h = rect.height;
      this.render();
    }

    applySnapshot(board) {
      if (board?.kind !== 'fruit-merge' || board.seq <= (this.snapshot?.seq || 0)) return;
      this.snapshot = board;
      this.render();
    }

    pulseShake() {
      this.shakeTimer = 0.25;
      requestTick();
    }

    step(dt) {
      if (this.shakeTimer > 0) {
        this.shakeTimer = Math.max(0, this.shakeTimer - dt);
        this.render();
      }
    }

    render() {
      const ctx = this.ctx;
      const dpr = this.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);

      const snap = this.snapshot;
      if (!snap?.jar) return;
      const { width, height } = snap.jar;
      const { scale, spawnY, dangerY } = jarGeometry(width, height, true);
      const radiusFor = (tier) => FRUITS[Math.min(tier, FRUITS.length - 1)].r * scale;
      // 以对手果罐为坐标系，等比缩放到观战窗口，避免不同屏幕比例拉开已接触的水果。
      const fit = Math.min(this.w / width, this.h / height);
      ctx.save();
      ctx.translate((this.w - width * fit) / 2, (this.h - height * fit) / 2);
      ctx.scale(fit, fit);
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.24)';
      ctx.strokeRect(0, 0, width, height);
      if (this.shakeTimer > 0) {
        const amp = this.shakeTimer * 12;
        ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
      }

      // Subtle vertical grid lines
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 40; gx < width; gx += 40) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
      }
      ctx.stroke();

      const isDanger = Boolean(snap.danger);
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = isDanger ? 2.4 : 1.4;
      ctx.strokeStyle = isDanger ? 'rgba(239, 68, 68, 0.82)' : 'rgba(239, 68, 68, 0.28)';
      ctx.beginPath();
      ctx.moveTo(8, dangerY);
      ctx.lineTo(width - 8, dangerY);
      ctx.stroke();
      ctx.restore();

      if (typeof snap.aimX === 'number' && typeof snap.curTier === 'number') {
        const r = radiusFor(snap.curTier);
        const ax = Math.max(r + 4, Math.min(width - r - 4, snap.aimX * width));
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.32)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax, spawnY + r);
        ctx.lineTo(ax, height - 4);
        ctx.stroke();
        ctx.restore();
        drawFruitBody(ctx, ax, spawnY, r, snap.curTier, 1, false, 0, dpr);
      }

      const balls = Array.isArray(snap.balls) ? snap.balls : [];
      for (let i = 0; i < balls.length; i += 1) {
        const b = balls[i];
        const r = radiusFor(b.t);
        const x = b.x * width;
        const y = b.y * height;
        drawFruitBody(ctx, x, y, r, b.t, 1, Boolean(b.g), 0, dpr);
      }

      ctx.restore();
    }
  }

  // ===== Mode Lifecycle =====
  function clearJars() {
    if (soloJar) { soloJar.destroy(); soloJar = null; }
    if (p1Jar) { p1Jar.destroy(); p1Jar = null; }
    if (p2Jar) { p2Jar.destroy(); p2Jar = null; }
    remoteMirror = null;
  }

  function updateSfxButtons() {
    const icon = audio.isEnabled() ? '🔊' : '🔇';
    dom.btnSfx.textContent = icon;
    dom.btnDuelSfx.textContent = icon;
  }

  function isDuelMatchMode() {
    return currentMode === 'duel-online' || currentMode === 'duel-seed';
  }

  function updateBoosterUI() {
    const locked = isDuelMatchMode();
    dom.cntShake.textContent = String(boosters.shake);
    dom.cntClean.textContent = String(boosters.clean);
    dom.cntSwap.textContent = String(boosters.swap);
    dom.btnShake.disabled = boosters.shake <= 0 || locked;
    dom.btnClean.disabled = boosters.clean <= 0 || locked;
    dom.btnSwap.disabled = boosters.swap <= 0 || locked;
  }

  function pushOnlineLiveState(score, force, overrideStatus) {
    if (currentMode !== 'duel-online' || !params.duelId) return;
    const activeJar = p1Jar || soloJar;
    const now = performance.now();
    const isDanger = Boolean(activeJar && activeJar.dangerTimer > 0.6);
    const minInterval = rivalLive.transport === 'p2p' ? 140 : 420;
    if (!force && isDanger === lastDangerSent && now - lastLiveSyncAt < minInterval) return;
    lastLiveSyncAt = now;
    lastDangerSent = isDanger;
    const status = overrideStatus || (isDanger ? 'danger' : 'playing');
    const pct = Math.round(((SEED_DURATION - roundTimeLeft) / SEED_DURATION) * 100);
    boardSeq += 1;
    kit.postBridge(GAME_ID, 'duel-live-state', {
      score,
      progress: Math.max(0, Math.min(100, pct)),
      remaining: Math.max(0, Math.ceil(roundTimeLeft)),
      status,
      ...(status === 'finished' || status === 'overflow' ? { finishedScore: score } : {}),
      ...(activeJar ? { board: activeJar.exportSnapshot(boardSeq) } : {}),
      immediate: Boolean(force),
    });
  }

  function syncOnlineDuelHud(myScore) {
    if (currentMode !== 'duel-online') return;
    const rivalScore = rivalLive.finishedScore !== null ? rivalLive.finishedScore : rivalLive.score;
    dom.duelP1Score.textContent = String(myScore);
    dom.duelP2Score.textContent = String(rivalScore);
    const statusText =
      rivalLive.status === 'finished' || rivalLive.status === 'overflow'
        ? '🏁 已完赛'
        : rivalLive.status === 'danger'
          ? '⚠️ 快溢出'
          : rivalLive.peerOnline
            ? '实时观战'
            : '等待进场';
    dom.p2NameTag.textContent = `👀 ${params.p2} · ${statusText}`;
    if (dom.duelNetPill) {
      dom.duelNetPill.textContent =
        rivalLive.transport === 'p2p' ? '⚡直连' : rivalLive.peerOnline ? '🌐联机' : '📡';
    }
    if (dom.p2Waiting) {
      dom.p2Waiting.classList.toggle('hidden', rivalLive.peerOnline);
    }
  }

  function updateSeedProgressUI(score) {
    if (currentMode === 'duel-online') {
      syncOnlineDuelHud(score);
      return;
    }
    if (currentMode !== 'duel-seed') return;
    if (activeChallenge) {
      const target = Math.max(1, activeChallenge.score);
      const pct = Math.min(100, Math.round((score / target) * 100));
      dom.seedBarFill.style.width = `${pct}%`;
      const diff = score - activeChallenge.score;
      const status = diff >= 0 ? `领先 +${diff}` : `追赶中 ${diff}`;
      dom.seedRivalText.textContent = `挑战 ${activeChallenge.challenger}（${activeChallenge.score}分）· ${status}`;
    } else {
      dom.seedRivalText.textContent = params.duelId
        ? `⚔️ 双机同种子 PK：${params.p1} VS ${params.p2}`
        : `同种子 90s 计时挑战（种子 #${currentSeed}）`;
      dom.seedBarFill.style.width = `${Math.round(((SEED_DURATION - roundTimeLeft) / SEED_DURATION) * 100)}%`;
    }
  }

  function startMode(mode, options) {
    const opts = options || {};
    clearJars();
    roundOver = false;
    lastFrameTs = 0;
    requestTick();
    currentMode = mode;
    dom.modal.classList.add('hidden');

    if (opts.seed) currentSeed = opts.seed;
    else if (!isDuelMatchMode() || !opts.keepSeed) currentSeed = kit.randomSeed();
    if (opts.clearChallenge) activeChallenge = null;

    if (mode === 'duel-local') {
      currentMode = 'solo';
    }

    if (currentMode === 'duel-online') {
      // 双机上下分屏实时对战：上方对手实时画面（直立只读），下方我方操控果罐
      dom.soloHud.classList.add('hidden');
      dom.seedBanner.classList.add('hidden');
      dom.evoStrip.classList.add('hidden');
      dom.soloStage.classList.add('hidden');
      dom.soloBoosters.classList.add('hidden');
      dom.duelStage.classList.remove('hidden');

      dom.duelP1Name.textContent = params.p1;
      dom.duelP2Name.textContent = params.p2;
      dom.p1NameTag.textContent = `${params.p1} · 我方果罐`;
      dom.p2Panel.classList.remove('face-flip');
      roundTimeLeft = DUEL_DURATION;
      dom.duelTimer.textContent = `${DUEL_DURATION}s`;

      remoteMirror = new RemoteFruitMirror(dom.p2Canvas);
      p1Jar = new FruitJar(dom.p1Canvas, {
        id: 'p1',
        compact: true,
        rng: kit.createRng(currentSeed),
        toastEl: dom.p1Toast,
        isFlipped: () => false,
        onScore: (sc) => {
          syncOnlineDuelHud(sc);
          pushOnlineLiveState(sc, true);
        },
        onAttack: (nextTier, comboCount) => {
          if (params.duelId) {
            kit.postBridge(GAME_ID, 'duel-attack', {
              kind: 'garbage',
              power: nextTier >= 7 || comboCount >= 3 ? 2 : 1,
            });
            if (remoteMirror) remoteMirror.pulseShake();
            showToast(dom.p1Toast, `🚀 向 ${params.p2} 投出捣蛋果！`);
          }
        },
        onOverflow: () => finishSoloOrSeed('水果满溢啦！', true),
      });

      syncOnlineDuelHud(0);
      roundOver = true;
      return;
    }

    // Solo / Friend Seed PK（全屏果罐）
    dom.duelStage.classList.add('hidden');
    dom.soloHud.classList.remove('hidden');
    dom.evoStrip.classList.remove('hidden');
    dom.soloStage.classList.remove('hidden');
    dom.soloBoosters.classList.remove('hidden');

    dom.btnModeToggle.classList.remove('hidden');
    dom.btnRestart.classList.remove('hidden');
    dom.btnSeedPk.classList.remove('hidden');

    unlockedMaxTier = 0;
    buildEvoStrip();
    boosters = { shake: 2, clean: 2, swap: 3 };
    updateBoosterUI();

    dom.soloScore.textContent = '0';
    if (currentMode === 'duel-seed') {
      dom.seedBanner.classList.remove('hidden');
      dom.soloBestLabel.textContent = activeChallenge ? '目标' : '种子';
      dom.soloBest.textContent = activeChallenge ? String(activeChallenge.score) : `#${currentSeed % 10000}`;
      roundTimeLeft = activeChallenge && activeChallenge.durationSec ? activeChallenge.durationSec : SEED_DURATION;
      dom.seedTimer.textContent = `${Math.ceil(roundTimeLeft)}s`;
      updateSeedProgressUI(0);
    } else {
      dom.seedBanner.classList.add('hidden');
      dom.soloBestLabel.textContent = '最高';
      dom.soloBest.textContent = String(bestScore);
    }

    soloJar = new FruitJar(dom.soloCanvas, {
      id: 'solo',
      compact: false,
      rng: kit.createRng(currentSeed),
      toastEl: dom.soloToast,
      isFlipped: () => false,
      onScore: (sc) => {
        dom.soloScore.textContent = String(sc);
        if (currentMode === 'solo' && sc > bestScore) {
          bestScore = kit.saveBestNumber(BEST_KEY, sc);
          dom.soloBest.textContent = String(bestScore);
        }
        updateSeedProgressUI(sc);
      },
      onMergeTier: (tier) => updateEvoStrip(tier),
      onOverflow: () => finishSoloOrSeed('水果满溢啦！', true),
    });

    renderNextPreview(soloJar.currentTier);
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

  function applyOnlineResolvedModal(payload) {
    const activeJar = p1Jar || soloJar;
    const myScore = typeof payload.myScore === 'number' ? payload.myScore : (activeJar ? activeJar.score : 0);
    const rivalScore = typeof payload.rivalScore === 'number' ? payload.rivalScore : rivalLive.score;
    const outcome = payload.outcome || (myScore > rivalScore ? 'win' : myScore < rivalScore ? 'lose' : 'draw');
    if (outcome === 'win') audio.playWin();
    else audio.playLose();

    dom.btnModalShare.classList.add('hidden');
    dom.modalBadge.textContent = '双机实时对战结算';
    dom.modalTitle.textContent =
      outcome === 'win'
        ? '🏆 你赢得了胜利！'
        : outcome === 'lose'
          ? '惜败一筹！'
          : '🤝 势均力敌平局！';
    dom.modalDesc.textContent =
      outcome === 'win'
        ? `你以 ${myScore} : ${rivalScore} 战胜 ${params.p2}，战绩已同步至双人账簿！`
        : outcome === 'lose'
          ? `${params.p2} 以 ${rivalScore} : ${myScore} 胜出，马上再约一局复仇！`
          : `双方同样拿下 ${myScore} 分平局，再来一局决出高下！`;
    renderStats([
      { label: `${params.p1} 得分`, value: String(myScore) },
      { label: `${params.p2} 得分`, value: String(rivalScore) },
    ]);
    dom.btnModalPrimary.textContent = '⚔️ 再约一局双机对战';
    dom.btnModalSecondary.textContent = '返回游戏大厅';
    dom.modal.classList.remove('hidden');
  }

  function finishSoloOrSeed(reason, isOverflow) {
    if (roundOver) return;
    roundOver = true;
    const activeJar = currentMode === 'duel-online' ? p1Jar : soloJar;
    const score = activeJar ? activeJar.score : 0;
    const maxFruit = FRUITS[activeJar ? activeJar.maxTier : 0];

    if (score > bestScore) {
      bestScore = kit.saveBestNumber(BEST_KEY, score);
    }

    lastShareCode = kit.encodeChallenge({
      slug: GAME_ID,
      seed: currentSeed,
      challenger: params.p1,
      score,
      durationSec: SEED_DURATION,
      metric: 'score',
    });

    if (currentMode === 'duel-online' && params.duelId) {
      pushOnlineLiveState(score, true, isOverflow ? 'overflow' : 'finished');
      dom.btnModalShare.classList.add('hidden');
      const rivalScore = rivalLive.finishedScore !== null ? rivalLive.finishedScore : rivalLive.score;
      dom.modalBadge.textContent = '双机实时对战完赛';
      dom.modalTitle.textContent = `🍉 本局得分 ${score}`;
      dom.modalDesc.textContent = `${reason} 正在提交成绩，请稍候。`;
      renderStats([
        { label: `${params.p1} 得分`, value: String(score) },
        { label: `${params.p2} 实时分`, value: String(rivalScore) },
      ]);
      dom.btnModalPrimary.textContent = '⚔️ 再约一局双机对战';
      dom.btnModalSecondary.textContent = '返回游戏大厅';
      dom.modal.classList.remove('hidden');

      kit.postBridge(GAME_ID, 'duel-finish', {
        mode: 'duel-online',
        duelId: params.duelId,
        p1Name: params.p1,
        p2Name: params.p2,
        p1Score: score,
        p2Score: rivalScore,
        score,
        winner: 'draw',
      });
      return;
    }

    dom.btnModalShare.classList.remove('hidden');

    if (currentMode === 'duel-seed' && activeChallenge) {
      const rival = activeChallenge;
      const winner = score > rival.score ? 'p1' : score < rival.score ? 'p2' : 'draw';
      if (winner === 'p1') audio.playWin();
      else audio.playLose();

      dom.modalBadge.textContent = '好友同种子 PK 结算';
      dom.modalTitle.textContent =
        winner === 'p1' ? '🎉 挑战成功！' : winner === 'p2' ? '惜败一筹！' : '🤝 势均力敌平局！';
      dom.modalDesc.textContent = `${reason} 同一套水果掉落序列下，你的得分是 ${score} 分。`;
      renderStats([
        { label: `你的得分`, value: String(score) },
        { label: `${rival.challenger} 得分`, value: String(rival.score) },
      ]);
      dom.btnModalPrimary.textContent = '同种子再战一次';
      dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';

      kit.postBridge(GAME_ID, 'duel-finish', {
        mode: 'duel-seed',
        p1Name: params.p1,
        p2Name: rival.challenger,
        p1Score: score,
        p2Score: rival.score,
        winner,
      });
    } else {
      audio.playLose();
      dom.modalBadge.textContent = params.duelId
        ? '双机同种子 PK 完赛'
        : currentMode === 'duel-seed'
          ? '90s 限时挑战完成'
          : '本局水果丰收';
      dom.modalTitle.textContent = score >= 1000 ? '🍉 合成宗师！' : '🍊 继续冲刺大西瓜';
      dom.modalDesc.textContent = params.duelId
        ? `${reason} 你的成绩 ${score} 分已自动提交，双方完赛后将立即公布胜负！`
        : `${reason} 最高合出「${maxFruit.emoji} ${maxFruit.name}」，可生成战书发给好友在另一台手机挑战！`;
      renderStats([
        { label: '本局得分', value: String(score) },
        { label: '历史最高', value: String(bestScore) },
      ]);
      dom.btnModalPrimary.textContent = '再来一局';
      dom.btnModalSecondary.textContent = '📱 邀请双机实时对战';

      if (currentMode === 'duel-seed' && params.duelId) {
        kit.postBridge(GAME_ID, 'duel-finish', {
          mode: 'duel-seed',
          duelId: params.duelId,
          p1Name: params.p1,
          p2Name: params.p2,
          p1Score: score,
          p2Score: 0,
          score,
          winner: 'draw',
        });
      }
    }

    dom.modal.classList.remove('hidden');
  }

  function finishDuel(forcedWinner, reason) {
    if (roundOver) return;
    roundOver = true;
    const p1Score = p1Jar ? p1Jar.score : 0;
    const p2Score = p2Jar ? p2Jar.score : 0;
    const winner = forcedWinner || (p1Score > p2Score ? 'p1' : p2Score > p1Score ? 'p2' : 'draw');
    audio.playWin();

    dom.btnModalShare.classList.add('hidden');
    dom.modalBadge.textContent = '双人同屏对战结算';
    dom.modalTitle.textContent =
      winner === 'draw'
        ? '🤝 难分高下 · 平局！'
        : `🏆 ${winner === 'p1' ? params.p1 : params.p2} 获胜！`;
    dom.modalDesc.textContent = reason || '90 秒限时已到，按双方最终水果总分决出胜负！';
    renderStats([
      { label: `${params.p1} 得分`, value: String(p1Score) },
      { label: `${params.p2} 得分`, value: String(p2Score) },
    ]);
    dom.btnModalPrimary.textContent = '⚔️ 再战一局';
    dom.btnModalSecondary.textContent = '返回单人模式';
    dom.modal.classList.remove('hidden');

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

  // ===== Main Loop (Visibility-Aware RAF) =====
  let rafId = 0;

  function requestTick() {
    if (!rafId && !document.hidden) rafId = requestAnimationFrame(tick);
  }

  function tick(ts) {
    rafId = 0;
    if (document.hidden) return;
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(0.033, Math.max(0.001, (ts - lastFrameTs) / 1000));
    lastFrameTs = ts;

    // Keyboard aim controls (each phone controls ONLY its own jar!)
    const moveSpeed = 280 * dt;
    if (!roundOver) {
      const targetJar = currentMode === 'duel-online' ? p1Jar : soloJar;
      if (targetJar) {
        if (keyState.a || keyState.left) targetJar.moveAim(-moveSpeed);
        if (keyState.d || keyState.right) targetJar.moveAim(moveSpeed);
      }
    }

    if (currentMode === 'duel-online') {
      if (!roundOver) {
        const previous = Math.ceil(roundTimeLeft);
        roundTimeLeft = Math.max(0, DUEL_DURATION - (Date.now() - startsAt) / 1000);
        if (previous !== Math.ceil(roundTimeLeft)) {
          dom.duelTimer.textContent = `${Math.ceil(roundTimeLeft)}s`;
        }
        if (p1Jar) {
          p1Jar.step(dt);
          pushOnlineLiveState(p1Jar.score, false);
        }
        if (roundTimeLeft <= 0) {
          finishSoloOrSeed('90 秒倒计时结束！', false);
        }
      }
      if (p1Jar) p1Jar.render();
      if (remoteMirror) remoteMirror.step(dt);
    } else if (soloJar) {
      if (!roundOver) {
        if (currentMode === 'duel-seed') {
          const previous = Math.ceil(roundTimeLeft);
          roundTimeLeft = Math.max(0, roundTimeLeft - dt);
          if (previous !== Math.ceil(roundTimeLeft)) {
            dom.seedTimer.textContent = `${Math.ceil(roundTimeLeft)}s`;
            if (!activeChallenge) updateSeedProgressUI(soloJar.score);
          }
          if (roundTimeLeft <= 0) {
            finishSoloOrSeed('90 秒倒计时结束！', false);
          }
        }
        soloJar.step(dt);
      }
      soloJar.render();
    }

    const activeNeedsSim = currentMode === 'duel-online'
      ? true
      : Boolean(soloJar && soloJar.needsSimulation());
    if (!roundOver && (currentMode !== 'solo' || keyState.a || keyState.d ||
        keyState.left || keyState.right || activeNeedsSim)) {
      requestTick();
    } else {
      lastFrameTs = 0;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    } else if (!rafId) {
      lastFrameTs = 0;
      requestTick();
    }
  });

  // ===== Event Bindings =====
  dom.btnSfx.addEventListener('click', () => { audio.toggleSfx(); updateSfxButtons(); });
  dom.btnDuelSfx.addEventListener('click', () => { audio.toggleSfx(); updateSfxButtons(); });

  dom.btnRestart.addEventListener('click', () => {
    audio.playTap();
    startMode(currentMode, { keepSeed: Boolean(activeChallenge) });
  });

  dom.btnModeToggle.addEventListener('click', () => {
    audio.playTap();
    kit.postBridge(GAME_ID, 'request-duel', {});
  });

  dom.btnBackSolo.addEventListener('click', () => {
    audio.playTap();
    startMode('solo', { clearChallenge: true });
  });

  dom.btnDuelRestart.addEventListener('click', () => {
    audio.playTap();
    kit.postBridge(GAME_ID, 'request-duel', {});
  });

  dom.btnFlip.addEventListener('click', () => {
    audio.playTap();
    faceFlip = !faceFlip;
    dom.p2Panel.classList.toggle('face-flip', faceFlip);
    showToast(dom.p2Toast, faceFlip ? '已切换：面对面翻转视角' : '已切换：桌面直立双键盘视角');
  });

  dom.btnShake.addEventListener('click', () => {
    if (!soloJar || boosters.shake <= 0 || roundOver) return;
    if (soloJar.shakeJar()) {
      boosters.shake -= 1;
      updateBoosterUI();
    }
  });

  dom.btnClean.addEventListener('click', () => {
    if (!soloJar || boosters.clean <= 0 || roundOver) return;
    if (soloJar.cleanSmallFruits()) {
      boosters.clean -= 1;
      updateBoosterUI();
    }
  });

  dom.btnSwap.addEventListener('click', () => {
    if (!soloJar || boosters.swap <= 0 || roundOver) return;
    if (soloJar.swapFruit()) {
      boosters.swap -= 1;
      updateBoosterUI();
    }
  });

  dom.btnSeedPk.addEventListener('click', () => {
    audio.playTap();
    startMode('duel-seed', { clearChallenge: true });
  });

  dom.btnModalShare.addEventListener('click', async () => {
    if (!lastShareCode) return;
    audio.playTap();
    kit.postBridge(GAME_ID, 'duel-share', { challengeCode: lastShareCode });
    const copied = await kit.copyText(lastShareCode);
    dom.btnModalShare.textContent = copied ? '✅ 战书挑战码已复制！' : `挑战码：${lastShareCode}`;
    setTimeout(() => {
      dom.btnModalShare.textContent = '📩 复制好友同种子战书';
    }, 2200);
  });

  dom.btnModalPrimary.addEventListener('click', () => {
    audio.playTap();
    if (currentMode === 'duel-online') {
      kit.postBridge(GAME_ID, 'request-duel', {});
      return;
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
        requestTick();
        pushOnlineLiveState(0, true, 'playing');
        return;
      }
      if (type === 'duel-submitted') {
        dom.modalDesc.textContent = '成绩已提交，等待对方完赛。';
        return;
      }
      if (type === 'duel-connection') {
        rivalLive.peerOnline = Boolean(payload.peerOnline);
        if (typeof payload.transport === 'string') rivalLive.transport = payload.transport;
        syncOnlineDuelHud(p1Jar ? p1Jar.score : 0);
        return;
      }
      if (type === 'duel-remote-state') {
        rivalLive.peerOnline = true;
        if (typeof payload.score === 'number') rivalLive.score = payload.score;
        if (typeof payload.status === 'string') rivalLive.status = payload.status;
        if (typeof payload.finishedScore === 'number') rivalLive.finishedScore = payload.finishedScore;
        if (payload.board && remoteMirror) {
          remoteMirror.applySnapshot(payload.board);
        }
        syncOnlineDuelHud(p1Jar ? p1Jar.score : 0);
        return;
      }
      if (type === 'duel-remote-attack' && !roundOver && p1Jar) {
        const count = Math.max(1, Math.min(2, Number(payload.power) || 1));
        for (let i = 0; i < count; i += 1) {
          p1Jar.injectGarbage();
        }
        requestTick();
        return;
      }
      if (type === 'duel-resolved') {
        roundOver = true;
        applyOnlineResolvedModal(payload);
      }
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'a' || e.key === 'A') keyState.a = true;
    if (e.key === 'd' || e.key === 'D') keyState.d = true;
    if (e.key === 'ArrowLeft') { keyState.left = true; e.preventDefault(); }
    if (e.key === 'ArrowRight') { keyState.right = true; e.preventDefault(); }

    if (roundOver) return;
    if (keyState.a || keyState.d || keyState.left || keyState.right) requestTick();
    const targetJar = currentMode === 'duel-online' ? p1Jar : soloJar;
    if (targetJar) {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        targetJar.drop();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'a' || e.key === 'A') keyState.a = false;
    if (e.key === 'd' || e.key === 'D') keyState.d = false;
    if (e.key === 'ArrowLeft') keyState.left = false;
    if (e.key === 'ArrowRight') keyState.right = false;
  });

  window.addEventListener('resize', () => {
    if (soloJar) soloJar.resize();
    if (p1Jar) p1Jar.resize();
    if (p2Jar) p2Jar.resize();
    if (remoteMirror) remoteMirror.resize();
  });

  // Boot
  updateSfxButtons();
  startMode(currentMode, { seed: currentSeed, keepSeed: true });
  kit.postBridge(GAME_ID, 'ready', { mode: currentMode });
})(window);
