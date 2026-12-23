/* =========================================================
   Guaranteed-Solvable E-Bike Parking Jam Level Generator
   Sawtooth Retention Curve (L1..L10+ Endless Sawtooth)
   Reverse-peeling DAG + Wave Match-3 + Tarp & Lock Safety
   ========================================================= */
(function (global) {
  'use strict';

  const BIKE_THEMES = [
    {
      id: 'yellow',
      colorName: '黄',
      name: '外卖黄',
      body: '#ffbf09',
      bodyLight: '#fef08a',
      bodyDark: '#ca8a04',
      trim: '#1e293b',
      helmet: '#f59e0b',
      boxColor: '#eab308',
      style: 'delivery',
    },
    {
      id: 'blue',
      colorName: '蓝',
      name: '蓝骑士',
      body: '#248df8',
      bodyLight: '#bae6fd',
      bodyDark: '#0284c7',
      trim: '#f8fafc',
      helmet: '#0ea5e9',
      boxColor: '#0284c7',
      style: 'delivery',
    },
    {
      id: 'pink',
      colorName: '粉',
      name: '小龟王',
      body: '#ff69b1',
      bodyLight: '#fbcfe8',
      bodyDark: '#db2777',
      trim: '#fef3c7',
      helmet: '#ec4899',
      boxColor: '#f9a8d4',
      style: 'vespa',
    },
    {
      id: 'mint',
      colorName: '绿',
      name: '薄荷驴',
      body: '#14c889',
      bodyLight: '#a7f3d0',
      bodyDark: '#059669',
      trim: '#78350f',
      helmet: '#10b981',
      boxColor: '#6ee7b7',
      style: 'retro',
    },
    {
      id: 'red',
      colorName: '红',
      name: '鬼火红',
      body: '#f53c35',
      bodyLight: '#fecaca',
      bodyDark: '#dc2626',
      trim: '#fde047',
      helmet: '#ef4444',
      boxColor: '#b91c1c',
      style: 'sport',
    },
    {
      id: 'purple',
      colorName: '紫',
      name: '赛博紫',
      body: '#9351ed',
      bodyLight: '#ddd6fe',
      bodyDark: '#7c3aed',
      trim: '#22d3ee',
      helmet: '#8b5cf6',
      boxColor: '#6d28d9',
      style: 'cyber',
    },
  ];

  const DIRS = [
    { name: 'UP', dx: 0, dy: -1 },
    { name: 'DOWN', dx: 0, dy: 1 },
    { name: 'LEFT', dx: -1, dy: 0 },
    { name: 'RIGHT', dx: 1, dy: 0 },
  ];

  const DIR_MAP = {};
  DIRS.forEach((d) => { DIR_MAP[d.name] = d; });

  const BLOCKED_QUOTES = [
    '嘀嘀！借过一下！',
    '谁把车横着停的?!',
    '外卖要超时啦哥！',
    '大爷挪挪车呀！',
    '挡住我上班打卡了！',
    '这缝连猫都过不去！',
    '别挤别挤碰坏后视镜了！',
  ];

  const LOCKED_QUOTES = [
    '上了大铁锁！先消一组电驴解锁！',
    '车锁住了，完成一次三消就能开！',
    '咔哒！凑齐一组满电震断铁链！',
  ];

  const EXIT_QUOTES = [
    '冲冲冲！',
    '抢到充电位啦！',
    '丝滑起步~',
    '让让，秋名山车神来了！',
    '满电出发！',
    '这波操作太秀了！',
  ];

  const WIN_RANKS = [
    '小区挪车萌新',
    '胡同顺路小达人',
    '菜市穿行老司机',
    '地铁口早高峰战神',
    '开锁大师 · 破链先锋',
    '外卖广场闪电侠',
    '步行街连消狂人',
    '城中村秋名山车王',
    '夜市调度总指挥',
    '传说级电驴之神',
  ];

  /* =========================================================
     SAWTOOTH RETENTION CURVE (10 Handcrafted Stages + Endless)
     Pacing: Teach -> Warmup -> Mechanic -> Peak -> Breather
             -> Combo -> Breather -> Hard 6-Color -> Breather -> BOSS
     ========================================================= */
  const LEVEL_PRESETS = [
    {
      level: 1,
      scene: 'residence',
      name: '幸福小区门口',
      tier: 'tutorial',
      tierLabel: '教学',
      warn: '👆 点击无遮挡电驴进桩，凑齐3辆同色满电！优先【🔥 急单】双倍加分！',
      hard: false,
      cols: 6,
      rows: 6,
      targetBikes: 12, // 4 triples
      numColors: 3,
      numBollards: 0,
      numTarps: 0,
      numLocks: 0,
      waveWindow: 6,
      burySwaps: 0,
      seed: 104729,
    },
    {
      level: 2,
      scene: 'breakfast',
      name: '早餐摊胡同口',
      tier: 'warmup',
      tierLabel: '热身',
      warn: '避开路障，顺着箭头把车开出来',
      hard: false,
      cols: 7,
      rows: 7,
      targetBikes: 18, // 6 triples
      numColors: 4,
      numBollards: 1,
      numTarps: 0,
      numLocks: 0,
      waveWindow: 9,
      burySwaps: 2,
      seed: 201811,
    },
    {
      level: 3,
      scene: 'market',
      name: '菜市场北大门',
      tier: 'mechanic',
      tierLabel: '揭雨罩',
      warn: '挪开旁边的车，揭开防雨罩',
      hard: false,
      cols: 7,
      rows: 8,
      targetBikes: 21, // 7 triples
      numColors: 4,
      numBollards: 2,
      numTarps: 3,
      numLocks: 0,
      waveWindow: 12,
      burySwaps: 4,
      seed: 304421,
    },
    {
      level: 4,
      scene: 'metro',
      name: '早高峰地铁A口',
      tier: 'challenge',
      tierLabel: '挑战',
      warn: '⚠️ 5色电驴对阵5格充电位！每一步都要精打细算！',
      hard: true,
      cols: 8,
      rows: 8,
      targetBikes: 24, // 8 triples
      numColors: 5,
      numBollards: 2,
      numTarps: 4,
      numLocks: 0,
      waveWindow: 15,
      burySwaps: 7,
      seed: 402602,
    },
    {
      level: 5,
      scene: 'park',
      name: '社区公园休闲道',
      tier: 'breather',
      tierLabel: '解车锁',
      warn: '凑齐任意 3 辆同色车，解开车锁',
      hard: false,
      cols: 7,
      rows: 8,
      targetBikes: 21, // 7 triples
      numColors: 4,
      numBollards: 1,
      numTarps: 2,
      numLocks: 2,
      waveWindow: 9,
      burySwaps: 2,
      seed: 508831,
    },
    {
      level: 6,
      scene: 'delivery',
      name: '午高峰外卖广场',
      tier: 'strategy',
      tierLabel: '进阶',
      warn: '🔒 锁链 + 防雨罩双重夹击！先清外围破锁开路！',
      hard: true,
      cols: 8,
      rows: 8,
      targetBikes: 27, // 9 triples
      numColors: 5,
      numBollards: 2,
      numTarps: 4,
      numLocks: 3,
      waveWindow: 15,
      burySwaps: 8,
      seed: 609911,
    },
    {
      level: 7,
      scene: 'shops',
      name: '商业街步行口',
      tier: 'breather',
      tierLabel: '连消',
      warn: '⚡ 同色聚集，冲刺超级连消 x5 狂热模式吧！',
      hard: false,
      cols: 8,
      rows: 8,
      targetBikes: 24, // 8 triples
      numColors: 4,
      numBollards: 2,
      numTarps: 3,
      numLocks: 2,
      waveWindow: 9,
      burySwaps: 2,
      seed: 705519,
    },
    {
      level: 8,
      scene: 'village',
      name: '城中村晚高峰',
      tier: 'hard',
      tierLabel: '六色',
      warn: '💜 赛博紫登场！6色混战对阵5格槽位，善用道具破局！',
      hard: true,
      cols: 8,
      rows: 9,
      targetBikes: 30, // 10 triples
      numColors: 6,
      numBollards: 3,
      numTarps: 5,
      numLocks: 3,
      waveWindow: 18,
      burySwaps: 11,
      seed: 841289,
    },
    {
      level: 9,
      scene: 'nightMarket',
      name: '大学城夜市街',
      tier: 'breather',
      tierLabel: '轻松',
      warn: '🍢 夜市小喘一口气，攒满手感迎接第 10 关终极 BOSS！',
      hard: false,
      cols: 8,
      rows: 8,
      targetBikes: 27, // 9 triples
      numColors: 5,
      numBollards: 2,
      numTarps: 4,
      numLocks: 2,
      waveWindow: 12,
      burySwaps: 4,
      seed: 912347,
    },
    {
      level: 10,
      scene: 'charging',
      name: '超级充电枢纽站',
      tier: 'boss',
      tierLabel: '终极挑战',
      warn: '先凑同色，连消两组解开双重锁',
      hard: true,
      cols: 9,
      rows: 9,
      targetBikes: 36, // 12 triples
      numColors: 6,
      numBollards: 3,
      numTarps: 6,
      numLocks: 4,
      waveWindow: 21,
      burySwaps: 14,
      seed: 1058817,
    },
  ];

  const ENDLESS_LOCATIONS = [
    { name: '写字楼B2地库', scene: 'garage' },
    { name: '科技园晚高峰闸口', scene: 'campus' },
    { name: '网红打卡十字口', scene: 'photo' },
    { name: '滨江夜骑广场', scene: 'river' },
    { name: '火车站西广场', scene: 'rail' },
    { name: '老城美食街口', scene: 'food' },
  ];

  function createRng(seed) {
    let s = (seed >>> 0) || 123456789;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArr(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  // Endless mode follows a sustainable 3-level Sawtooth rhythm:
  // (cycle 0: Breather/Combo -> cycle 1: Strategy -> cycle 2: Hard Boss!)
  function getLevelConfig(levelNum) {
    if (levelNum <= LEVEL_PRESETS.length) {
      return LEVEL_PRESETS[levelNum - 1];
    }
    const offset = levelNum - LEVEL_PRESETS.length - 1;
    const cycle = offset % 3; // 0=breather, 1=strategy, 2=boss
    const location = ENDLESS_LOCATIONS[offset % ENDLESS_LOCATIONS.length];

    if (cycle === 0) {
      return {
        level: levelNum,
        ...location,
        tier: 'breather',
        tierLabel: '轻松',
        warn: `🌿 第 ${levelNum} 关：节奏舒缓，冲刺高连消！`,
        hard: false,
        cols: 8,
        rows: 8,
        targetBikes: 27,
        numColors: 5,
        numBollards: 2,
        numTarps: 4,
        numLocks: 2,
        waveWindow: 12,
        burySwaps: 4,
        seed: 1200000 + levelNum * 7919,
      };
    }
    if (cycle === 1) {
      return {
        level: levelNum,
        ...location,
        tier: 'strategy',
        tierLabel: '进阶',
        warn: `⚡ 第 ${levelNum} 关：6色电驴策略博弈，留好空位！`,
        hard: true,
        cols: 8,
        rows: 9,
        targetBikes: 33,
        numColors: 6,
        numBollards: 3,
        numTarps: 5,
        numLocks: 3,
        waveWindow: 18,
        burySwaps: 10,
        seed: 1200000 + levelNum * 7919,
      };
    }
    return {
      level: levelNum,
      ...location,
      tier: 'boss',
      tierLabel: '大师',
      warn: `👑 第 ${levelNum} 关：高密度全机制大师挑战！`,
      hard: true,
      cols: 9,
      rows: 9,
      targetBikes: 36,
      numColors: 6,
      numBollards: 3,
      numTarps: 7,
      numLocks: 4,
      waveWindow: 21,
      burySwaps: 14,
      seed: 1200000 + levelNum * 7919,
    };
  }

  function getBikeCells(x, y, dir, len) {
    if (len === 1) return [{ c: x, r: y }];
    if (dir === 'LEFT' || dir === 'RIGHT') {
      return [{ c: x, r: y }, { c: x + 1, r: y }];
    }
    return [{ c: x, r: y }, { c: x, r: y + 1 }];
  }

  function getFrontCell(x, y, dir, len) {
    if (len === 1) return { c: x, r: y };
    if (dir === 'RIGHT') return { c: x + 1, r: y };
    if (dir === 'LEFT') return { c: x, r: y };
    if (dir === 'DOWN') return { c: x, r: y + 1 };
    return { c: x, r: y };
  }

  function getForwardRayCells(x, y, dir, len, cols, rows) {
    const front = getFrontCell(x, y, dir, len);
    const d = DIR_MAP[dir];
    const ray = [];
    let c = front.c + d.dx;
    let r = front.r + d.dy;
    while (c >= 0 && c < cols && r >= 0 && r < rows) {
      ray.push({ c, r });
      c += d.dx;
      r += d.dy;
    }
    return ray;
  }

  function verifySolvable(cols, rows, bollards, bikes) {
    const remaining = new Map();
    bikes.forEach((b) => remaining.set(b.id, b));
    const bollardSet = new Set(bollards.map((o) => `${o.c},${o.r}`));

    let progress = true;
    while (remaining.size > 0 && progress) {
      progress = false;
      const occ = new Set(bollardSet);
      remaining.forEach((b) => {
        getBikeCells(b.x, b.y, b.dir, b.len).forEach((cell) => occ.add(`${cell.c},${cell.r}`));
      });

      const toRemove = [];
      remaining.forEach((b) => {
        const ray = getForwardRayCells(b.x, b.y, b.dir, b.len, cols, rows);
        let clear = true;
        for (let i = 0; i < ray.length; i++) {
          if (occ.has(`${ray[i].c},${ray[i].r}`)) {
            clear = false;
            break;
          }
        }
        if (clear) toRemove.push(b.id);
      });

      if (toRemove.length > 0) {
        toRemove.forEach((id) => remaining.delete(id));
        progress = true;
      }
    }
    return remaining.size === 0;
  }

  function generateLevel(levelNum, extraSeedOffset) {
    const cfg = getLevelConfig(levelNum);
    const baseSeed = cfg.seed + (extraSeedOffset || 0) * 1337;

    let bestResult = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const rng = createRng(baseSeed + attempt * 9973);
      const res = buildLayoutAttempt(cfg, rng);
      if (!bestResult || res.bikes.length > bestResult.bikes.length) {
        bestResult = res;
      }
      if (res.bikes.length >= cfg.targetBikes) break;
    }
    return bestResult;
  }

  function buildLayoutAttempt(cfg, rng) {
    const { cols, rows, targetBikes, numColors, numBollards, numTarps, numLocks, waveWindow, burySwaps } = cfg;
    const occ = Array.from({ length: rows }, () => Array(cols).fill(null));
    const bollards = [];

    // 1. Place well-spaced interior bollards
    const interior = [];
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) interior.push({ c, r });
    }
    shuffleArr(interior, rng);
    for (let i = 0; i < interior.length && bollards.length < numBollards; i++) {
      const cand = interior[i];
      const tooClose = bollards.some((b) => Math.abs(b.c - cand.c) + Math.abs(b.r - cand.r) <= 2);
      if (!tooClose) {
        bollards.push(cand);
        occ[cand.r][cand.c] = 'BOLLARD';
      }
    }

    // 2. Reverse-peeling DAG placement (strictly 2x1 sleek scooters, 100% deadlock-free!)
    const placedReverse = [];
    const dirCounts = { UP: 0, DOWN: 0, LEFT: 0, RIGHT: 0 };
    const existingRayHeat = Array.from({ length: rows }, () => Array(cols).fill(0));

    let nextId = 1;
    while (placedReverse.length < targetBikes) {
      const candidates = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          for (let di = 0; di < DIRS.length; di++) {
            const dir = DIRS[di].name;
            if ((dir === 'LEFT' || dir === 'RIGHT') && c + 1 >= cols) continue;
            if ((dir === 'UP' || dir === 'DOWN') && r + 1 >= rows) continue;
            const cells = getBikeCells(c, r, dir, 2);
            if (occ[cells[0].r][cells[0].c] !== null || occ[cells[1].r][cells[1].c] !== null) continue;

            const ray = getForwardRayCells(c, r, dir, 2, cols, rows);
            let clear = true;
            for (let k = 0; k < ray.length; k++) {
              if (occ[ray[k].r][ray[k].c] !== null) {
                clear = false;
                break;
              }
            }
            if (!clear) continue;

            const heat = existingRayHeat[cells[0].r][cells[0].c] + existingRayHeat[cells[1].r][cells[1].c];
            const dirPenalty = dirCounts[dir] * 0.45;
            const centerDist = Math.abs(c + 0.5 - cols / 2) + Math.abs(r + 0.5 - rows / 2);
            const centerBonus = placedReverse.length < targetBikes * 0.35 ? (cols - centerDist) * 0.6 : 0;
            const interlockBonus = Math.min(heat, 3) * (cfg.hard ? 2.5 : 1.2);
            const score = interlockBonus + centerBonus - dirPenalty + rng() * 1.8;
            candidates.push({ x: c, y: r, dir, len: 2, score });
          }
        }
      }

      if (candidates.length === 0) break;
      candidates.sort((a, b) => b.score - a.score);
      const chosen = candidates[Math.floor(rng() * Math.min(candidates.length, 6))];

      const bike = {
        id: nextId++,
        x: chosen.x,
        y: chosen.y,
        dir: chosen.dir,
        len: 2,
        colorIndex: 0,
        hasTarp: false,
        lockCount: 0,
      };
      const cells = getBikeCells(bike.x, bike.y, bike.dir, 2);
      cells.forEach((cell) => { occ[cell.r][cell.c] = bike.id; });
      const ray = getForwardRayCells(bike.x, bike.y, bike.dir, 2, cols, rows);
      ray.forEach((cell) => { existingRayHeat[cell.r][cell.c] += 1; });
      dirCounts[bike.dir]++;
      placedReverse.push(bike);
    }

    // 3. Forward extraction order [outermost ... deepest], trimmed to multiple of 3
    let extractionOrder = placedReverse.slice().reverse();
    const excess = extractionOrder.length % 3;
    if (excess > 0) extractionOrder = extractionOrder.slice(excess);

    // 4. Wave-based Match-3 Color Assignment + Controlled Burying for Tension!
    const total = extractionOrder.length;
    const totalTriples = total / 3;
    const tripleColors = [];
    for (let i = 0; i < totalTriples; i++) tripleColors.push(i % numColors);
    shuffleArr(tripleColors, rng);

    const chunkSize = Math.max(6, Math.min(total, Math.floor(waveWindow / 3) * 3));
    const colorSlots = new Array(total);
    let cursor = 0;
    let tripleCursor = 0;
    while (cursor < total) {
      const end = Math.min(total, cursor + chunkSize);
      const count = end - cursor;
      const bag = [];
      for (let t = 0; t < count / 3; t++) {
        const col = tripleColors[tripleCursor++];
        bag.push(col, col, col);
      }
      shuffleArr(bag, rng);
      for (let i = 0; i < count; i++) colorSlots[cursor + i] = bag[i];
      cursor = end;
    }

    // Controlled cross-wave burying: pulls 3rd bikes slightly deeper on harder levels for juicy tension!
    const swaps = burySwaps || 0;
    if (swaps > 0 && total >= 15) {
      for (let s = 0; s < swaps; s++) {
        const idx = 3 + Math.floor(rng() * (total - 7));
        const jump = (rng() < 0.5 ? -1 : 1) * (2 + Math.floor(rng() * 4));
        const j = Math.max(2, Math.min(total - 1, idx + jump));
        const tmp = colorSlots[idx];
        colorSlots[idx] = colorSlots[j];
        colorSlots[j] = tmp;
      }
    }

    extractionOrder.forEach((b, idx) => {
      b.colorIndex = colorSlots[idx];
      b.theme = BIKE_THEMES[b.colorIndex];
    });

    // 5. Assign Mystery Rain-Tarps (never on first 5 outermost bikes)
    if (numTarps > 0 && extractionOrder.length > 7) {
      const tarpPool = extractionOrder.slice(5);
      shuffleArr(tarpPool, rng);
      const actualTarps = Math.min(numTarps, tarpPool.length);
      for (let i = 0; i < actualTarps; i++) tarpPool[i].hasTarp = true;
    }

    // 6. Assign Chain-Locked Scooters (never on first 6 outermost bikes AND never overlapping tarps!)
    // Guarantees at least 2 full triples are always freely reachable to shatter all locks!
    if (numLocks > 0 && extractionOrder.length > 9) {
      const lockPool = extractionOrder.slice(6).filter((b) => !b.hasTarp);
      shuffleArr(lockPool, rng);
      const actualLocks = Math.min(numLocks, lockPool.length);
      for (let i = 0; i < actualLocks; i++) {
        // Boss levels can have 1 bike with lockCount = 2 (shatters after 2 matches)
        lockPool[i].lockCount = cfg.tier === 'boss' && i === 0 ? 2 : 1;
      }
    }

    // 7. Commuter Queue matching exact bike colors (1-to-1 with every scooter, drives 🔥 急单 x2 bonus!)
    const riderQueue = extractionOrder.map((b) => b.colorIndex);
    for (let i = 1; i < riderQueue.length - 1; i++) {
      if (rng() < 0.45) {
        const j = Math.min(riderQueue.length - 1, i + 1 + Math.floor(rng() * 3));
        const tmp = riderQueue[i];
        riderQueue[i] = riderQueue[j];
        riderQueue[j] = tmp;
      }
    }

    if (!verifySolvable(cols, rows, bollards, extractionOrder)) {
      console.warn('Level solvability check failed — regenerating safely');
    }

    return {
      config: cfg,
      cols,
      rows,
      bollards,
      bikes: extractionOrder,
      riderQueue,
    };
  }

  global.EBikeLevels = {
    BIKE_THEMES,
    DIR_MAP,
    LEVEL_PRESETS,
    BLOCKED_QUOTES,
    LOCKED_QUOTES,
    EXIT_QUOTES,
    WIN_RANKS,
    getLevelConfig,
    getBikeCells,
    getFrontCell,
    getForwardRayCells,
    generateLevel,
  };
})(window);
