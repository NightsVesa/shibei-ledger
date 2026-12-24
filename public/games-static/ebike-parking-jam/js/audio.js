/* =========================================================
   Procedural Web Audio Engine — SFX & Upbeat Mini-Game BGM
   Zero external audio files required; unlocks on first tap.
   ========================================================= */
(function (global) {
  'use strict';

  const AudioEngine = {
    ctx: null,
    sfxEnabled: true,
    bgmEnabled: true,
    bgmTimer: null,
    bgmStep: 0,
    unlocked: false,

    init() {
      try {
        const savedSfx = localStorage.getItem('ebike_sfx');
        const savedBgm = localStorage.getItem('ebike_bgm');
        if (savedSfx !== null) this.sfxEnabled = savedSfx === '1';
        if (savedBgm !== null) this.bgmEnabled = savedBgm === '1';
      } catch (_) {}
    },

    unlock() {
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.unlocked) {
        this.unlocked = true;
        if (this.bgmEnabled) this.startBgm();
      }
    },

    toggleSfx() {
      this.sfxEnabled = !this.sfxEnabled;
      try { localStorage.setItem('ebike_sfx', this.sfxEnabled ? '1' : '0'); } catch (_) {}
      if (this.sfxEnabled) this.playTap();
      return this.sfxEnabled;
    },

    toggleBgm() {
      this.bgmEnabled = !this.bgmEnabled;
      try { localStorage.setItem('ebike_bgm', this.bgmEnabled ? '1' : '0'); } catch (_) {}
      if (this.bgmEnabled) {
        this.unlock();
        this.startBgm();
      } else {
        this.stopBgm();
      }
      return this.bgmEnabled;
    },

    _tone(freq, startOffset, duration, type, volume, endFreq) {
      if (!this.sfxEnabled || !this.ctx) return;
      const now = this.ctx.currentTime + startOffset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    // Crisp UI click
    playTap() {
      this.unlock();
      this._tone(680, 0, 0.06, 'triangle', 0.14, 920);
    },

    // E-bike electric motor zip when unblocked!
    playDriveOut() {
      this.unlock();
      if (!this.sfxEnabled || !this.ctx) return;
      // Cute electric scooter "di-weng~"
      this._tone(520, 0, 0.055, 'triangle', 0.14, 780);
      this._tone(240, 0.04, 0.24, 'sawtooth', 0.055, 640);
      this._tone(480, 0.04, 0.20, 'sine', 0.09, 1080);
    },

    // Blocked! Cute angry scooter horn "di-di!" + soft thud
    playBlocked() {
      this.unlock();
      if (!this.sfxEnabled || !this.ctx) return;
      // Bonk thud
      this._tone(150, 0, 0.11, 'sine', 0.22, 65);
      // Dual scooter horn beep-beep
      this._tone(587, 0.03, 0.075, 'square', 0.075, 575);
      this._tone(698, 0.03, 0.075, 'triangle', 0.06, 685);
      this._tone(587, 0.13, 0.095, 'square', 0.075, 560);
      this._tone(698, 0.13, 0.095, 'triangle', 0.06, 670);
    },

    // Mechanical latch when bike parks into charging slot
    playPark() {
      if (!this.sfxEnabled || !this.ctx) return;
      this._tone(420, 0, 0.06, 'triangle', 0.12, 620);
      this._tone(840, 0.035, 0.07, 'sine', 0.08, 960);
    },

    // Match-3 full-charge takeoff! Pitches up with combo!
    playMatch(combo) {
      if (!this.sfxEnabled || !this.ctx) return;
      const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5];
      const baseIdx = Math.min(Math.max(0, (combo || 1) - 1), scale.length - 3);
      const n1 = scale[baseIdx];
      const n2 = scale[baseIdx + 1];
      const n3 = scale[baseIdx + 2];
      // Bright marimba/bell triad + electric zap
      this._tone(n1, 0.00, 0.16, 'triangle', 0.18, n1 * 1.02);
      this._tone(n2, 0.06, 0.18, 'triangle', 0.18, n2 * 1.02);
      this._tone(n3, 0.12, 0.28, 'sine', 0.22, n3 * 1.04);
      this._tone(n3 * 2, 0.13, 0.20, 'sine', 0.09, n3 * 2.04);
    },

    // Rain tarp pops off!
    playReveal() {
      if (!this.sfxEnabled || !this.ctx) return;
      this._tone(380, 0, 0.07, 'sine', 0.14, 960);
      this._tone(960, 0.06, 0.09, 'triangle', 0.11, 1380);
    },

    // Power-up activation sparkle
    playPowerup() {
      this.unlock();
      if (!this.sfxEnabled || !this.ctx) return;
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        this._tone(f, i * 0.045, 0.14, 'triangle', 0.14, f * 1.03);
      });
    },

    // Danger heartbeat tick when 1 slot left
    playDanger() {
      if (!this.sfxEnabled || !this.ctx) return;
      this._tone(220, 0, 0.12, 'sawtooth', 0.06, 180);
    },

    // Victory fanfare
    playWin() {
      if (!this.sfxEnabled || !this.ctx) return;
      const melody = [
        [523.25, 0.00, 0.13],
        [659.25, 0.11, 0.13],
        [783.99, 0.22, 0.13],
        [1046.5, 0.34, 0.38],
        [783.99, 0.48, 0.14],
        [1046.5, 0.60, 0.48],
      ];
      melody.forEach(([f, t, d]) => {
        this._tone(f, t, d, 'triangle', 0.19);
        this._tone(f * 0.5, t, d, 'sine', 0.10);
      });
    },

    // Lose / dock full sad horn
    playLose() {
      if (!this.sfxEnabled || !this.ctx) return;
      this._tone(392, 0.00, 0.18, 'sawtooth', 0.08, 370);
      this._tone(349, 0.19, 0.18, 'sawtooth', 0.08, 330);
      this._tone(311, 0.38, 0.34, 'sawtooth', 0.09, 240);
    },

    // Lighthearted upbeat plucky pentatonic mini-game BGM
    startBgm() {
      if (this.bgmTimer || !this.bgmEnabled || !this.ctx) return;
      // 16-step bouncy casual groove (C major pentatonic, ~118 BPM -> ~127ms per 16th/8th)
      const lead = [
        523.25, 0, 659.25, 0, 783.99, 659.25, 587.33, 0,
        659.25, 0, 523.25, 587.33, 440.0, 0, 392.0, 0,
        523.25, 0, 783.99, 0, 880.0, 783.99, 659.25, 0,
        587.33, 659.25, 523.25, 0, 523.25, 0, 0, 0,
      ];
      const bass = [
        130.81, 0, 0, 0, 196.0, 0, 0, 0,
        164.81, 0, 0, 0, 146.83, 0, 196.0, 0,
        174.61, 0, 0, 0, 130.81, 0, 0, 0,
        146.83, 0, 196.0, 0, 130.81, 0, 196.0, 0,
      ];

      this.bgmTimer = global.setInterval(() => {
        if (!this.bgmEnabled || !this.ctx || this.ctx.state !== 'running') return;
        const idx = this.bgmStep % lead.length;
        this.bgmStep++;
        const now = this.ctx.currentTime;

        const lf = lead[idx];
        if (lf > 0) {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(lf, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.028, now + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
          osc.connect(g);
          g.connect(this.ctx.destination);
          osc.start(now);
          osc.stop(now + 0.18);
        }

        const bf = bass[idx];
        if (bf > 0) {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(bf, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.036, now + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
          osc.connect(g);
          g.connect(this.ctx.destination);
          osc.start(now);
          osc.stop(now + 0.24);
        }
      }, 175);
    },

    stopBgm() {
      if (this.bgmTimer) {
        global.clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
    },

    pauseForBackground() {
      this.stopBgm();
      if (this.ctx && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    },

    resumeFromBackground() {
      if (!this.unlocked) return;
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (this.bgmEnabled) this.startBgm();
    },

    dispose() {
      this.stopBgm();
      if (this.ctx && typeof this.ctx.close === 'function') {
        this.ctx.close().catch(() => {});
      }
      this.ctx = null;
      this.unlocked = false;
    },
  };

  AudioEngine.init();
  global.EBikeAudio = AudioEngine;
})(window);
