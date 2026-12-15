/* ============================================================
   晨间信号 · Morning Signal · Dual-Engine Hybrid Audio Player
   Mode 1 ("real"): Native HTML5 <audio> for pre-generated or user-imported
                    .wav/.mp3 master recordings
   Mode 2 ("demo"): Browser SpeechSynthesis with speaker-aware male/female
                    voice routing + optional subtle Web Audio studio ambient bed
   ============================================================ */

(function () {
  class StudioAmbientPad {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.timer = null;
      this.active = false;
      // Soft lo-fi warm major-9th chord tones (Hz)
      this.notes = [174.61, 220.0, 261.63, 329.63, 392.0, 440.0];
    }

    start() {
      if (this.active) return;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!this.ctx) {
          this.ctx = new AudioCtx();
          this.master = this.ctx.createGain();
          this.master.gain.value = 0.032;
          this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === "suspended") {
          this.ctx.resume();
        }
        this.active = true;
        this._pulse();
        this.timer = setInterval(() => this._pulse(), 3800);
      } catch (_) {}
    }

    _pulse() {
      if (!this.active || !this.ctx || !this.master) return;
      const now = this.ctx.currentTime;
      const freq = this.notes[Math.floor(Math.random() * this.notes.length)];

      const osc = this.ctx.createOscillator();
      const harmonic = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);
      harmonic.type = "triangle";
      harmonic.frequency.setValueAtTime(freq * 1.5, now);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(720, now);
      filter.frequency.exponentialRampToValueAtTime(200, now + 3.2);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.45, now + 0.35);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);

      osc.connect(filter);
      harmonic.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);

      osc.start(now);
      harmonic.start(now);
      osc.stop(now + 3.5);
      harmonic.stop(now + 3.5);
    }

    stop() {
      this.active = false;
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }
  }

  class SignalAudioEngine {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.episode = null;
      this.mode = "demo"; // "real" | "demo"
      this.isPlaying = false;
      this.currentTime = 0;
      this.duration = 0;
      this.playbackRate = 1;
      this.bgmEnabled = false;
      this.bgm = new StudioAmbientPad();

      this.customAudioMap = new Map();
      this.staticAudioCheck = new Map();

      this.audioEl = new Audio();
      this.audioEl.preload = "metadata";
      this._bindAudioElEvents();

      this.rafId = null;
      this.lastTickTs = 0;
      this.activeLineIdx = -1;
      this.speakingLineIdx = -1;
      this.utteranceBusy = false;
      this.utteranceToken = 0;
      this.advanceTimer = null;

      // Dual-speaker vocal tuning (deep calm male + poised cool-warm female)
      this.voices = [];
      this.voiceConfig = {
        male: { voiceURI: "", pitch: 0.84, rate: 0.94 },
        female: { voiceURI: "", pitch: 1.08, rate: 0.96 }
      };

      this._initVoices();
    }

    _initVoices() {
      const load = () => {
        if (!("speechSynthesis" in window)) return;
        const list = window.speechSynthesis.getVoices() || [];
        if (!list.length) return;
        this.voices = list;
        this._autoAssignChineseVoices();
        if (this.cb.onVoicesReady) this.cb.onVoicesReady(this.voices, this.voiceConfig);
      };
      load();
      if ("speechSynthesis" in window) {
        window.speechSynthesis.onvoiceschanged = load;
      }
    }

    _autoAssignChineseVoices() {
      const zh = this.voices.filter((v) => /zh|cmn|chinese/i.test(v.lang || v.name));
      const pool = zh.length ? zh : this.voices;
      if (!pool.length) return;

      if (!this.voiceConfig.male.voiceURI) {
        const male =
          pool.find((v) => /yunxi|yunyang|yunjian|yunze|kangkang|male|男/i.test(v.name)) ||
          pool.find((v) => /zh-CN/i.test(v.lang)) ||
          pool[0];
        if (male) this.voiceConfig.male.voiceURI = male.voiceURI;
      }

      if (!this.voiceConfig.female.voiceURI) {
        const female =
          pool.find((v) => /xiaoxiao|xiaoyi|xiaochen|huihui|yaoyao|tingting|female|女/i.test(v.name)) ||
          pool.find((v) => v.voiceURI !== this.voiceConfig.male.voiceURI) ||
          pool[0];
        if (female) this.voiceConfig.female.voiceURI = female.voiceURI;
      }
    }

    _getVoiceByURI(uri) {
      return this.voices.find((v) => v.voiceURI === uri) || null;
    }

    updateVoiceConfig(speaker, patch) {
      if (!this.voiceConfig[speaker]) return;
      Object.assign(this.voiceConfig[speaker], patch);
    }

    testVoice(speaker) {
      if (!("speechSynthesis" in window)) return;
      this.pause();
      window.speechSynthesis.cancel();
      const sampleText =
        speaker === "male"
          ? "这里是晨间信号，先看清底层逻辑和权限边界，再慢慢放大杠杆。"
          : "工具越来越便宜之后，清晰的判断力和验收标准反而变得更稀缺。";
      const cfg = this.voiceConfig[speaker];
      const u = new SpeechSynthesisUtterance(sampleText);
      const voice = this._getVoiceByURI(cfg.voiceURI);
      if (voice) u.voice = voice;
      u.lang = voice?.lang || "zh-CN";
      u.pitch = cfg.pitch;
      u.rate = cfg.rate;
      window.speechSynthesis.speak(u);
    }

    _bindAudioElEvents() {
      this.audioEl.addEventListener("loadedmetadata", () => {
        if (this.mode === "real" && Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
          this.duration = this.audioEl.duration;
          this._emitState();
        }
      });

      this.audioEl.addEventListener("timeupdate", () => {
        if (this.mode !== "real") return;
        this.currentTime = this.audioEl.currentTime || 0;
        this._syncActiveLine();
        if (this.cb.onTimeUpdate) {
          this.cb.onTimeUpdate(this.currentTime, this.duration, this.activeLineIdx);
        }
      });

      this.audioEl.addEventListener("ended", () => {
        if (this.mode !== "real") return;
        this.isPlaying = false;
        this.bgm.stop();
        this._emitState();
      });

      this.audioEl.addEventListener("error", () => {
        if (this.mode === "real") {
          this.mode = "demo";
          this.duration = this.episode ? this.episode.durationSec : 240;
          this._emitState();
          if (this.isPlaying) {
            this._startDemoLoop(true);
          }
        }
      });
    }

    async loadEpisode(episode, autoPlay = false, startAt = 0) {
      this.stopSpeech();
      this._stopDemoLoop();
      this.audioEl.pause();
      this.isPlaying = false;

      this.episode = episode;
      this.currentTime = startAt || 0;
      this.duration = episode.durationSec;
      this.activeLineIdx = this._findLineIndex(this.currentTime);
      this.speakingLineIdx = -1;

      const customUrl = this.customAudioMap.get(episode.id);
      if (customUrl) {
        this.mode = "real";
        this.audioEl.src = customUrl;
        this.audioEl.playbackRate = this.playbackRate;
        this.audioEl.currentTime = this.currentTime;
      } else {
        const hasStatic = await this._checkStaticAudio(episode.audioUrl);
        if (hasStatic) {
          this.mode = "real";
          this.audioEl.src = episode.audioUrl;
          this.audioEl.playbackRate = this.playbackRate;
          this.audioEl.currentTime = this.currentTime;
        } else {
          this.mode = "demo";
        }
      }

      this._emitState();
      if (this.cb.onTimeUpdate) {
        this.cb.onTimeUpdate(this.currentTime, this.duration, this.activeLineIdx);
      }
      if (autoPlay) {
        this.play();
      }
    }

    async _checkStaticAudio(url) {
      if (!url || window.location.protocol === "file:") return false;
      if (this.staticAudioCheck.has(url)) return this.staticAudioCheck.get(url);
      try {
        const res = await fetch(url, { method: "HEAD" });
        const ok = res.ok && (res.headers.get("content-type") || "").includes("audio");
        this.staticAudioCheck.set(url, ok);
        return ok;
      } catch (_) {
        this.staticAudioCheck.set(url, false);
        return false;
      }
    }

    attachCustomAudio(episodeId, file) {
      const old = this.customAudioMap.get(episodeId);
      if (old) URL.revokeObjectURL(old);
      const blobUrl = URL.createObjectURL(file);
      this.customAudioMap.set(episodeId, blobUrl);
      if (this.episode && this.episode.id === episodeId) {
        this.loadEpisode(this.episode, true, 0);
      }
      return blobUrl;
    }

    clearCustomAudio(episodeId) {
      const old = this.customAudioMap.get(episodeId);
      if (old) URL.revokeObjectURL(old);
      this.customAudioMap.delete(episodeId);
      if (this.episode && this.episode.id === episodeId) {
        this.loadEpisode(this.episode, false, 0);
      }
    }

    hasCustomAudio(episodeId) {
      return this.customAudioMap.has(episodeId);
    }

    play() {
      if (!this.episode) return;
      this.isPlaying = true;
      if (this.bgmEnabled) this.bgm.start();

      if (this.mode === "real") {
        this.audioEl.playbackRate = this.playbackRate;
        this.audioEl.play().catch(() => {
          this.mode = "demo";
          this._startDemoLoop(true);
          this._emitState();
        });
      } else {
        if (this.currentTime >= this.duration - 0.5) {
          this.currentTime = 0;
        }
        this._startDemoLoop(true);
      }
      this._emitState();
    }

    pause() {
      this.isPlaying = false;
      this.bgm.stop();
      if (this.mode === "real") {
        this.audioEl.pause();
      } else {
        this._stopDemoLoop();
        this.stopSpeech();
      }
      this._emitState();
    }

    toggle() {
      if (this.isPlaying) this.pause();
      else this.play();
    }

    seek(seconds, forcePlay = false) {
      if (!this.episode) return;
      const clamped = Math.max(0, Math.min(this.duration, seconds));
      this.currentTime = clamped;
      this.activeLineIdx = this._findLineIndex(clamped);

      if (this.mode === "real") {
        this.audioEl.currentTime = clamped;
      } else {
        this.stopSpeech();
        this.speakingLineIdx = -1;
        if (this.isPlaying || forcePlay) {
          this.isPlaying = true;
          if (this.bgmEnabled) this.bgm.start();
          this._startDemoLoop(true);
        }
      }

      if (forcePlay && !this.isPlaying) {
        this.play();
      } else {
        this._emitState();
        if (this.cb.onTimeUpdate) {
          this.cb.onTimeUpdate(this.currentTime, this.duration, this.activeLineIdx);
        }
      }
    }

    skip(deltaSec) {
      this.seek(this.currentTime + deltaSec);
    }

    setRate(rate) {
      this.playbackRate = rate;
      if (this.mode === "real") {
        this.audioEl.playbackRate = rate;
      }
      this._emitState();
    }

    toggleBgm() {
      this.bgmEnabled = !this.bgmEnabled;
      if (this.bgmEnabled && this.isPlaying) this.bgm.start();
      else this.bgm.stop();
      this._emitState();
      return this.bgmEnabled;
    }

    stopSpeech() {
      this.utteranceToken++;
      this.utteranceBusy = false;
      if (this.advanceTimer) {
        clearTimeout(this.advanceTimer);
        this.advanceTimer = null;
      }
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {}
      }
    }

    _findLineIndex(timeSec) {
      if (!this.episode || !this.episode.transcript.length) return -1;
      const tr = this.episode.transcript;
      let idx = 0;
      for (let i = 0; i < tr.length; i++) {
        if (timeSec >= tr[i].ts) idx = i;
        else break;
      }
      return idx;
    }

    _syncActiveLine() {
      const idx = this._findLineIndex(this.currentTime);
      if (idx !== this.activeLineIdx) {
        this.activeLineIdx = idx;
      }
    }

    _startDemoLoop(speakCurrent) {
      this._stopDemoLoop();
      this.lastTickTs = performance.now();

      if (speakCurrent) {
        const idx = this._findLineIndex(this.currentTime);
        this.activeLineIdx = idx;
        this._speakLine(idx);
      }

      const tick = (now) => {
        if (!this.isPlaying || this.mode !== "demo") return;
        const dt = Math.min(0.25, (now - this.lastTickTs) / 1000) * this.playbackRate;
        this.lastTickTs = now;

        const tr = this.episode.transcript;
        const curIdx = this.activeLineIdx;
        const nextTs = curIdx >= 0 && curIdx + 1 < tr.length ? tr[curIdx + 1].ts : this.duration;

        if (this.utteranceBusy && this.currentTime + dt >= nextTs - 0.15) {
          this.currentTime = Math.max(this.currentTime, nextTs - 0.15);
        } else {
          this.currentTime += dt;
        }

        if (this.currentTime >= this.duration) {
          this.currentTime = this.duration;
          this.isPlaying = false;
          this.bgm.stop();
          this.stopSpeech();
          if (this.cb.onTimeUpdate) {
            this.cb.onTimeUpdate(this.currentTime, this.duration, this.activeLineIdx);
          }
          this._emitState();
          return;
        }

        const newIdx = this._findLineIndex(this.currentTime);
        if (newIdx !== this.activeLineIdx) {
          this.activeLineIdx = newIdx;
          this._speakLine(newIdx);
        }

        if (this.cb.onTimeUpdate) {
          this.cb.onTimeUpdate(this.currentTime, this.duration, this.activeLineIdx);
        }
        this.rafId = requestAnimationFrame(tick);
      };

      this.rafId = requestAnimationFrame(tick);
    }

    _stopDemoLoop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _speakLine(idx) {
      if (!this.episode || idx < 0 || idx >= this.episode.transcript.length) return;
      if (!("speechSynthesis" in window)) return;

      const line = this.episode.transcript[idx];
      this.speakingLineIdx = idx;
      this.stopSpeech();

      const token = this.utteranceToken;
      const cfg = this.voiceConfig[line.speaker] || this.voiceConfig.male;
      const u = new SpeechSynthesisUtterance(line.text);
      const voice = this._getVoiceByURI(cfg.voiceURI);
      if (voice) u.voice = voice;
      u.lang = voice?.lang || "zh-CN";
      u.pitch = cfg.pitch;
      u.rate = Math.max(0.6, Math.min(2.0, cfg.rate * this.playbackRate));

      this.utteranceBusy = true;
      const startedAt = performance.now();

      u.onend = () => {
        if (token !== this.utteranceToken || !this.isPlaying || this.mode !== "demo") return;
        this.utteranceBusy = false;
        const elapsedMs = performance.now() - startedAt;
        if (elapsedMs < 600) {
          return;
        }
        const tr = this.episode.transcript;
        if (idx + 1 < tr.length) {
          const nextTs = tr[idx + 1].ts;
          this.advanceTimer = setTimeout(() => {
            if (token !== this.utteranceToken || !this.isPlaying || this.mode !== "demo") return;
            this.currentTime = nextTs;
            this.activeLineIdx = idx + 1;
            this._speakLine(idx + 1);
          }, 280);
        } else {
          this.currentTime = this.duration;
          this.isPlaying = false;
          this.bgm.stop();
          if (this.cb.onTimeUpdate) {
            this.cb.onTimeUpdate(this.currentTime, this.duration, idx);
          }
          this._emitState();
        }
      };

      u.onerror = () => {
        if (token !== this.utteranceToken) return;
        this.utteranceBusy = false;
      };

      try {
        window.speechSynthesis.speak(u);
      } catch (_) {
        this.utteranceBusy = false;
      }
    }

    _emitState() {
      if (this.cb.onStateChange) {
        this.cb.onStateChange({
          isPlaying: this.isPlaying,
          mode: this.mode,
          currentTime: this.currentTime,
          duration: this.duration,
          playbackRate: this.playbackRate,
          bgmEnabled: this.bgmEnabled,
          episode: this.episode
        });
      }
    }
  }

  window.SignalAudioEngine = SignalAudioEngine;
})();
