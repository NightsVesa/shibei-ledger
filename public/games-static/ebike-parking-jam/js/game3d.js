/* =========================================================
   Three.js 52° Isometric 3D Diorama Game Engine
   Original E-Bike Charging Match-3 + Live Commuter Queue:
   - 5+1 Glowing 3D EV Charging Bays (smart color grouping)
   - Match 3 identical scooters -> full charge + 3 REAL standing
     commuters sprint out of the entrance queue, hop on & wheelie off!
   - Optional 🔥 急单 x2 Rush-Order Bonus on Front #1 Commuter!
   - 4 Boosters: Shuffle, Move-Out 3 (3D curbside bays), Undo, +1 VIP
   ========================================================= */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const Audio = global.EBikeAudio;
  const Levels = global.EBikeLevels;
  const M3D = global.EBikeModels3D;
  const Streets = global.EBikeStreets;

  const CELL = 1.48;
  const PLAZA_PAD = 0.48;
  const ROAD_W = 1.85;
  const MAX_BAYS = 6; // 5 base unlocked + 1 golden VIP 6th bay (tight strategic tension!)
  const BASE_BAYS = 5;
  const VISIBLE_QUEUE_MAX = 7;

  // 在预备工作之间交还主线程，让大厅处理点击和滚动。隐藏 iframe 的 RAF 可能被暂停。
  function yieldToHall() {
    return new Promise(resolve => setTimeout(resolve, 0));
  }

  // Materials belong to the current scene. The small texture palette is shared across levels.
  function disposeModel(root) {
    const resources = new Set();
    root.traverse((obj) => {
      if (obj.userData.sharedScooterPart || obj.userData.sharedResource) return;
      if (obj.isMesh && obj.geometry && !(obj.geometry.userData && obj.geometry.userData.shared)) {
        resources.add(obj.geometry);
      }
      if (obj.material) {
        for (const mat of [].concat(obj.material)) {
          if (mat && !(mat.userData && mat.userData.shared)) resources.add(mat);
        }
      }
    });
    resources.forEach((resource) => resource.dispose());
  }

  function mergeFlatQuads(quads) {
    const pos = [];
    const normals = [];
    const indices = [];
    let base = 0;
    for (let i = 0; i < quads.length; i++) {
      const q = quads[i];
      const hw = q.w * 0.5;
      const hd = q.d * 0.5;
      const y = q.y;
      pos.push(
        q.x - hw, y, q.z - hd,
        q.x + hw, y, q.z - hd,
        q.x + hw, y, q.z + hd,
        q.x - hw, y, q.z + hd
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      base += 4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    return geo;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  function dirToYaw(dir) {
    switch (dir) {
      case 'UP': return 0;
      case 'RIGHT': return -Math.PI / 2;
      case 'DOWN': return Math.PI;
      case 'LEFT': return Math.PI / 2;
      default: return 0;
    }
  }

  function computePathLength(pts) {
    let total = 0;
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      segs.push(d);
      total += d;
    }
    return { total: Math.max(0.01, total), segs };
  }

  function samplePathXZ(pts, segs, dist) {
    let acc = 0;
    for (let i = 0; i < segs.length; i++) {
      const len = segs[i];
      if (dist <= acc + len || i === segs.length - 1) {
        const t = len > 0.001 ? Math.max(0, Math.min(1, (dist - acc) / len)) : 1;
        const p0 = pts[i];
        const p1 = pts[i + 1];
        const vx = p1.x - p0.x;
        const vz = p1.z - p0.z;
        return {
          x: lerp(p0.x, p1.x, t),
          z: lerp(p0.z, p1.z, t),
          yaw: Math.atan2(-vx, -vz),
        };
      }
      acc += len;
    }
    const last = pts[pts.length - 1];
    return { x: last.x, z: last.z, yaw: 0 };
  }

  const Game3D = {
    canvas: null,
    fxLayer: null,
    renderer: null,
    scene: null,
    camera: null,
    worldGroup: null,
    raycaster: null,
    pointerNDC: null,

    rafId: null,
    lastTs: 0,
    nextShadowAt: 0,
    contextLost: false,
    active: false,
    destroyed: false,
    _onResize: null,
    _onVisibility: null,
    _onPageHide: null,
    _onContextLost: null,
    _onContextRestored: null,

    currentLevel: 1,
    highestUnlocked: 1,
    levelStars: {}, // { [levelNum]: 1..3 }
    replaySeedOffset: 0,

    state: {
      config: null,
      cols: 6,
      rows: 6,
      geom: null,
      bollards: [],
      bikes: [],
      dockList: [], // ordered array of bike IDs occupying charging bays 0..unlockedSlots-1
      dockBays: [], // 7 glowing 3D charging bays
      curbSlots: [], // 3 3D curbside temporary pull-out bays
      riderQueue: [], // full real queue of waiting commuters (1-to-1 with remaining scooters!)
      frontMarker: null, // glowing ring highlighting #1 Rush-Order commuter
      rushBadgeEl: null, // floating "🔥 急单 x2" projected pill over #1 commuter
      boardingRiders: [], // real commuters currently sprinting to matched 3 scooters
      particles3D: [],
      popups: [],
      unlockedSlots: BASE_BAYS,
      hoveredBikeId: null,
      tutorialBikeId: null,
      tutorialEl: null,
      screenShake: 0,
      time: 0,
      levelElapsed: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      comboTimer: 0,
      fever: { value: 0, active: false, timer: 0 },
      isDanger: false,
      phase: 'playing',
      powerups: { moveout: 2, undo: 2, shuffle: 2 },
      history: [],
      revivedOnce: false,
      camBasePos: null,
      camLookAt: null,
    },

    toastTimer: null,
    miniToastTimer: null,

    _postBridge(type, payload) {
      if (!window.frameElement) return;
      try {
        window.parent.postMessage({
          source: 'shibei-minigame',
          gameId: 'ebike-parking-jam',
          type,
          ...(payload ? { payload } : {}),
        }, window.location.origin);
      } catch (_) {}
    },

    _startLoop() {
      if (this.rafId !== null || this.destroyed || this.contextLost || !this.active) return;
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame((ts) => this.loop(ts));
    },

    _stopLoop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    },

    dispose() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.active = false;
      this._stopLoop();
      clearTimeout(this.toastTimer);
      clearTimeout(this.miniToastTimer);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._onVisibility) document.removeEventListener('visibilitychange', this._onVisibility);
      if (this._onPageHide) window.removeEventListener('pagehide', this._onPageHide);
      if (this.canvas && this._onContextLost) {
        this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
      }
      if (this.canvas && this._onContextRestored) {
        this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
      }
      if (Audio && typeof Audio.dispose === 'function') Audio.dispose();
      if (this.worldGroup) this._clearWorld();
      if (this.renderer) {
        this.renderer.dispose();
        this.renderer = null;
      }
    },

    async init() {
      this.canvas = document.getElementById('game-canvas');
      this.fxLayer = document.getElementById('fx-layer');
      const frame = window.frameElement;
      const preparing = () => frame?.hasAttribute('data-preparing');
      const startedInHall = preparing();
      let progressChanged = false;
      const onStorage = (event) => {
        if (!event.key || event.key.startsWith('ebike_')) progressChanged = true;
      };
      if (startedInHall) window.addEventListener('storage', onStorage);

      try {
        try {
          const savedLvl = parseInt(localStorage.getItem('ebike_highest_lvl') || '1', 10);
          if (!isNaN(savedLvl) && savedLvl >= 1) this.highestUnlocked = savedLvl;
          const savedStars = JSON.parse(localStorage.getItem('ebike_level_stars') || '{}');
          if (savedStars && typeof savedStars === 'object') this.levelStars = savedStars;
        } catch (_) {}

        // 按已通关星级校准最高解锁关（清理旧版无锁时误点高关留下的虚假进度，同时 100% 保留真实通关存档）。
        const maxCleared = Object.keys(this.levelStars).reduce((max, k) => {
          const n = parseInt(k, 10);
          return !isNaN(n) && Number(this.levelStars[k]) > 0 ? Math.max(max, n) : max;
        }, 0);
        this.highestUnlocked = Math.max(1, maxCleared + 1);

        let resumeLevel = this.highestUnlocked;
        try {
          const savedCur = parseInt(localStorage.getItem('ebike_current_lvl') || '', 10);
          if (!isNaN(savedCur) && savedCur >= 1 && savedCur <= this.highestUnlocked) {
            resumeLevel = savedCur;
          }
        } catch (_) {}

        this._initThree();
        if (preparing()) await yieldToHall();
        if (this.destroyed) return;
        this._updateAudioButtons();
        this.startLevel(resumeLevel, false, false);

        this._onResize = () => this.handleResize();
        this._onVisibility = () => {
          if (document.hidden) {
            this._stopLoop();
            if (Audio && typeof Audio.pauseForBackground === 'function') Audio.pauseForBackground();
          } else if (this.active && !this.contextLost) {
            if (Audio && typeof Audio.resumeFromBackground === 'function') Audio.resumeFromBackground();
            this._startLoop();
          }
        };
        this._onPageHide = () => this.dispose();
        this._onContextLost = (event) => {
          event.preventDefault();
          this.contextLost = true;
          this._stopLoop();
        };
        this._onContextRestored = () => {
          this.contextLost = false;
          if (!this.renderer || this.destroyed) return;
          this.renderer.shadowMap.needsUpdate = true;
          this.handleResize();
          if (this.active && !document.hidden) {
            this.update(0);
            this.renderer.render(this.scene, this.camera);
            this._startLoop();
          }
        };
        window.addEventListener('resize', this._onResize);
        document.addEventListener('visibilitychange', this._onVisibility);
        window.addEventListener('pagehide', this._onPageHide);
        this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
        this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);

        if (preparing()) await this._prepareMaterials(preparing);
        if (this.destroyed) return;
        if (preparing()) {
          // 只绘制一次完整场景。大厅不运行游戏循环、不写存档。
          this.update(0);
          this.renderer.render(this.scene, this.camera);
          await new Promise(resolve => {
            const observer = new MutationObserver(() => {
              if (preparing()) return;
              observer.disconnect();
              resolve();
            });
            observer.observe(frame, { attributes: true, attributeFilter: ['data-preparing'] });
          });
        }
        window.removeEventListener('storage', onStorage);
        if (this.destroyed) return;
        if (startedInHall && (progressChanged || this.contextLost || this.renderer.getContext().isContextLost())) {
          window.location.reload();
          return;
        }

        try {
          localStorage.setItem('ebike_highest_lvl', String(this.highestUnlocked));
          localStorage.setItem('ebike_current_lvl', String(this.currentLevel));
        } catch (_) {}
        this._bindUI();
        this._bindInput();
        this.active = true;
        // 切可见后先同步提交一帧真实画面再发出 ready，避免 preserveDrawingBuffer=false 下揭开遮罩闪白。
        if (startedInHall) this.handleResize();
        this.update(0);
        this.renderer.shadowMap.needsUpdate = true;
        this.renderer.render(this.scene, this.camera);
        if (!document.hidden && !this.contextLost) {
          this._startLoop();
        }
        this._postBridge('ready');
      } catch (err) {
        window.removeEventListener('storage', onStorage);
        this._postBridge('error', { message: String((err && err.message) || err) });
        throw err;
      }
    },

    async _prepareMaterials(preparing) {
      // r147 同步编译，按可见材质分批。克隆节点复用原材质，保持场景树和灯光不变。
      const batch = new THREE.Scene();
      for (const light of Object.values(this.streetLights)) batch.add(light.clone());
      const meshes = new Map();
      this.worldGroup.traverseVisible(obj => {
        if (obj.isMesh && obj.material.visible) meshes.set(obj.material, obj);
      });
      let deadline = 0;
      for (const mesh of meshes.values()) {
        if (performance.now() >= deadline) {
          await yieldToHall();
          if (!preparing()) return;
          deadline = performance.now() + 6;
        }
        const sample = mesh.clone(false);
        batch.add(sample);
        this.renderer.compile(batch, this.camera);
        batch.remove(sample);
      }
      await yieldToHall();
    },

    _initThree() {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.87;

      this.scene = new THREE.Scene();
      this.scene.background = M3D.srgbColor(0x5eb846);

      this.camera = new THREE.PerspectiveCamera(32, 0.52, 0.5, 180);
      this.raycaster = new THREE.Raycaster();
      this.pointerNDC = new THREE.Vector2();

      const hemi = new THREE.HemisphereLight(0xf0f9ff, 0xb1bbcb, 0.58);
      hemi.position.set(0, 30, 0);
      this.scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xfff4dc, 1.15);
      sun.position.set(-14, 34, 10);
      sun.castShadow = true;
      const shadowSize = Math.min(window.innerWidth, window.innerHeight) <= 500 ? 1024 : 2048;
      sun.shadow.mapSize.set(shadowSize, shadowSize);
      sun.shadow.camera.near = 6;
      sun.shadow.camera.far = 75;
      const d = 18;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      sun.shadow.bias = -0.0005;
      this.scene.add(sun);

      const fill = new THREE.DirectionalLight(0xbae6fd, 0.25);
      fill.position.set(-18, 14, -12);
      this.scene.add(fill);
      this.streetLights = { hemi, sun, fill };

      this.worldGroup = new THREE.Group();
      this.scene.add(this.worldGroup);
    },

    _bindUI() {
      const bindClick = (id, fn) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('pointerdown', (e) => e.stopPropagation());
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
      };

      bindClick('btn-sfx', () => {
        Audio.toggleSfx();
        this._updateAudioButtons();
      });
      bindClick('btn-bgm', () => {
        Audio.toggleBgm();
        this._updateAudioButtons();
      });
      bindClick('btn-restart', () => {
        Audio.playTap();
        this.replaySeedOffset++;
        this.startLevel(this.currentLevel, true);
      });
      bindClick('btn-level-select', () => {
        Audio.playTap();
        this._openLevelModal();
      });
      bindClick('btn-menu', () => {
        Audio.playTap();
        this._openLevelModal();
      });
      bindClick('btn-close-levels', () => {
        Audio.playTap();
        document.getElementById('modal-levels').classList.add('hidden');
      });

      bindClick('btn-moveout', () => this.usePowerMoveOut());
      bindClick('btn-undo', () => this.usePowerUndo());
      bindClick('btn-shuffle', () => this.usePowerShuffle());
      bindClick('btn-vipslot', () => this.unlockVipSlot());

      bindClick('btn-next-level', () => {
        Audio.playTap();
        document.getElementById('modal-win').classList.add('hidden');
        this.replaySeedOffset = 0;
        this.startLevel(this.currentLevel + 1, true);
      });
      bindClick('btn-replay-win', () => {
        Audio.playTap();
        document.getElementById('modal-win').classList.add('hidden');
        this.replaySeedOffset++;
        this.startLevel(this.currentLevel, true);
      });
      bindClick('btn-revive', () => {
        this._runFakeAd('正在腾出充电位…', () => {
          document.getElementById('modal-lose').classList.add('hidden');
          this._reviveFromLose();
        });
      });
      bindClick('btn-retry', () => {
        Audio.playTap();
        document.getElementById('modal-lose').classList.add('hidden');
        this.replaySeedOffset++;
        this.startLevel(this.currentLevel, true);
      });
    },

    _updateAudioButtons() {
      document.getElementById('btn-sfx').classList.toggle('muted', !Audio.sfxEnabled);
      document.getElementById('btn-bgm').classList.toggle('muted', !Audio.bgmEnabled);
    },

    _bindInput() {
      const updateNDC = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const cx = e.touches ? e.touches[0].clientX : e.clientX;
        const cy = e.touches ? e.touches[0].clientY : e.clientY;
        this.pointerNDC.x = ((cx - rect.left) / rect.width) * 2 - 1;
        this.pointerNDC.y = -((cy - rect.top) / rect.height) * 2 + 1;
      };

      this.canvas.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        Audio.unlock();
        updateNDC(e);
        this.handleTap3D();
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        updateNDC(e);
        const hit = this._raycastInteractable();
        this.state.hoveredBikeId = hit && hit.type === 'bike' ? hit.bike.id : null;
        this.canvas.style.cursor = hit ? 'pointer' : 'default';
      });
    },

    _clearWorld() {
      disposeModel(this.worldGroup);
      this.worldGroup.clear();
      clearTimeout(this.miniToastTimer);
      clearTimeout(this.toastTimer);
      document.getElementById('level-toast').classList.add('hidden');
      document.getElementById('mini-toast').classList.add('hidden');
      this.fxLayer.innerHTML = '';
      this.state.popups = [];
      this.state.tutorialEl = null;
      this.state.rushBadgeEl = null;
      this.state.particles3D = [];
      this.state.riderQueue = [];
      this.state.boardingRiders = [];
      this.state.frontMarker = null;
    },

    startLevel(levelNum, showBanner, saveProgress = true) {
      const targetLevel = Math.max(1, Math.min(levelNum, this.highestUnlocked));
      this.currentLevel = targetLevel;
      if (saveProgress) {
        try {
          localStorage.setItem('ebike_current_lvl', String(this.currentLevel));
        } catch (_) {}
      }

      this._clearWorld();

      const data = Levels.generateLevel(targetLevel, this.replaySeedOffset);
      const st = this.state;
      st.config = data.config;
      st.cols = data.cols;
      st.rows = data.rows;
      st.bollards = data.bollards;
      st.dockList = [];
      st.unlockedSlots = BASE_BAYS;
      st.hoveredBikeId = null;
      st.tutorialBikeId = null;
      st.screenShake = 0;
      st.levelElapsed = 0;
      st.score = 0;
      st.combo = 0;
      st.maxCombo = 0;
      st.comboTimer = 0;
      st.fever = { value: 0, active: false, timer: 0 };
      st.isDanger = false;
      st.phase = 'playing';
      st.powerups = { moveout: 2, undo: 2, shuffle: 2 };
      st.history = [];
      st.revivedOnce = false;

      document.getElementById('modal-win').classList.add('hidden');
      document.getElementById('modal-lose').classList.add('hidden');
      document.getElementById('modal-levels').classList.add('hidden');
      document.getElementById('danger-vignette').classList.remove('active');

      // Build the street and charging bays.
      this._buildDioramaScene(st.cols, st.rows);

      // Spawn 3D Road Bollards
      st.bollards.forEach((b) => {
        const mesh = M3D.createBollard();
        const p = this._gridCellToXZ(b.c, b.r);
        mesh.position.set(p.x, 0.16, p.z);
        this.worldGroup.add(mesh);
      });

      // Spawn 3D Chubby Q-Chibi Scooters
      st.bikes = data.bikes.map((b) => {
        const model = M3D.createScooter(b.theme, b.hasTarp, b.lockCount || 0);
        const p = this._bikeGridToXZ(b);
        const yaw = dirToYaw(b.dir);
        model.root.position.set(p.x, 0.16, p.z);
        model.root.rotation.y = yaw;
        model.hitbox.userData = { interactType: 'bike', bikeId: b.id };
        this.worldGroup.add(model.root);

        return {
          ...b,
          model,
          status: 'parked',
          wx: p.x,
          wy: 0.16,
          wz: p.z,
          yaw,
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
          bonkTimer: 0,
          bonkDx: 0,
          bonkDz: 0,
          jiggleTimer: 0,
          dockSlotIndex: -1,
          curbSlotIndex: -1,
          path: null,
          pathSegs: null,
          pathTotal: 0,
          pathDist: 0,
          driveSpeed: 18,
          clearTimer: 0,
          clearStage: 0,
          mountedRider: null,
        };
      });

      // Build REAL Commuter Queue outside entrance (exact 1-to-1 with every scooter on the board!)
      this._initRiderQueue(data.riderQueue);

      const rushEl = document.createElement('div');
      rushEl.className = 'rush-badge';
      rushEl.setAttribute('role', 'status');
      this.fxLayer.appendChild(rushEl);
      st.rushBadgeEl = rushEl;
      if (levelNum === 1) {
        st.tutorialEl = document.createElement('div');
        st.tutorialEl.className = 'tut-callout';
        this.fxLayer.appendChild(st.tutorialEl);
      }

      this.handleResize();
      this._syncHud();
      this._syncPowerupUI();

      if (showBanner && levelNum > 1) this._showLevelToast(data.config);
    },

    _buildDioramaScene(cols, rows) {
      const st = this.state;
      const gridW = cols * CELL;
      const gridD = rows * CELL;
      const lotCenterZ = 2.05;
      const minX = -gridW / 2;
      const maxX = gridW / 2;
      const minZ = lotCenterZ - gridD / 2;
      const maxZ = lotCenterZ + gridD / 2;

      const plazaW = gridW + PLAZA_PAD * 2;
      const plazaD = gridD + PLAZA_PAD * 2;
      const outerW = plazaW + ROAD_W * 2;
      const outerD = plazaD + ROAD_W * 2;

      const roadMidTop = minZ - PLAZA_PAD - ROAD_W * 0.5;
      const roadMidBot = maxZ + PLAZA_PAD + ROAD_W * 0.5;
      const roadMidLeft = minX - PLAZA_PAD - ROAD_W * 0.5;
      const roadMidRight = maxX + PLAZA_PAD + ROAD_W * 0.5;

      // Five open bays and one optional sixth bay.
      const baySpacing = Math.min(1.70, Math.max(1.54, (outerW - 0.8) / MAX_BAYS));
      const dockZ = roadMidTop - 2.35;
      const baysTotalW = (MAX_BAYS - 1) * baySpacing;
      const dockStartX = -baysTotalW / 2;

      const dockSlots = [];
      st.dockBays = [];
      for (let i = 0; i < MAX_BAYS; i++) {
        const bx = dockStartX + i * baySpacing;
        const locked = i >= st.unlockedSlots;
        const bay = M3D.createBoardingBay(locked);
        bay.group.position.set(bx, 0.02, dockZ);
        bay.hitbox.userData = { interactType: 'vipBay', slotIndex: i };
        this.worldGroup.add(bay.group);
        st.dockBays.push(bay);
        dockSlots.push({ index: i, x: bx, z: dockZ });
      }

      // 3 Curbside temporary pull-out pads neatly on the upper-right curb (for "挪出3辆" booster)
      const curbSlots = [];
      const curbZ = dockZ - 2.87;
      const curbPadGeo = new THREE.PlaneGeometry(1.28, 2.05);
      for (let i = 0; i < 3; i++) {
        const cx = 2.52 + i * 1.48;
        const pad = new THREE.Mesh(
          curbPadGeo,
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14 })
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(cx, 0.17, curbZ);
        this.worldGroup.add(pad);
        curbSlots.push({ index: i, x: cx, z: curbZ, pad });
      }
      st.curbSlots = curbSlots;

      const entrance = { x: -Math.max(4.1, gridW * 0.39), z: dockZ - 3.85 };

      // Leave room for the three reserve bays beside the queue.
      // Pos #0 (Front Rush-Order #1!) stands prominently near center-left above bays 3-4,
      // trailing back to the entrance.
      const queuePositions = [];
      const frontQ_x = dockSlots[3].x;
      const queueZ = dockZ - 2.52;
      const stepX = (frontQ_x - (entrance.x + 0.85)) / (VISIBLE_QUEUE_MAX - 1);
      for (let i = 0; i < VISIBLE_QUEUE_MAX; i++) {
        queuePositions.push({
          x: frontQ_x - i * stepX,
          z: queueZ,
        });
      }

      // Glowing color-matched ring highlighting Front #1 Rush-Order commuter!
      const frontMarker = M3D.createFrontRiderMarker();
      frontMarker.group.position.set(queuePositions[0].x, 0.15, queuePositions[0].z);
      frontMarker.arrow.visible = false; // We show crisp "🔥 急单 x2" badge right above their helmet instead!
      this.worldGroup.add(frontMarker.group);
      st.frontMarker = frontMarker;

      st.geom = {
        gridW,
        gridD,
        lotCenterZ,
        minX,
        maxX,
        minZ,
        maxZ,
        outerW,
        outerD,
        roadMidTop,
        roadMidBot,
        roadMidLeft,
        roadMidRight,
        dockZ,
        dockSlots,
        curbSlots,
        entrance,
        queuePositions,
      };

      const street = Streets.create(st.config, st.geom, this.streetLights);
      const { palette } = street;
      this.worldGroup.add(street.group);

      // The surfaces share the same geometry as the playable grid and drive paths.
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(90, 90),
        new THREE.MeshStandardMaterial({
          color: M3D.srgbColor(palette.ground),
          map: palette.grass ? M3D.createGrassTexture() : null,
          roughness: 0.88,
        })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.04;
      ground.receiveShadow = true;
      this.worldGroup.add(ground);

      // Perimeter road and upper avenue
      const asphaltMat = M3D.toyMat(palette.road, 0.86, 0.04);
      const roadSlab = new THREE.Mesh(new THREE.BoxGeometry(outerW, 0.06, outerD), asphaltMat);
      roadSlab.position.set(0, -0.01, lotCenterZ);
      roadSlab.receiveShadow = true;
      this.worldGroup.add(roadSlab);

      const ave = new THREE.Mesh(new THREE.BoxGeometry(46, 0.06, 5.6), asphaltMat);
      ave.position.set(0, -0.01, dockZ + 0.10);
      ave.receiveShadow = true;
      this.worldGroup.add(ave);

      // Crisp Zebra Crosswalks (merged into 1 draw call)
      const zebraQuads = [];
      [-outerW * 0.45, outerW * 0.46].forEach((zx) => {
        for (let k = -2; k <= 2; k++) {
          zebraQuads.push({ x: zx, y: 0.03, z: dockZ + 0.15 + k * 0.65, w: 0.95, d: 0.32 });
        }
      });
      this.worldGroup.add(new THREE.Mesh(mergeFlatQuads(zebraQuads), new THREE.MeshBasicMaterial({ color: 0xf8fafc })));

      // Dashed white lane line (merged into 1 draw call + 1 material)
      const dashQuads = [];
      for (let x = -18; x <= 18; x += 2.0) {
        dashQuads.push({ x, y: 0.03, z: roadMidTop, w: 0.95, d: 0.12 });
      }
      this.worldGroup.add(new THREE.Mesh(
        mergeFlatQuads(dashQuads),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })
      ));

      // Carry the road markings around the perimeter, leaving the playable tiles clear.
      const lanes = new THREE.Group();
      const paint = M3D.toyMat(0xbdcbd4, 0.9);
      for (let z = minZ + 0.4; z < maxZ; z += 1.95) {
        for (const x of [roadMidLeft, roadMidRight]) {
          const dash = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.01, 0.81), paint);
          dash.position.set(x, 0.029, z);
          lanes.add(dash);
        }
      }
      for (let x = minX; x <= maxX; x += 1.95) {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.81, 0.01, 0.09), paint);
        dash.position.set(x, 0.029, roadMidBot);
        lanes.add(dash);
      }
      M3D.batchPaint(lanes);
      this.worldGroup.add(lanes);

      // Sidewalk and tactile paving
      const sidewalkMat = M3D.toyMat(palette.walk, 0.78);
      const topWalk = new THREE.Mesh(new THREE.BoxGeometry(48, 0.18, 6.2), sidewalkMat);
      topWalk.position.set(0, 0.06, dockZ - 5.35);
      topWalk.receiveShadow = true;
      this.worldGroup.add(topWalk);

      const paving = new THREE.Mesh(
        new THREE.PlaneGeometry(48, 6.2),
        new THREE.MeshStandardMaterial({ color: M3D.srgbColor(palette.walk), map: M3D.createPlazaTileTexture(24, 3), roughness: 0.96 })
      );
      paving.rotation.x = -Math.PI / 2;
      paving.position.set(0, 0.153, dockZ - 5.35);
      paving.receiveShadow = true;
      this.worldGroup.add(paving);

      const tactile = new THREE.Mesh(new THREE.BoxGeometry(48, 0.03, 0.32), M3D.toyMat(palette.curb, 0.55));
      tactile.position.set(0, 0.16, dockZ - 2.48);
      this.worldGroup.add(tactile);

      // Raised parking plaza
      const curbMat = M3D.toyMat(palette.base, 0.75);
      const plazaBase = new THREE.Mesh(new THREE.BoxGeometry(plazaW, 0.16, plazaD), curbMat);
      plazaBase.position.set(0, 0.08, lotCenterZ);
      plazaBase.receiveShadow = true;
      plazaBase.castShadow = true;
      this.worldGroup.add(plazaBase);

      const plazaTop = new THREE.Mesh(
        new THREE.PlaneGeometry(gridW, gridD),
        new THREE.MeshStandardMaterial({ color: M3D.srgbColor(palette.tile), map: M3D.createPlazaTileTexture(cols, rows), roughness: 0.78 })
      );
      plazaTop.rotation.x = -Math.PI / 2;
      plazaTop.position.set(0, 0.165, lotCenterZ);
      plazaTop.receiveShadow = true;
      this.worldGroup.add(plazaTop);

      // Sunny yellow boundary line around parking grid (merged into 1 draw call)
      const borderMat = new THREE.MeshBasicMaterial({ color: M3D.srgbColor(palette.line), toneMapped: false });
      const bThick = 0.09;
      const borderMesh = new THREE.Mesh(mergeFlatQuads([
        { x: 0, y: 0.172, z: minZ - bThick / 2, w: gridW + bThick * 2, d: bThick },
        { x: 0, y: 0.172, z: maxZ + bThick / 2, w: gridW + bThick * 2, d: bThick },
        { x: minX - bThick / 2, y: 0.172, z: lotCenterZ, w: bThick, d: gridD + bThick * 2 },
        { x: maxX + bThick / 2, y: 0.172, z: lotCenterZ, w: bThick, d: gridD + bThick * 2 },
      ]), borderMat);
      this.worldGroup.add(borderMesh);
    },

    _initRiderQueue(colorIndices) {
      const st = this.state;
      st.riderQueue = colorIndices.map((cIdx, i) => ({
        id: i + 1,
        colorIndex: cIdx,
        theme: Levels.BIKE_THEMES[cIdx],
        visual: null,
        wx: st.geom.entrance.x,
        wz: st.geom.entrance.z + 1.2,
        targetX: 0,
        targetZ: 0,
        phase: i * 0.65,
      }));
      this._syncVisibleQueueVisuals(true);
    },

    _syncVisibleQueueVisuals(snapImmediately) {
      const st = this.state;
      const { queuePositions, entrance } = st.geom;
      const count = Math.min(VISIBLE_QUEUE_MAX, st.riderQueue.length);

      for (let i = 0; i < count; i++) {
        const entry = st.riderQueue[i];
        const pos = queuePositions[i];
        entry.targetX = pos.x;
        entry.targetZ = pos.z;

        if (!entry.visual) {
          const r = M3D.createRider(entry.theme);
          entry.visual = r;
          if (snapImmediately) {
            entry.wx = pos.x;
            entry.wz = pos.z;
          } else {
            // Join the line from the entrance.
            entry.wx = entrance.x + 0.5;
            entry.wz = pos.z - 0.5;
          }
          r.group.position.set(entry.wx, 0.15, entry.wz);
          r.group.rotation.y = Math.PI;
          this.worldGroup.add(r.group);
        }
      }

      if (st.frontMarker) {
        st.frontMarker.group.visible = st.riderQueue.length > 0;
        if (st.riderQueue.length > 0) {
          const col = M3D.srgbColor(st.riderQueue[0].theme.body);
          st.frontMarker.ring.material.color.copy(col);
        }
      }
    },

    _gridCellToXZ(c, r) {
      const { minX, minZ } = this.state.geom;
      return {
        x: minX + (c + 0.5) * CELL,
        z: minZ + (r + 0.5) * CELL,
      };
    },

    _bikeGridToXZ(bike) {
      const { minX, minZ } = this.state.geom;
      if (bike.len === 1) {
        return { x: minX + (bike.x + 0.5) * CELL, z: minZ + (bike.y + 0.5) * CELL };
      }
      if (bike.dir === 'LEFT' || bike.dir === 'RIGHT') {
        return { x: minX + (bike.x + 1.0) * CELL, z: minZ + (bike.y + 0.5) * CELL };
      }
      return { x: minX + (bike.x + 0.5) * CELL, z: minZ + (bike.y + 1.0) * CELL };
    },

    handleResize() {
      const wrap = this.canvas.parentElement;
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      const W = Math.max(280, Math.floor(rect.width));
      const H = Math.max(360, Math.floor(rect.height));

      this.renderer.setSize(W, H, false);
      this.camera.aspect = W / H;
      this.camera.updateProjectionMatrix();

      this._fitCamera(W, H);
      this.state.projectionDirty = true;
      this.renderer.shadowMap.needsUpdate = true;
    },

    _fitCamera(W, H) {
      const st = this.state;
      const { maxX, maxZ, dockZ, lotCenterZ, dockSlots } = st.geom;
      const stage = this.canvas.getBoundingClientRect();
      st.stageRect = stage;
      const top = document.querySelector('.floating-hud-top').getBoundingClientRect().bottom - stage.top + 39;
      const bottom = document.querySelector('.floating-powerups').getBoundingClientRect().top - stage.top - 44;
      const camera = this.camera;
      camera.clearViewOffset();
      const lookAt = new THREE.Vector3(0, 0.3, lotCenterZ - 2.4);
      const dir = new THREE.Vector3(0.025, 0.88, 0.48).normalize();
      const corners = [];
      // Fit the near corners, tall rear boxes, the queue and the outermost reserve bay.
      for (const side of [-1, 1]) {
        const edge = side * (maxX + PLAZA_PAD);
        for (const z of [maxZ + PLAZA_PAD, st.geom.minZ]) {
          for (const y of [0, 1.9]) corners.push(new THREE.Vector3(edge, y, z));
        }
        const bayEdge = side * (dockSlots[MAX_BAYS - 1].x + 0.85);
        corners.push(new THREE.Vector3(bayEdge, 2, dockZ - 3.8));
      }
      corners.push(new THREE.Vector3(st.curbSlots[2].x + 0.72, 1.8, dockZ - 3));
      let near = 10, far = 120;
      let offsetY = 0;
      const projected = new THREE.Vector3();
      for (let i = 0; i < 14; i++) {
        const distance = (near + far) / 2;
        camera.position.copy(lookAt).addScaledVector(dir, distance);
        camera.lookAt(lookAt);
        camera.updateMatrixWorld();
        let halfWidth = 0, low = Infinity, high = -Infinity;
        for (const p of corners) {
          projected.copy(p).project(camera);
          halfWidth = Math.max(halfWidth, Math.abs(projected.x));
          low = Math.min(low, projected.y);
          high = Math.max(high, projected.y);
        }
        if (halfWidth > 0.955 || (high - low) * H / 2 > bottom - top) {
          near = distance;
        } else {
          far = distance;
          offsetY = (H - top - bottom) / 2 - (high + low) * H / 4;
        }
      }
      st.camLookAt = lookAt;
      st.camBasePos = lookAt.clone().addScaledVector(dir, far);
      camera.position.copy(st.camBasePos);
      camera.lookAt(lookAt);
      camera.setViewOffset(W, H, 0, offsetY, W, H);
      camera.updateMatrixWorld();
    },

    _raycastInteractable() {
      const st = this.state;
      if (st.phase !== 'playing') return null;
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);

      const targets = [];
      st.bikes.forEach((b) => {
        if (b.status === 'parked' || b.status === 'curb') targets.push(b.model.hitbox);
      });
      if (st.unlockedSlots < MAX_BAYS && st.dockBays[MAX_BAYS - 1]) {
        targets.push(st.dockBays[MAX_BAYS - 1].hitbox);
      }

      const hits = this.raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const ud = hits[0].object.userData;
        if (ud.interactType === 'vipBay') return { type: 'vipBay' };
        const bike = this._getBikeById(ud.bikeId);
        if (bike) return { type: 'bike', bike };
      }

      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.25);
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(groundPlane, pt) && st.geom) {
        const { minX, minZ } = st.geom;
        const c = Math.floor((pt.x - minX) / CELL);
        const r = Math.floor((pt.z - minZ) / CELL);
        for (let i = 0; i < st.bikes.length; i++) {
          const b = st.bikes[i];
          if (b.status !== 'parked') continue;
          const cells = Levels.getBikeCells(b.x, b.y, b.dir, b.len);
          for (let k = 0; k < cells.length; k++) {
            if (cells[k].c === c && cells[k].r === r) return { type: 'bike', bike: b };
          }
        }
      }
      return null;
    },

    handleTap3D() {
      const st = this.state;
      if (st.phase !== 'playing') return;

      document.getElementById('level-toast').classList.add('hidden');

      const hit = this._raycastInteractable();
      if (!hit) return;

      if (hit.type === 'vipBay') {
        this.unlockVipSlot();
        return;
      }

      const bike = hit.bike;

      // Tap a curbside waiting scooter -> zoom back into Charging Dock!
      if (bike.status === 'curb') {
        if (st.dockList.length >= st.unlockedSlots) {
          Audio.playBlocked();
          this._showMiniToast('充电车位已满！先凑齐三消或用道具~');
          return;
        }
        Audio.playDriveOut();
        const prevCurb = bike.curbSlotIndex;
        bike.curbSlotIndex = -1;
        st.history.push({ bikeId: bike.id, from: 'curb', curbSlotIndex: prevCurb });
        this._sendBikeToDock(bike, true);
        return;
      }

      if (bike.status !== 'parked') return;

      if (st.dockList.length >= st.unlockedSlots) {
        Audio.playBlocked();
        st.screenShake = 0.7;
        this._showMiniToast('充电车位已满！');
        return;
      }

      // Check if scooter is iron-chain locked!
      if (bike.lockCount > 0) {
        Audio.playBlocked();
        bike.jiggleTimer = 0.28;
        bike.scaleY = 1.15;
        st.screenShake = 0.35;
        this._spawnParticles3D(bike.wx, 1.5, bike.wz, 0xfef08a, 5, false);
        const lq = Levels.LOCKED_QUOTES[Math.floor(Math.random() * Levels.LOCKED_QUOTES.length)];
        this._spawnPopup3D(bike.wx, 2.2, bike.wz, lq, true);
        return;
      }

      const check = this._checkPathClear(bike);
      if (!check.clear) {
        this._triggerBonk(bike, check);
        return;
      }

      if (bike.hasTarp) this._revealTarp(bike);

      Audio.playDriveOut();
      st.history.push({ bikeId: bike.id, from: 'parked', curbSlotIndex: -1 });
      bike.scaleX = 1.18;
      bike.scaleY = 0.84;
      bike.scaleZ = 1.15;

      if (this.currentLevel > 1 && Math.random() < 0.12) {
        const q = Levels.EXIT_QUOTES[Math.floor(Math.random() * Levels.EXIT_QUOTES.length)];
        this._spawnPopup3D(bike.wx, 1.9, bike.wz, q, true);
      }

      this._spawnParticles3D(bike.wx, 0.5, bike.wz, 0xf1f5f9, 8, false);
      this._sendBikeToDock(bike, false);
      this._revealAdjacentTarps(bike);
    },

    _checkPathClear(bike) {
      const st = this.state;
      const occ = new Map();
      st.bollards.forEach((o) => occ.set(`${o.c},${o.r}`, { type: 'bollard', obj: o }));
      st.bikes.forEach((other) => {
        if (other.id === bike.id || other.status !== 'parked') return;
        Levels.getBikeCells(other.x, other.y, other.dir, other.len).forEach((cell) => {
          occ.set(`${cell.c},${cell.r}`, { type: 'bike', obj: other });
        });
      });

      const ray = Levels.getForwardRayCells(bike.x, bike.y, bike.dir, bike.len, st.cols, st.rows);
      for (let i = 0; i < ray.length; i++) {
        const hit = occ.get(`${ray[i].c},${ray[i].r}`);
        if (hit) return { clear: false, blocker: hit, distCells: i };
      }
      return { clear: true, blocker: null, distCells: ray.length };
    },

    _triggerBonk(bike, check) {
      const st = this.state;
      Audio.playBlocked();
      const d = Levels.DIR_MAP[bike.dir];
      const nudge = Math.min(CELL * 0.45, CELL * (0.28 + check.distCells * 0.22));
      bike.bonkTimer = 0.28;
      bike.bonkDx = d.dx * nudge;
      bike.bonkDz = d.dy * nudge;
      bike.scaleX = 1.22;
      bike.scaleY = 0.82;
      bike.scaleZ = 0.85;
      st.screenShake = 0.55;

      if (check.blocker && check.blocker.type === 'bike') {
        const other = check.blocker.obj;
        other.jiggleTimer = 0.26;
        other.scaleY = 1.18;
      }

      this._spawnParticles3D(bike.wx + d.dx * 0.9, 0.85, bike.wz + d.dy * 0.9, 0xf87171, 7, false);
      const quote = Levels.BLOCKED_QUOTES[Math.floor(Math.random() * Levels.BLOCKED_QUOTES.length)];
      this._spawnPopup3D(bike.wx, 2.0, bike.wz, quote, true);
    },

    _revealAdjacentTarps(movedBike) {
      const st = this.state;
      const movedCells = Levels.getBikeCells(movedBike.x, movedBike.y, movedBike.dir, movedBike.len);

      st.bikes.forEach((other) => {
        if (!other.hasTarp || other.status !== 'parked' || other.id === movedBike.id) return;
        const otherCells = Levels.getBikeCells(other.x, other.y, other.dir, other.len);
        let adjacent = false;
        for (let i = 0; i < movedCells.length && !adjacent; i++) {
          for (let j = 0; j < otherCells.length; j++) {
            if (
              Math.abs(movedCells[i].c - otherCells[j].c) <= 1 &&
              Math.abs(movedCells[i].r - otherCells[j].r) <= 1
            ) {
              adjacent = true;
              break;
            }
          }
        }
        if (adjacent) this._revealTarp(other);
      });

      // The departing bike has already left the occupancy grid.
      for (const other of st.bikes) {
        if (other.hasTarp && other.status === 'parked' && this._checkPathClear(other).clear) {
          this._revealTarp(other);
        }
      }
    },

    _revealTarp(bike) {
      if (!bike.hasTarp) return;
      bike.hasTarp = false;
      bike.model.tarpGroup.visible = false;
      bike.model.revealVisual();
      bike.jiggleTimer = 0.25;
      bike.scaleY = 1.28;
      Audio.playReveal();
      this._spawnParticles3D(bike.wx, 1.1, bike.wz, 0xe2e8f0, 10, true);
      this._spawnParticles3D(bike.wx, 1.1, bike.wz, new THREE.Color(bike.theme.body).getHex(), 8, true);

    },

    _buildExitPath3D(bike, targetSlot) {
      const { roadMidTop, roadMidBot, roadMidLeft, roadMidRight } = this.state.geom;
      const pts = [{ x: bike.wx, z: bike.wz }];

      if (bike.dir === 'UP') {
        pts.push({ x: bike.wx, z: roadMidTop });
      } else if (bike.dir === 'DOWN') {
        pts.push({ x: bike.wx, z: roadMidBot });
        const sideX = bike.wx < 0 ? roadMidLeft : roadMidRight;
        pts.push({ x: sideX, z: roadMidBot });
        pts.push({ x: sideX, z: roadMidTop });
      } else if (bike.dir === 'LEFT') {
        pts.push({ x: roadMidLeft, z: bike.wz });
        pts.push({ x: roadMidLeft, z: roadMidTop });
      } else if (bike.dir === 'RIGHT') {
        pts.push({ x: roadMidRight, z: bike.wz });
        pts.push({ x: roadMidRight, z: roadMidTop });
      }

      pts.push({ x: targetSlot.x, z: roadMidTop });
      pts.push({ x: targetSlot.x, z: targetSlot.z });

      const clean = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const prev = clean[clean.length - 1];
        if (Math.hypot(pts[i].x - prev.x, pts[i].z - prev.z) > 0.08) clean.push(pts[i]);
      }
      return clean;
    },

    _sendBikeToDock(bike, fromCurb) {
      const st = this.state;

      // Smart Match-3 Color Grouping inside Charging Bays!
      let insertIdx = st.dockList.length;
      for (let i = st.dockList.length - 1; i >= 0; i--) {
        const b = this._getBikeById(st.dockList[i]);
        if (b && b.colorIndex === bike.colorIndex) {
          insertIdx = i + 1;
          break;
        }
      }

      st.dockList.splice(insertIdx, 0, bike.id);
      bike.status = 'driving';
      this._reassignDockSlots(bike.id);

      const slot = st.geom.dockSlots[bike.dockSlotIndex];
      if (fromCurb) {
        bike.path = [
          { x: bike.wx, z: bike.wz },
          { x: slot.x, z: slot.z },
        ];
      } else {
        bike.path = this._buildExitPath3D(bike, slot);
      }

      const { total, segs } = computePathLength(bike.path);
      bike.pathTotal = total;
      bike.pathSegs = segs;
      bike.pathDist = 0;
      const targetDuration = fromCurb ? 0.24 : Math.min(0.54, Math.max(0.32, total / 35));
      bike.driveSpeed = bike.pathTotal / targetDuration;

      this._syncHud();
    },

    _reassignDockSlots(drivingNewId) {
      const st = this.state;
      for (let i = 0; i < MAX_BAYS; i++) {
        if (st.dockBays[i]) {
          st.dockBays[i].setState(i >= st.unlockedSlots ? 'locked' : 'open');
        }
      }

      st.dockList.forEach((id, idx) => {
        const b = this._getBikeById(id);
        if (!b) return;
        b.dockSlotIndex = idx;
        if (st.dockBays[idx]) st.dockBays[idx].setState('occupied');
        const slot = st.geom.dockSlots[idx];
        if (b.status === 'driving' && id !== drivingNewId && b.path && b.path.length > 0) {
          b.path[b.path.length - 1] = { x: slot.x, z: slot.z };
          if (b.path.length >= 2) b.path[b.path.length - 2].x = slot.x;
          const { total, segs } = computePathLength(b.path);
          b.pathTotal = total;
          b.pathSegs = segs;
        }
      });

      const danger = st.dockList.length >= st.unlockedSlots - 1 && !this._hasPendingMatch();
      if (danger && !st.isDanger) Audio.playDanger();
      st.isDanger = danger;
      document.getElementById('danger-vignette').classList.toggle('active', st.isDanger);
    },

    _hasPendingMatch() {
      const counts = {};
      this.state.dockList.forEach((id) => {
        const b = this._getBikeById(id);
        if (!b) return;
        counts[b.colorIndex] = (counts[b.colorIndex] || 0) + 1;
      });
      return Object.values(counts).some((c) => c >= 3);
    },

    /* ---------------- CORE CHARGING MATCH-3 + REAL COMMUTER DEPARTURE ---------------- */
    _checkDockMatchesAndEndState() {
      const st = this.state;
      if (st.phase !== 'playing') return;

      const colorGroups = {};
      st.dockList.forEach((id) => {
        const b = this._getBikeById(id);
        if (!b || b.status !== 'docked') return;
        if (!colorGroups[b.colorIndex]) colorGroups[b.colorIndex] = [];
        colorGroups[b.colorIndex].push(b);
      });

      let matchedAny = false;
      Object.keys(colorGroups).forEach((cKey) => {
        const group = colorGroups[cKey];
        if (group.length >= 3) {
          matchedAny = true;
          this._triggerMatchClear(group.slice(0, 3));
        }
      });

      if (matchedAny) this._reassignDockSlots(null);

      const activeLeft = st.bikes.filter(
        (b) => b.status === 'parked' || b.status === 'driving' || b.status === 'docked' || b.status === 'curb'
      ).length;

      if (activeLeft === 0) {
        this._triggerWin();
        return;
      }

      const anyDriving = st.bikes.some((b) => b.status === 'driving');
      if (!anyDriving && !this._hasPendingMatch() && st.dockList.length >= st.unlockedSlots) {
        this._triggerLose();
      }
    },

    _triggerMatchClear(triple) {
      const st = this.state;
      const matchColor = triple[0].colorIndex;
      const ids = new Set(triple.map((b) => b.id));
      st.dockList = st.dockList.filter((id) => !ids.has(id));
      st.history = st.history.filter((h) => !ids.has(h.bikeId));

      // Check if we hit the optional 🔥 急单 x2 Rush-Order Bonus (Front #1 Commuter's color)!
      const hitRushBonus = st.riderQueue.length > 0 && st.riderQueue[0].colorIndex === matchColor;

      // Pull 3 REAL commuters of `matchColor` directly out of `st.riderQueue`!
      // (Starts from index 0 so visible standing commuters in line literally sprint out!)
      const dispatchedEntries = [];
      for (let k = 0; k < 3; k++) {
        const qIdx = st.riderQueue.findIndex((r) => r.colorIndex === matchColor);
        if (qIdx >= 0) {
          dispatchedEntries.push(st.riderQueue.splice(qIdx, 1)[0]);
        }
      }
      // Remaining real queue marches forward & fresh commuters walk out of entrance!
      this._syncVisibleQueueVisuals(false);

      // Combo & Fever scoring (with 🔥 急单 x2 bonus!)
      st.combo = st.comboTimer > 0 ? st.combo + 1 : 1;
      st.comboTimer = 4.4;
      if (st.combo > st.maxCombo) st.maxCombo = st.combo;

      const feverMult = st.fever.active ? 2 : 1;
      const rushMult = hitRushBonus ? 2 : 1;
      const gained = (100 + (st.combo - 1) * 50) * feverMult * rushMult;
      st.score += gained;

      const feverGain = hitRushBonus ? 0.52 : 0.34;
      if (!st.fever.active) {
        st.fever.value = Math.min(1, st.fever.value + feverGain);
        if (st.fever.value >= 1) {
          st.fever.active = true;
          st.fever.timer = 9.0;
          this._showMiniToast('🔥 狂热充能满格！消除得分翻倍 x2！');
        }
      } else {
        st.fever.timer = Math.min(10, st.fever.timer + (hitRushBonus ? 2.5 : 1.6));
      }

      Audio.playMatch(st.combo + (hitRushBonus ? 1 : 0));
      st.screenShake = Math.min(0.95, 0.36 + st.combo * 0.12 + (hitRushBonus ? 0.18 : 0));

      // Dispatch the 3 REAL queue commuters to sprint straight to the 3 fully-charged scooters!
      const { entrance, queuePositions } = st.geom;
      triple.forEach((b, idx) => {
        b.status = 'clearing';
        b.clearTimer = 0.88;
        b.clearStage = 0;
        b.dockSlotIndex = -1;

        const entry = dispatchedEntries[idx];
        let riderObj = entry && entry.visual ? entry.visual : null;
        let startX = entry ? entry.wx : entrance.x + 0.8 + idx * 0.6;
        let startZ = entry ? entry.wz : queuePositions[0].z;

        if (!riderObj) {
          // Commuter was still inside the entrance — emerge smoothly from entrance!
          riderObj = M3D.createRider(b.theme);
          startX = entrance.x + 0.6 + idx * 0.5;
          startZ = queuePositions[0].z - 0.3;
          riderObj.group.position.set(startX, 0.15, startZ);
          this.worldGroup.add(riderObj.group);
        }

        st.boardingRiders.push({
          rider: riderObj,
          bike: b,
          startX,
          startZ,
          progress: 0,
          mounted: false,
        });

        this._spawnParticles3D(b.wx, 1.2, b.wz, new THREE.Color(b.theme.body).getHex(), 12, true);
        this._spawnParticles3D(b.wx, 1.2, b.wz, hitRushBonus ? 0xf97316 : 0xfef08a, hitRushBonus ? 12 : 8, true);
      });

      // Shatter/decrement iron chains on any locked scooters on the board!
      let unlockedCount = 0;
      st.bikes.forEach((b) => {
        if (b.status === 'parked' && b.lockCount > 0) {
          b.lockCount--;
          b.model.updateLockCount(b.lockCount);
          b.jiggleTimer = 0.26;
          b.scaleY = 1.24;
          if (b.lockCount === 0) {
            unlockedCount++;
            this._spawnParticles3D(b.wx, 1.4, b.wz, 0xe2e8f0, 10, true);
            this._spawnParticles3D(b.wx, 1.4, b.wz, 0xfacc15, 8, true);
          }
        }
      });
      if (unlockedCount > 0) {
        this._showMiniToast('已解锁 ' + unlockedCount + ' 辆车');
        Audio.playReveal();
      }

      const mid = triple[1];
      const label = hitRushBonus
        ? `🔥 急单满电 x2! +${gained}`
        : st.combo >= 3
        ? `🔥 超级连消 x${st.combo}! +${gained}`
        : st.combo === 2
        ? `⚡ 连消 x2! +${gained}`
        : `⚡ 满电骑走! +${gained}`;
      this._spawnPopup3D(mid.wx, 0.6, mid.wz + 2.20, label, false);

      this._syncHud();
    },

    /* ---------------- Power-Ups ---------------- */
    usePowerMoveOut() {
      const st = this.state;
      if (st.phase !== 'playing') return;

      const dockedIds = st.dockList.filter((id) => {
        const b = this._getBikeById(id);
        return b && b.status === 'docked';
      });
      if (dockedIds.length === 0) {
        Audio.playBlocked();
        this._showMiniToast('充电车位里还没有车可以挪哦~');
        return;
      }

      const freeCurbs = [0, 1, 2].filter((idx) => !st.bikes.some((b) => b.status === 'curb' && b.curbSlotIndex === idx));
      if (freeCurbs.length === 0) {
        Audio.playBlocked();
        this._showMiniToast('路边临时车位已停满 3 辆啦！点击可开回充电桩');
        return;
      }

      const execute = () => {
        Audio.playPowerup();
        const moveCount = Math.min(3, dockedIds.length, freeCurbs.length);
        const chosen = dockedIds.slice(0, moveCount);
        chosen.forEach((id, k) => {
          const b = this._getBikeById(id);
          const cIdx = freeCurbs[k];
          st.dockList = st.dockList.filter((x) => x !== id);
          st.history = st.history.filter((h) => h.bikeId !== id);
          b.status = 'curb';
          b.dockSlotIndex = -1;
          b.curbSlotIndex = cIdx;
          const slot = st.geom.curbSlots[cIdx];
          this._spawnParticles3D(slot.x, 0.8, slot.z, 0x38bdf8, 10, true);
        });
        this._reassignDockSlots(null);
        this._syncHud();
        this._syncPowerupUI();
        this._showMiniToast(`🅿️ 已挪出 ${moveCount} 辆到路边空位！点车随时归队`);
      };

      if (st.powerups.moveout > 0) {
        st.powerups.moveout--;
        execute();
      } else {
        this._runFakeAd('免广领取【挪出3辆】道具...', execute);
      }
    },

    usePowerUndo() {
      const st = this.state;
      if (st.phase !== 'playing') return;

      let entry = null;
      while (st.history.length > 0) {
        const top = st.history[st.history.length - 1];
        const b = this._getBikeById(top.bikeId);
        if (b && (b.status === 'docked' || b.status === 'driving')) {
          entry = top;
          break;
        }
        st.history.pop();
      }

      if (!entry) {
        Audio.playBlocked();
        this._showMiniToast('没有可撤回的电驴啦~');
        return;
      }

      const execute = () => {
        st.history.pop();
        const b = this._getBikeById(entry.bikeId);
        st.dockList = st.dockList.filter((id) => id !== b.id);
        b.dockSlotIndex = -1;
        Audio.playPowerup();

        if (entry.from === 'curb') {
          b.status = 'curb';
          b.curbSlotIndex = entry.curbSlotIndex;
        } else {
          b.status = 'parked';
          const p = this._bikeGridToXZ(b);
          b.wx = p.x;
          b.wy = 0.16;
          b.wz = p.z;
          b.yaw = dirToYaw(b.dir);
          b.model.root.position.set(b.wx, b.wy, b.wz);
          b.model.root.rotation.y = b.yaw;
          b.scaleY = 1.25;
          this._spawnParticles3D(b.wx, 0.9, b.wz, 0xfbbf24, 10, true);
        }
        this._reassignDockSlots(null);
        this._syncHud();
        this._syncPowerupUI();
        this._showMiniToast('↩️ 已将电驴丝滑倒车归位！');
      };

      if (st.powerups.undo > 0) {
        st.powerups.undo--;
        execute();
      } else {
        this._runFakeAd('免广领取【撤回一步】道具...', execute);
      }
    },

    usePowerShuffle() {
      const st = this.state;
      if (st.phase !== 'playing') return;

      const parked = st.bikes.filter((b) => b.status === 'parked');
      if (parked.length < 2) {
        Audio.playBlocked();
        this._showMiniToast('剩下的电驴太少，不用洗牌啦~');
        return;
      }

      const execute = () => {
        Audio.playPowerup();
        const colors = parked.map((b) => b.colorIndex);
        for (let i = colors.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = colors[i];
          colors[i] = colors[j];
          colors[j] = tmp;
        }

        // Smart assist: pull a color already sitting in dock (or rush-order color) onto an unblocked scooter!
        let wantedColor = st.riderQueue.length > 0 ? st.riderQueue[0].colorIndex : null;
        if (st.dockList.length > 0) {
          const counts = {};
          st.dockList.forEach((id) => {
            const db = this._getBikeById(id);
            if (db) counts[db.colorIndex] = (counts[db.colorIndex] || 0) + 1;
          });
          wantedColor = parseInt(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0], 10);
        }
        if (wantedColor !== null) {
          const freeIdx = parked.findIndex((b) => b.lockCount === 0 && this._checkPathClear(b).clear);
          const colIdx = colors.indexOf(wantedColor);
          if (freeIdx >= 0 && colIdx >= 0) {
            const tmp = colors[freeIdx];
            colors[freeIdx] = colors[colIdx];
            colors[colIdx] = tmp;
          }
        }

        parked.forEach((b, i) => {
          if (b.colorIndex === colors[i]) return;
          b.colorIndex = colors[i];
          b.theme = Levels.BIKE_THEMES[b.colorIndex];
          const previous = b.model.root;
          b.model = M3D.createScooter(b.theme, b.hasTarp, b.lockCount);
          b.model.root.position.copy(previous.position);
          b.model.root.rotation.copy(previous.rotation);
          b.model.hitbox.userData = { interactType: 'bike', bikeId: b.id };
          this.worldGroup.remove(previous);
          disposeModel(previous);
          this.worldGroup.add(b.model.root);
          b.scaleY = 1.24;
          b.jiggleTimer = 0.25;
          this._spawnParticles3D(b.wx, 1.0, b.wz, new THREE.Color(b.theme.body).getHex(), 5, true);
        });

        this._syncPowerupUI();
        this._syncHud();
        this._showMiniToast('🔀 电驴颜色已重新洗牌！');
      };

      if (st.powerups.shuffle > 0) {
        st.powerups.shuffle--;
        execute();
      } else {
        this._runFakeAd('免广领取【洗牌换色】道具...', execute);
      }
    },

    unlockVipSlot() {
      const st = this.state;
      if (st.phase !== 'playing') return;
      if (st.unlockedSlots >= MAX_BAYS) {
        this._showMiniToast('⚡ 第 6 个 VIP 充电位已解锁！');
        return;
      }
      this._runFakeAd('正在免广解锁第 6 个 VIP 充电位...', () => {
        st.unlockedSlots = MAX_BAYS;
        Audio.playPowerup();
        const s6 = st.geom.dockSlots[MAX_BAYS - 1];
        this._spawnParticles3D(s6.x, 0.9, s6.z, 0xfde047, 18, true);
        this._reassignDockSlots(null);
        this._syncOrder();
        this._syncPowerupUI();
        this._showMiniToast('🎉 VIP 充电车位已开启！(6/6)');
      });
    },

    _reviveFromLose() {
      const st = this.state;
      st.phase = 'playing';
      st.revivedOnce = true;

      const freeCurbs = [0, 1, 2].filter((idx) => !st.bikes.some((b) => b.status === 'curb' && b.curbSlotIndex === idx));
      if (freeCurbs.length > 0) {
        const moveCount = Math.min(3, st.dockList.length, freeCurbs.length);
        const ids = st.dockList.slice(0, moveCount);
        ids.forEach((id, k) => {
          const b = this._getBikeById(id);
          st.dockList = st.dockList.filter((x) => x !== id);
          b.status = 'curb';
          b.dockSlotIndex = -1;
          b.curbSlotIndex = freeCurbs[k];
        });
      } else if (st.unlockedSlots < MAX_BAYS) {
        st.unlockedSlots = MAX_BAYS;
      } else {
        // Rescue by completing 1 triple of the most common dock color & dispatching its 3 real commuters!
        const counts = {};
        st.dockList.forEach((id) => {
          const b = this._getBikeById(id);
          if (b) counts[b.colorIndex] = (counts[b.colorIndex] || 0) + 1;
        });
        const bestCol = parseInt(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0], 10);
        const group = st.bikes.filter((b) => b.status !== 'cleared' && b.colorIndex === bestCol).slice(0, 3);
        if (group.length === 3) {
          this._triggerMatchClear(group);
        }
      }

      Audio.playPowerup();
      this._reassignDockSlots(null);
      this._syncHud();
      this._syncPowerupUI();
      this._showMiniToast('⚡ 复活成功！继续满电冲刺！');
    },

    _runFakeAd(title, callback) {
      Audio.playTap();
      const overlay = document.getElementById('ad-overlay');
      const titleEl = document.getElementById('ad-title');
      const fillEl = document.getElementById('ad-bar-fill');
      titleEl.textContent = title;
      fillEl.style.transition = 'none';
      fillEl.style.width = '0%';
      overlay.classList.remove('hidden');

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fillEl.style.transition = 'width 0.56s linear';
          fillEl.style.width = '100%';
        });
      });

      setTimeout(() => {
        overlay.classList.add('hidden');
        callback();
      }, 620);
    },

    /* ---------------- Win / Lose ---------------- */
    _triggerWin() {
      const st = this.state;
      if (st.phase === 'won') return;
      st.phase = 'won';
      Audio.playWin();
      document.getElementById('danger-vignette').classList.remove('active');

      for (let i = 0; i < 6; i++) {
        setTimeout(() => {
          if (st.phase !== 'won') return;
          const rx = (Math.random() - 0.5) * 10;
          const rz = (Math.random() - 0.5) * 8;
          const colors = [0xfacc15, 0x38bdf8, 0xf472b6, 0x4ade80, 0xfb923c];
          this._spawnParticles3D(rx, 2.5, rz, colors[i % colors.length], 18, true);
        }, i * 110);
      }

      const starsCount = !st.revivedOnce && st.maxCombo >= 2 ? 3 : !st.revivedOnce ? 2 : 1;
      const stars = '⭐'.repeat(starsCount);
      if (!this.levelStars[this.currentLevel] || starsCount > this.levelStars[this.currentLevel]) {
        this.levelStars[this.currentLevel] = starsCount;
        try { localStorage.setItem('ebike_level_stars', JSON.stringify(this.levelStars)); } catch (_) {}
      }
      if (this.currentLevel + 1 > this.highestUnlocked) {
        this.highestUnlocked = this.currentLevel + 1;
        try { localStorage.setItem('ebike_highest_lvl', String(this.highestUnlocked)); } catch (_) {}
      }
      try {
        localStorage.setItem('ebike_current_lvl', String(Math.min(this.currentLevel + 1, this.highestUnlocked)));
      } catch (_) {}

      const rank = Levels.WIN_RANKS[Math.min(this.currentLevel - 1, Levels.WIN_RANKS.length - 1)];
      const nextCfg = Levels.getLevelConfig(this.currentLevel + 1);

      document.getElementById('win-stars').textContent = stars;
      document.getElementById('win-rank').textContent = rank;
      document.getElementById('win-desc').textContent =
        this.currentLevel === 1
          ? '12 位乘客都骑上车出发啦！'
          : `${st.config.name}的 ${st.bikes.length} 辆电驴全部出发啦！`;
      document.getElementById('win-score').textContent = st.score.toLocaleString();
      document.getElementById('win-combo').textContent = `x${Math.max(1, st.maxCombo)}`;
      document.getElementById('win-time').textContent = `${Math.max(1, Math.round(st.levelElapsed))}s`;
      document.getElementById('win-next-tease').textContent = `下一关【${nextCfg.name}】· ${nextCfg.tierLabel}`;
      document.getElementById('btn-next-level').textContent = `挑战第 ${this.currentLevel + 1} 关 →`;

      setTimeout(() => {
        if (this.state.phase === 'won') document.getElementById('modal-win').classList.remove('hidden');
      }, 650);
    },

    _triggerLose() {
      const st = this.state;
      if (st.phase === 'lost') return;
      st.phase = 'lost';
      Audio.playLose();

      const rem = st.bikes.filter((b) => b.status !== 'cleared' && b.status !== 'clearing').length;
      const free = 3 - st.bikes.filter((b) => b.status === 'curb').length;
      const rescue = free > 0 ? '暂存 ' + Math.min(free, st.dockList.length) + ' 辆车' :
        st.unlockedSlots < MAX_BAYS ? '解锁第 6 个车位' : '送走一组同色车';
      document.getElementById('revive-action').textContent = rescue + ' · 继续';
      document.getElementById('lose-desc').textContent = `已送走 ${st.bikes.length - rem} 辆，还剩 ${rem} 辆。腾出车位再试试！`;

      setTimeout(() => {
        if (this.state.phase === 'lost') document.getElementById('modal-lose').classList.remove('hidden');
      }, 320);
    },

    /* ---------------- Main 3D Loop ---------------- */
    loop(ts) {
      if (this.destroyed || this.contextLost || !this.active || document.hidden) {
        this.rafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;

      this.update(dt);
      // 静止车阵只有乘客和挂锁轻微摆动。行车、消除与道具动画期间逐帧更新阴影。
      const st = this.state;
      if (ts >= this.nextShadowAt || st.boardingRiders.length || st.particles3D.length ||
          st.bikes.some(b => b.status === 'driving' || b.status === 'clearing' || b.bonkTimer > 0 || b.jiggleTimer > 0)) {
        this.renderer.shadowMap.needsUpdate = true;
      }
      if (this.renderer.shadowMap.needsUpdate) this.nextShadowAt = ts + 120;
      this.renderer.render(this.scene, this.camera);

      this.rafId = requestAnimationFrame((t) => this.loop(t));
    },

    update(dt) {
      const st = this.state;
      st.time += dt;
      if (st.phase === 'playing') st.levelElapsed += dt;

      if (st.screenShake > 0 || st.cameraShaking) {
        st.cameraShaking = st.screenShake > 0.01;
        if (st.screenShake > 0.01) {
          st.screenShake = Math.max(0, st.screenShake - dt * 2.8);
          const m = st.screenShake * 0.42;
          this.camera.position.set(
            st.camBasePos.x + (Math.random() - 0.5) * m,
            st.camBasePos.y + (Math.random() - 0.5) * m,
            st.camBasePos.z + (Math.random() - 0.5) * m
          );
        } else {
          st.screenShake = 0;
          this.camera.position.copy(st.camBasePos);
        }
        this.camera.lookAt(st.camLookAt);
        this.camera.updateMatrixWorld();
        st.projectionDirty = true;
      }

      if (st.comboTimer > 0) {
        st.comboTimer -= dt;
        if (st.comboTimer <= 0) {
          st.combo = 0;
          this._syncHud();
        }
      }

      if (st.fever.active) {
        st.fever.timer -= dt;
        st.fever.value = Math.max(0, st.fever.timer / 9.0);
        if (st.fever.timer <= 0) {
          st.fever.active = false;
          st.fever.value = 0;
        }
        this._syncFeverUI();
      } else if (st.fever.value > 0) {
        st.fever.value = Math.max(0, st.fever.value - dt * 0.022);
        this._syncFeverUI();
      }

      // Animate VIP locked bay padlock
      if (st.unlockedSlots < MAX_BAYS && st.dockBays[MAX_BAYS - 1]) {
        st.dockBays[MAX_BAYS - 1].lockGroup.position.y = Math.sin(st.time * 4) * 0.10;
        st.dockBays[MAX_BAYS - 1].lockGroup.rotation.y = Math.sin(st.time * 2) * 0.25;
      }

      // Pulse Front #1 Rush-Order ring
      if (st.frontMarker && st.frontMarker.group.visible) {
        const pulse = 1 + Math.sin(st.time * 5.2) * 0.10;
        st.frontMarker.ring.scale.set(pulse, pulse, 1);
      }

      // Smoothly march real visible standing commuters forward along the sidewalk!
      const visCount = Math.min(VISIBLE_QUEUE_MAX, st.riderQueue.length);
      for (let i = 0; i < visCount; i++) {
        const entry = st.riderQueue[i];
        if (!entry.visual) continue;
        const dx = entry.targetX - entry.wx;
        const dz = entry.targetZ - entry.wz;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.03) {
          entry.wx = lerp(entry.wx, entry.targetX, Math.min(1, dt * 10));
          entry.wz = lerp(entry.wz, entry.targetZ, Math.min(1, dt * 10));
          entry.visual.legL.rotation.x = Math.sin(st.time * 22 + entry.phase) * 0.55;
          entry.visual.legR.rotation.x = -Math.sin(st.time * 22 + entry.phase) * 0.55;
        } else {
          entry.wx = entry.targetX;
          entry.wz = entry.targetZ;
          entry.visual.legL.rotation.x = lerp(entry.visual.legL.rotation.x, 0, Math.min(1, dt * 12));
          entry.visual.legR.rotation.x = lerp(entry.visual.legR.rotation.x, 0, Math.min(1, dt * 12));
        }

        const isFront = i === 0;
        const hop = Math.abs(Math.sin(st.time * (isFront ? 6.2 : 4.0) + entry.phase)) * (isFront ? 0.16 : 0.09);
        const s = isFront ? 1.18 : 0.98;
        entry.visual.arm.rotation.z = isFront ? 1.95 + Math.sin(st.time * 7) * 0.38 : 0.22;
        entry.visual.head.rotation.x = isFront ? 0.68 : 0.52;
        entry.visual.group.scale.set(s, s, s);
        entry.visual.group.position.set(entry.wx, 0.15 + hop, entry.wz);
        entry.visual.group.rotation.z = Math.sin(st.time * 4.2 + entry.phase) * 0.05;
      }

      // Animate REAL queue commuters sprinting to hop onto the 3 fully-charged scooters!
      for (let i = st.boardingRiders.length - 1; i >= 0; i--) {
        const br = st.boardingRiders[i];
        if (!br.mounted) {
          br.progress = Math.min(1, br.progress + dt * 4.2);
          const p = br.progress;
          const bx = br.bike.wx;
          const bz = br.bike.wz;
          const rx = lerp(br.startX, bx, p);
          const rz = lerp(br.startZ, bz, p);
          const arcY = 0.15 + Math.sin(p * Math.PI) * 0.92;
          br.rider.group.scale.set(1, 1, 1);
          br.rider.arm.rotation.z = 0.28;
          br.rider.head.rotation.x = 0.14;
          br.rider.group.position.set(rx, arcY, rz);
          br.rider.group.rotation.y = Math.atan2(-(bx - br.startX), -(bz - br.startZ));
          br.rider.legL.rotation.x = Math.sin(st.time * 28) * 0.7;
          br.rider.legR.rotation.x = -Math.sin(st.time * 28) * 0.7;

          if (p >= 1) {
            br.mounted = true;
            this.worldGroup.remove(br.rider.group);
            br.rider.group.position.set(0, -0.05, 0);
            br.rider.group.rotation.set(0, 0, 0);
            br.rider.arm.rotation.x = 1.1;
            br.rider.otherArm.rotation.x = 1.1;
            br.rider.legL.rotation.x = -0.5;
            br.rider.legR.rotation.x = -0.5;
            br.bike.model.riderAnchor.add(br.rider.group);
            br.bike.mountedRider = br.rider;
            br.bike.clearStage = 1;
            br.bike.scaleY = 0.78;
            br.bike.scaleX = 1.22;
            st.boardingRiders.splice(i, 1);
          }
        }
      }

      let arrivedThisFrame = false;

      // Update all 3D E-Bikes
      for (let i = 0; i < st.bikes.length; i++) {
        const b = st.bikes[i];
        if (b.status === 'cleared') continue;

        if (b.bonkTimer > 0) b.bonkTimer = Math.max(0, b.bonkTimer - dt);
        if (b.jiggleTimer > 0) b.jiggleTimer = Math.max(0, b.jiggleTimer - dt);

        if (b.hasTarp && b.model.qSprite) {
          b.model.qSprite.position.y = 1.74 + Math.sin(st.time * 4.5 + b.id) * 0.055;
        }
        if (b.lockCount > 0 && b.model.lockSprite) {
          b.model.lockSprite.position.y = 2.34 + Math.sin(st.time * 4.0 + b.id) * 0.10;
        }

        const isHover = st.hoveredBikeId === b.id && (b.status === 'parked' || b.status === 'curb');
        const targetS = isHover ? 1.07 : 1.0;
        b.scaleX = lerp(b.scaleX, targetS, Math.min(1, dt * 14));
        b.scaleY = lerp(b.scaleY, targetS, Math.min(1, dt * 14));
        b.scaleZ = lerp(b.scaleZ, targetS, Math.min(1, dt * 14));

        if (b.status === 'parked') {
          let ox = 0;
          let oz = 0;
          if (b.bonkTimer > 0) {
            const p = Math.sin((b.bonkTimer / 0.28) * Math.PI);
            ox = b.bonkDx * p;
            oz = b.bonkDz * p;
          }
          if (b.jiggleTimer > 0) {
            ox += Math.sin(b.jiggleTimer * 52) * 0.14 * (b.jiggleTimer / 0.26);
          }
          b.model.root.position.set(b.wx + ox, b.wy, b.wz + oz);
          b.model.root.rotation.set(0, b.yaw, 0);
        } else if (b.status === 'driving') {
          b.pathDist += b.driveSpeed * dt;
          if (Math.random() < 0.45) {
            this._spawnParticles3D(b.wx, 0.35, b.wz, 0xf1f5f9, 1, false);
          }

          if (b.pathDist >= b.pathTotal) {
            b.status = 'docked';
            const slot = st.geom.dockSlots[b.dockSlotIndex];
            b.wx = slot.x;
            b.wz = slot.z;
            b.wy = 0.04;
            b.yaw = 0;
            b.scaleX = 1.2;
            b.scaleY = 0.82;
            b.scaleZ = 1.15;
            Audio.playPark();
            arrivedThisFrame = true;
          } else {
            const sample = samplePathXZ(b.path, b.pathSegs, b.pathDist);
            b.wx = sample.x;
            b.wz = sample.z;
            b.wy = lerp(b.wy, 0.04, Math.min(1, dt * 10));
            b.yaw = lerpAngle(b.yaw, sample.yaw, Math.min(1, dt * 22));
          }
          b.model.root.position.set(b.wx, b.wy, b.wz);
          b.model.root.rotation.set(0, b.yaw, 0);
        } else if (b.status === 'docked') {
          const slot = st.geom.dockSlots[b.dockSlotIndex];
          if (slot) {
            b.wx = lerp(b.wx, slot.x, Math.min(1, dt * 15));
            b.wz = lerp(b.wz, slot.z, Math.min(1, dt * 15));
          }
          b.yaw = lerpAngle(b.yaw, 0, Math.min(1, dt * 18));
          b.model.root.position.set(b.wx, 0.04, b.wz);
          b.model.root.rotation.set(0, b.yaw, 0);
        } else if (b.status === 'curb') {
          if (st.tutorialBikeId === b.id) st.projectionDirty = true;
          const slot = st.geom.curbSlots[b.curbSlotIndex];
          if (slot) {
            b.wx = lerp(b.wx, slot.x, Math.min(1, dt * 15));
            b.wz = lerp(b.wz, slot.z, Math.min(1, dt * 15));
          }
          const bob = Math.sin(st.time * 5.5 + b.id) * 0.07;
          b.yaw = lerpAngle(b.yaw, 0, Math.min(1, dt * 16));
          b.model.root.position.set(b.wx, 0.18 + bob, b.wz);
          b.model.root.rotation.set(0, b.yaw, 0);
        } else if (b.status === 'clearing') {
          b.clearTimer -= dt;
          if (b.clearStage === 1) {
            b.yaw = lerpAngle(b.yaw, -Math.PI / 2, Math.min(1, dt * 14));
            b.wx += dt * 27;
            b.model.root.position.set(b.wx, 0.14, b.wz);
            b.model.root.rotation.set(0.22, b.yaw, 0);
            if (Math.random() < 0.7) {
              this._spawnParticles3D(b.wx - 0.8, 0.5, b.wz, 0xfde047, 1, false);
            }
          }
          if (b.clearTimer <= 0) {
            b.status = 'cleared';
            b.model.root.visible = false;
          }
        }

        b.model.visual.scale.set(b.scaleX, b.scaleY, b.scaleZ);
      }

      if (arrivedThisFrame) {
        this._checkDockMatchesAndEndState();
      }

      // Update 3D particles
      for (let i = st.particles3D.length - 1; i >= 0; i--) {
        const p = st.particles3D[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.worldGroup.remove(p.mesh);
          if (--p.burst.remaining === 0) {
            p.mesh.geometry.dispose();
            p.mesh.material.dispose();
          }
          st.particles3D.splice(i, 1);
          continue;
        }
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        if (p.gravity) p.vy -= 14 * dt;
        if (p.mesh.position.y < 0.1) p.mesh.position.y = 0.1;
        p.mesh.rotation.x += p.vr * dt;
        p.mesh.rotation.y += p.vr * dt;
        const s = Math.max(0.01, p.life / p.maxLife);
        p.mesh.scale.set(s, s, s);
      }

      this._updateProjectedOverlays(dt);
    },

    _projectToScreen(x, y, z) {
      const v = new THREE.Vector3(x, y, z).project(this.camera);
      const rect = this.state.stageRect;
      return {
        x: (v.x * 0.5 + 0.5) * rect.width,
        y: (-v.y * 0.5 + 0.5) * rect.height,
        w: rect.width,
        h: rect.height,
      };
    },

    _updateProjectedOverlays(dt) {
      const st = this.state;

      if (st.projectionDirty && st.rushBadgeEl && st.riderQueue.length) {
        const front = st.geom.queuePositions[0];
        const pt = this._projectToScreen(front.x, 2.24, front.z - 0.46);
        // Keep the order badge clear of the street sign on narrow phones.
        const gate = this._projectToScreen(st.geom.entrance.x + 1.9, 2.04, st.geom.dockZ - 3.27);
        const half = st.rushBadgeEl.offsetWidth / 2;
        const x = Math.min(pt.w - half - 6, Math.max(pt.x, gate.x + half + 5));
        st.rushBadgeEl.style.transform = 'translate(-50%, -100%) translate(' + x + 'px,' + (pt.y - 4) + 'px)';
      }

      if (st.projectionDirty && st.tutorialBikeId !== null) {
        const bike = this._getBikeById(st.tutorialBikeId);
        const pt = this._projectToScreen(bike.wx, 1.18, bike.wz);
        const along = this._projectToScreen(bike.wx - Math.sin(bike.yaw), 1.18, bike.wz - Math.cos(bike.yaw));
        const across = this._projectToScreen(bike.wx + Math.cos(bike.yaw), 1.18, bike.wz - Math.sin(bike.yaw));
        const angle = Math.atan2(along.y - pt.y, along.x - pt.x);
        const length = Math.hypot(along.x - pt.x, along.y - pt.y) * 2.75;
        const width = Math.hypot(across.x - pt.x, across.y - pt.y) * 1.32;
        st.tutorialEl.style.transform = `translate(-50%, -50%) translate(${pt.x}px, ${pt.y}px) rotate(${angle}rad) scale(${length / 90}, ${width / 46})`;
      }

      st.projectionDirty = false;
      for (let i = st.popups.length - 1; i >= 0; i--) {
        const pop = st.popups[i];
        pop.life -= dt;
        if (pop.life <= 0) {
          pop.el.remove();
          st.popups.splice(i, 1);
          continue;
        }
        pop.wy += dt * (pop.isBubble ? 0.65 : 1.15);
        const pt = this._projectToScreen(pop.wx, pop.wy, pop.wz);
        const pad = Math.min(pop.halfWidth + 6, pt.w / 2);
        const cx = Math.max(pad, Math.min(pt.w - pad, pt.x));
        const alpha = pop.life < 0.25 ? pop.life / 0.25 : 1;
        pop.el.style.opacity = String(Math.max(0, alpha));
        pop.el.style.transform = `translate(-50%, -100%) translate(${cx}px, ${pt.y}px)`;
      }
    },

    _spawnParticles3D(x, y, z, colorHex, count, isConfetti) {
      const geo = isConfetti
        ? new THREE.BoxGeometry(0.24, 0.24, 0.08)
        : new THREE.SphereGeometry(0.18, 8, 6);
      const mat = M3D.toyMat(colorHex, 0.4);
      const burst = { remaining: count };
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y, z);
        this.worldGroup.add(mesh);
        const ang = Math.random() * Math.PI * 2;
        const spd = isConfetti ? 2.5 + Math.random() * 4.2 : 0.8 + Math.random() * 1.8;
        this.state.particles3D.push({
          mesh, burst,
          vx: Math.cos(ang) * spd,
          vy: isConfetti ? 4.5 + Math.random() * 4.5 : 1.2 + Math.random() * 1.4,
          vz: Math.sin(ang) * spd,
          vr: (Math.random() - 0.5) * 10,
          gravity: !!isConfetti,
          life: isConfetti ? 0.65 + Math.random() * 0.35 : 0.32 + Math.random() * 0.16,
          maxLife: isConfetti ? 1.0 : 0.48,
        });
      }
    },

    _spawnPopup3D(wx, wy, wz, text, isBubble) {
      const el = document.createElement('div');
      el.className = isBubble ? 'fx-bubble' : 'fx-score-pop';
      el.textContent = text;
      this.fxLayer.appendChild(el);
      this.state.popups.push({
        el,
        wx,
        wy,
        wz,
        halfWidth: el.offsetWidth / 2,
        isBubble: !!isBubble,
        life: isBubble ? 1.25 : 1.05,
      });
    },

    _getBikeById(id) {
      return this.state.bikes.find((b) => b.id === id);
    },

    _syncOrder() {
      const st = this.state;
      st.projectionDirty = true;
      const front = st.riderQueue[0];
      const badge = st.rushBadgeEl;
      const tip = document.getElementById('guide-line');
      st.tutorialBikeId = null;
      if (st.tutorialEl) st.tutorialEl.hidden = true;
      badge.hidden = !front;
      tip.hidden = true;
      if (!front) return;

      const name = front.theme.colorName + '车';
      for (const slot of st.curbSlots) {
        const busy = st.bikes.some((b) => b.status === 'curb' && b.curbSlotIndex === slot.index);
        slot.pad.material.opacity = busy ? 0.46 : 0;
      }
      const counts = Levels.BIKE_THEMES.map(() => 0);
      for (const id of st.dockList) counts[this._getBikeById(id).colorIndex]++;
      const count = Math.min(counts[front.colorIndex], 3);
      badge.style.setProperty('--order', front.theme.body);
      badge.textContent = name + ' ' + count + '/3';
      badge.setAttribute('aria-label', '急单，' + name + count + '辆，集齐三辆得双倍分');
      if (this._hasPendingMatch()) return;

      const free = st.unlockedSlots - st.dockList.length;
      const teaching = this.currentLevel === 1 && st.score === 0;
      if (free <= 1) {
        tip.textContent = free === 1 ? '只剩 1 位，凑齐同色或先挪车' : '车位已满';
        tip.hidden = false;
      } else if (st.bikes.some((b) => b.status === 'curb')) {
        tip.textContent = '点路边暂存的车，送回充电位';
        tip.hidden = false;
      }
      if (!teaching || free <= 0) return;
      const canLeave = (b) => b.status === 'curb' ||
        (b.status === 'parked' && !b.hasTarp && !b.lockCount && this._checkPathClear(b).clear);
      const target = st.bikes.find((b) => b.colorIndex === front.colorIndex &&
        counts[b.colorIndex] + free >= 3 && canLeave(b)) ||
        st.bikes.find((b) => counts[b.colorIndex] === 2 && canLeave(b));
      if (target) {
        st.tutorialBikeId = target.id;
        st.tutorialEl.hidden = false;
        if (target.status === 'curb') {
          tip.textContent = '点路边的' + target.theme.colorName + '车，送回充电位';
        } else {
          tip.textContent = counts[target.colorIndex] === 0
            ? '点选' + name + '，凑齐 3 辆同色车'
            : '再送入 ' + (3 - counts[target.colorIndex]) + ' 辆' + target.theme.colorName + '车';
        }
      } else if (free > 1) {
        tip.textContent = '先挪开挡路的车，凑齐 3 辆同色车';
      }
      tip.hidden = false;
    },

    _syncHud() {
      this._syncOrder();
      const st = this.state;
      const rem = st.bikes.filter((b) => b.status !== 'cleared' && b.status !== 'clearing').length;
      document.getElementById('hud-level-text').textContent = `第 ${this.currentLevel} 关`;
      document.getElementById('hud-remain-count').textContent = String(rem);
      document.getElementById('hud-score').textContent = st.score.toLocaleString();

      const comboEl = document.getElementById('combo-banner');
      if (st.combo >= 2 && st.comboTimer > 0) {
        comboEl.textContent = `🔥 连消 x${st.combo}`;
        comboEl.classList.remove('hidden');
      } else {
        comboEl.classList.add('hidden');
      }
      this._syncFeverUI();
    },

    _syncFeverUI() {
      const { fever } = this.state;
      const fill = document.getElementById('fever-fill');
      if (!fill) return;
      fill.style.width = `${Math.round(fever.value * 100)}%`;
      fill.parentElement.classList.toggle('is-fever', fever.active);
    },

    _syncPowerupUI() {
      const { powerups, unlockedSlots } = this.state;
      const setBadge = (id, btnId, val) => {
        const el = document.getElementById(id);
        const btn = document.getElementById(btnId);
        if (val > 0) {
          el.textContent = String(val);
          el.classList.remove('ad-tag');
          btn.classList.remove('used-up');
        } else {
          el.textContent = '▶';
          el.classList.add('ad-tag');
          btn.classList.add('used-up');
        }
      };

      setBadge('count-moveout', 'btn-moveout', powerups.moveout);
      setBadge('count-undo', 'btn-undo', powerups.undo);
      setBadge('count-shuffle', 'btn-shuffle', powerups.shuffle);

      const vipBtn = document.getElementById('btn-vipslot');
      const vipBadge = document.getElementById('badge-vip');
      if (unlockedSlots >= MAX_BAYS) {
        vipBtn.classList.add('unlocked');
        vipBadge.textContent = '✓';
      } else {
        vipBtn.classList.remove('unlocked');
        vipBadge.textContent = '▶';
      }
    },

    _showLevelToast(cfg) {
      const el = document.getElementById('level-toast');
      el.textContent = cfg.warn;
      el.classList.remove('hidden');
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
    },

    _showMiniToast(msg) {
      document.getElementById('level-toast').classList.add('hidden');
      const el = document.getElementById('mini-toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      if (this.miniToastTimer) clearTimeout(this.miniToastTimer);
      this.miniToastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
    },

    _openLevelModal() {
      const list = document.getElementById('level-list');
      list.innerHTML = '';
      const totalStars = Object.values(this.levelStars).reduce((sum, n) => sum + (Number(n) || 0), 0);
      const summaryEl = document.getElementById('level-progress-summary');
      if (summaryEl) {
        summaryEl.textContent = `本地存档：已解锁至第 ${this.highestUnlocked} 关 · 累计 ${totalStars}⭐`;
      }
      const maxDisplay = Math.max(12, this.highestUnlocked + 2);
      for (let i = 1; i <= maxDisplay; i++) {
        const cfg = Levels.getLevelConfig(i);
        const locked = i > this.highestUnlocked;
        const earned = this.levelStars[i] || 0;
        const starStr = earned > 0 ? ' ' + '⭐'.repeat(earned) : '';
        const extras = [
          cfg.numTarps ? `${cfg.numTarps}雨罩` : '',
          cfg.numLocks ? `${cfg.numLocks}锁车` : '',
        ].filter(Boolean).join(' · ');

        const btn = document.createElement('button');
        btn.className =
          'level-row-btn' +
          (i === this.currentLevel ? ' current' : '') +
          (locked ? ' locked' : '');
        btn.disabled = locked;
        if (locked) btn.setAttribute('aria-disabled', 'true');
        btn.innerHTML = `
          <div>
            <div class="level-row-title">${locked ? '🔒 ' : ''}第 ${cfg.level} 关 · ${cfg.name}</div>
            <div class="level-row-sub">${cfg.cols}×${cfg.rows} · ${cfg.numColors} 色${extras ? ' · ' + extras : ''}</div>
          </div>
          <div class="level-award">${
            locked
              ? '<span class="level-row-tag locked-tag">未解锁</span>'
              : `<span class="level-row-tag ${cfg.hard ? 'hell' : ''}">${cfg.tierLabel}</span>${starStr}`
          }</div>
        `;
        if (!locked) {
          btn.addEventListener('click', () => {
            Audio.playTap();
            this.replaySeedOffset = 0;
            this.startLevel(i, true);
          });
        }
        list.appendChild(btn);
      }
      document.getElementById('modal-levels').classList.remove('hidden');
      const currentRow = list.querySelector('.current');
      if (currentRow) currentRow.scrollIntoView({ block: 'nearest' });
    },
  };

  window.addEventListener('DOMContentLoaded', () => Game3D.init());
  global.EBikeGame = Game3D;
})(window);
