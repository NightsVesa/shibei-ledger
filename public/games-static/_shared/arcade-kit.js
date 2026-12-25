/* =========================================================
   Shibei Arcade Kit — Shared Zero-Dependency Runtime
   1. Deterministic PRNG & Friend Challenge Code Codec (SB1.)
   2. Parent Window postMessage Bridge
   3. Procedural Web Audio Synthesizer (zero external audio)
   ========================================================= */
(function (global) {
  'use strict';

  const CHALLENGE_PREFIX = 'SB1.';

  function sanitizeName(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim().slice(0, 12);
    return trimmed.length > 0 ? trimmed : fallback;
  }

  function toBase64Url(input) {
    const bytes = new TextEncoder().encode(input);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function fromBase64Url(token) {
    try {
      const padded = token.replace(/-/g, '+').replace(/_/g, '/');
      const padLen = (4 - (padded.length % 4)) % 4;
      const binary = atob(padded + '='.repeat(padLen));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    } catch (_) {
      return null;
    }
  }

  function encodeChallenge(payload) {
    const normalized = {
      v: 1,
      slug: String(payload.slug || '').trim(),
      seed: Math.abs(Math.floor(Number(payload.seed) || 1337)) % 2147483647 || 1337,
      challenger: sanitizeName(payload.challenger, '红方'),
      score: Math.max(0, Math.round(Number(payload.score) || 0)),
    };
    if (payload.durationSec !== undefined) {
      normalized.durationSec = Math.max(1, Math.round(Number(payload.durationSec)));
    }
    if (payload.metric === 'score' || payload.metric === 'time') {
      normalized.metric = payload.metric;
    }
    return CHALLENGE_PREFIX + toBase64Url(JSON.stringify(normalized));
  }

  function decodeChallenge(raw) {
    if (typeof raw !== 'string') return null;
    const match = raw.trim().match(/SB1\.[A-Za-z0-9_-]+/);
    if (!match) return null;
    const jsonText = fromBase64Url(match[0].slice(CHALLENGE_PREFIX.length));
    if (!jsonText) return null;
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || parsed.v !== 1 || typeof parsed.slug !== 'string') return null;
      if (typeof parsed.seed !== 'number' || !Number.isFinite(parsed.seed)) return null;
      if (typeof parsed.score !== 'number' || !Number.isFinite(parsed.score)) return null;
      return {
        v: 1,
        slug: parsed.slug,
        seed: Math.abs(Math.floor(parsed.seed)) % 2147483647 || 1337,
        challenger: sanitizeName(parsed.challenger, '好友'),
        score: Math.max(0, Math.round(parsed.score)),
        durationSec:
          typeof parsed.durationSec === 'number' && Number.isFinite(parsed.durationSec)
            ? Math.max(1, Math.round(parsed.durationSec))
            : undefined,
        metric: parsed.metric === 'time' ? 'time' : 'score',
      };
    } catch (_) {
      return null;
    }
  }

  function randomSeed() {
    return Math.floor(100000 + Math.random() * 899999);
  }

  /** Mulberry32 deterministic PRNG */
  function createRng(seed) {
    let a = (Math.floor(Number(seed) || 1337) >>> 0) || 1337;
    return function next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function parseParams() {
    const search = new URLSearchParams(global.location ? global.location.search : '');
    const rawMode = search.get('mode');
    const mode =
      rawMode === 'duel-online' || rawMode === 'duel-local' || rawMode === 'duel-seed' || rawMode === 'solo'
        ? rawMode
        : 'solo';
    const challengeRaw = search.get('challenge') || '';
    const challenge = challengeRaw ? decodeChallenge(challengeRaw) : null;
    const duelId = (search.get('duelId') || '').trim();
    const roleRaw = search.get('role');
    const role = roleRaw === 'challenger' || roleRaw === 'opponent' ? roleRaw : '';
    const p1 = sanitizeName(search.get('p1'), '红方');
    const p2 = sanitizeName(search.get('p2'), '蓝方');
    const seedParam = Number.parseInt(search.get('seed') || '', 10);
    const seed = Number.isFinite(seedParam) && seedParam > 0
      ? seedParam
      : challenge
        ? challenge.seed
        : randomSeed();

    return {
      mode: challenge ? 'duel-seed' : mode,
      p1,
      p2,
      seed,
      duelId,
      role,
      challenge,
      challengeRaw,
    };
  }

  function postBridge(gameId, type, payload) {
    try {
      if (global.parent && global.parent !== global) {
        global.parent.postMessage(
          {
            source: 'shibei-minigame',
            gameId,
            type,
            payload: payload || {},
          },
          global.location.origin,
        );
      }
    } catch (_) {
      // 独立窗口打开时忽略跨域/父窗口不可用异常
    }
  }

  function onHostMessage(gameId, handler) {
    function listener(event) {
      if (!event || event.source !== global.parent || event.origin !== global.location.origin) return;
      const data = event.data;
      if (!data || data.source !== 'shibei-host' || data.gameId !== gameId) return;
      if (typeof data.type !== 'string') return;
      handler(data.type, data.payload || {});
    }
    global.addEventListener('message', listener);
    return function unsubscribe() {
      global.removeEventListener('message', listener);
    };
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', '');
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(el);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function readBestNumber(key) {
    try {
      const val = Number.parseInt(localStorage.getItem(key) || '', 10);
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveBestNumber(key, value) {
    const clean = Math.max(0, Math.floor(Number(value) || 0));
    const prev = readBestNumber(key);
    if (clean > prev) {
      try {
        localStorage.setItem(key, String(clean));
      } catch (_) {}
      return clean;
    }
    return prev;
  }

  function createAudio(storagePrefix) {
    const key = (storagePrefix || 'arcade') + '_sfx';
    const state = {
      ctx: null,
      enabled: true,
    };

    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) state.enabled = saved === '1';
    } catch (_) {}

    function unlock() {
      if (!state.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        state.ctx = new AC();
      }
      if (state.ctx && state.ctx.state === 'suspended') {
        state.ctx.resume().catch(() => {});
      }
    }

    function tone(freq, startOffset, duration, type, volume, endFreq) {
      if (!state.enabled) return;
      unlock();
      if (!state.ctx) return;
      const now = state.ctx.currentTime + (startOffset || 0);
      const osc = state.ctx.createOscillator();
      const gain = state.ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(Math.max(30, freq), now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume || 0.12, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(state.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    return {
      unlock,
      isEnabled() {
        return state.enabled;
      },
      toggleSfx() {
        state.enabled = !state.enabled;
        try {
          localStorage.setItem(key, state.enabled ? '1' : '0');
        } catch (_) {}
        if (state.enabled) this.playTap();
        return state.enabled;
      },
      playTap() {
        tone(640, 0, 0.055, 'triangle', 0.12, 880);
      },
      playDrop() {
        tone(340, 0, 0.08, 'sine', 0.11, 210);
      },
      playPop(combo) {
        const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5];
        const idx = Math.min(Math.max(0, (combo || 1) - 1), scale.length - 3);
        tone(scale[idx], 0, 0.09, 'triangle', 0.14, scale[idx + 1]);
        tone(scale[idx + 2], 0.06, 0.14, 'sine', 0.13);
      },
      playMerge(tier, combo) {
        const base = 280 + Math.min(tier || 1, 10) * 58 + Math.min(combo || 0, 5) * 35;
        tone(base, 0, 0.09, 'triangle', 0.15, base * 1.45);
        tone(base * 1.5, 0.05, 0.16, 'sine', 0.12, base * 1.9);
      },
      playAttack() {
        tone(420, 0, 0.12, 'sawtooth', 0.07, 880);
        tone(760, 0.09, 0.14, 'square', 0.06, 360);
      },
      playHit(intensity) {
        const power = Math.min(1, Math.max(0.2, intensity || 0.5));
        tone(180 + power * 260, 0, 0.065, 'triangle', 0.12 + power * 0.1, 90);
        tone(680 + power * 520, 0, 0.04, 'sine', 0.06 + power * 0.06, 340);
      },
      playWall() {
        tone(260, 0, 0.045, 'sine', 0.09, 150);
      },
      playGoal() {
        tone(523.25, 0, 0.12, 'triangle', 0.16);
        tone(659.25, 0.1, 0.12, 'triangle', 0.16);
        tone(783.99, 0.2, 0.14, 'triangle', 0.18);
        tone(1046.5, 0.32, 0.28, 'sine', 0.18);
      },
      playCountdown(isGo) {
        if (isGo) {
          tone(880, 0, 0.2, 'triangle', 0.16, 1046.5);
        } else {
          tone(520, 0, 0.1, 'sine', 0.12);
        }
      },
      playWin() {
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          tone(freq, i * 0.09, 0.2, 'triangle', 0.14);
        });
      },
      playLose() {
        tone(340, 0, 0.14, 'sawtooth', 0.08, 260);
        tone(250, 0.14, 0.24, 'triangle', 0.11, 150);
      },
    };
  }

  global.ArcadeKit = {
    encodeChallenge,
    decodeChallenge,
    randomSeed,
    createRng,
    parseParams,
    postBridge,
    onHostMessage,
    copyText,
    readBestNumber,
    saveBestNumber,
    createAudio,
  };
})(window);
