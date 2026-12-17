'use strict';

/**
 * 游戏创作区（前端）
 * - 渲染 logic / art / music / fx 四层控制面板
 * - 生成候选 → 试听 / 预览 → 采用替换
 * - WebAudio 合成配乐与音效、Canvas 特效覆盖层、背景贴图应用
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const toast = (msg, type) => {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
  };

  async function api(path, body) {
    const opts = body === undefined
      ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch (_) { /* 非 JSON 响应 */ }
    if (!res.ok || data.ok === false) throw new Error(data.error || `请求失败（${res.status}）`);
    return data;
  }

  let state = null;
  let catalog = null;
  let uiGame = null; // 创作区逻辑面板当前选中的游戏类型（与大厅选游戏独立）
  const cands = { art: [], bgm: [], sfx: [], win: [], fx: [] };
  let preview = null; // 本地试听：{ id, timer }
  let appliedBgmId = null;
  const listeners = { change: null, anim: null };
  const NAME_MAPS = { place: {}, win: {}, last: {}, ambient: {}, theme: {} };

  // =====================================================================
  // 音频引擎：WebAudio 实时合成（无需外部音频文件）
  // =====================================================================
  const Sound = {
    ctx: null,
    master: null,
    musicGain: null,
    sfxGain: null,
    noiseBuf: null,
    muted: localStorage.getItem('wb_music') === 'off',
    track: null,
    timer: null,
    loopStart: 0,
    idx: 0,

    ensure() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(this.ctx.destination);
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0.5;
        this.musicGain.connect(this.master);
        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.8;
        this.sfxGain.connect(this.master);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    },

    noise() {
      if (!this.noiseBuf) {
        const len = Math.max(1, Math.floor(this.ctx.sampleRate * 0.08));
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      return this.noiseBuf;
    },

    voice(freq, when, dur, type, peak, attack, dest, opts = {}) {
      if (!this.ctx) return;
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), when);
      if (opts.detune) osc.detune.setValueAtTime(opts.detune, when);
      if (opts.sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq * opts.sweepTo), when + dur);
      const end = when + Math.max(dur, attack + 0.04);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), when + attack);
      if (opts.hold) {
        g.gain.setValueAtTime(Math.max(0.0002, peak), when + Math.min(opts.hold, Math.max(attack, dur * 0.6)));
        g.gain.exponentialRampToValueAtTime(0.0008, end);
      } else {
        g.gain.exponentialRampToValueAtTime(0.0008, end);
      }
      osc.connect(g);
      g.connect(dest || this.sfxGain);
      osc.start(when);
      osc.stop(end + 0.06);
    },

    // ---------- 配乐：按音符表循环调度 ----------
    setTrack(track) {
      this.stopTrack();
      this.track = track || null;
      if (!this.track || !this.track.notes || !this.track.notes.length || this.muted) return;
      const ctx = this.ensure();
      if (!ctx) return;
      this.loopStart = ctx.currentTime + 0.2;
      this.idx = 0;
      this.timer = setInterval(() => this.tick(), 90);
      this.tick();
    },

    stopTrack() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.track = null;
    },

    tick() {
      const t = this.track;
      const ctx = this.ctx;
      if (!t || !ctx || this.muted) return;
      const beat = 60 / Math.max(30, t.bpm || 80);
      const notes = t.notes;
      const horizon = ctx.currentTime + 0.34;
      let guard = 0;
      while (guard < 24) {
        guard += 1;
        if (this.idx >= notes.length) {
          this.loopStart += (t.lengthBeats || 32) * beat;
          this.idx = 0;
        }
        const note = notes[this.idx];
        const when = this.loopStart + note.b * beat;
        if (when > horizon) break;
        if (when >= ctx.currentTime - 0.08) this.playNote(note, when, beat);
        this.idx += 1;
      }
    },

    playNote(note, when, beat) {
      const f = 440 * Math.pow(2, (note.m - 69) / 12);
      const dur = Math.max(0.15, note.d * beat);
      const v = note.v || 'pluck';
      if (v === 'pad') {
        const hold = Math.min(dur * 1.05, 7);
        this.voice(f, when, hold, 'triangle', 0.2, 0.45, this.musicGain, { hold: hold * 0.72 });
        this.voice(f * 0.5, when, hold, 'sine', 0.16, 0.5, this.musicGain, { hold: hold * 0.72 });
      } else if (v === 'bass') {
        this.voice(f, when, dur + 0.12, 'sine', 0.62, 0.02, this.musicGain);
      } else if (v === 'bell') {
        this.voice(f, when, dur * 1.8 + 0.45, 'sine', 0.46, 0.006, this.musicGain);
        this.voice(f * 2.76, when, dur * 0.9 + 0.25, 'sine', 0.1, 0.004, this.musicGain);
        this.voice(f * 2, when, dur * 1.25 + 0.3, 'sine', 0.12, 0.008, this.musicGain);
      } else if (v === 'arcade') {
        this.voice(f, when, dur * 0.85, 'square', 0.2, 0.005, this.musicGain);
      } else {
        this.voice(f, when, dur * 1.6 + 0.55, 'triangle', 0.52, 0.006, this.musicGain);
        this.voice(f * 2, when, dur * 0.75 + 0.2, 'sine', 0.11, 0.004, this.musicGain);
      }
    },

    // ---------- 音效 ----------
    sfx(asset) {
      if (!asset || !asset.params) return;
      const p = asset.params;
      if (p.timbre === 'none' || this.muted) return;
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + 0.012;

      if (Array.isArray(p.steps) && p.steps.length) {
        // 胜利音效：上行琶音
        p.steps.forEach((step, i) => {
          const f = 440 * Math.pow(2, ((p.base || 72) + step - 69) / 12);
          const when = now + i * (p.gap || 0.13);
          const d = p.decay || 0.4;
          if (p.timbre === 'bell') {
            this.voice(f, when, d * 1.8, 'sine', 0.34, 0.005);
            this.voice(f * 2.76, when, d, 'sine', 0.09, 0.004);
          } else if (p.timbre === 'square') {
            this.voice(f, when, d * 0.8, 'square', 0.15, 0.004);
          } else if (p.timbre === 'triangle') {
            this.voice(f, when, d, 'triangle', 0.3, 0.005);
          } else {
            this.voice(f, when, d, 'sine', 0.32, 0.005);
            this.voice(f * 2, when, d * 0.6, 'sine', 0.08, 0.004);
          }
        });
        return;
      }
      const type = ['sine', 'square', 'triangle', 'sawtooth'].includes(p.timbre) ? p.timbre : 'triangle';
      const f = p.freq || 600;
      const d = p.decay || 0.1;
      const sweepTo = p.sweep && p.sweep !== 1 ? p.sweep : 0;
      this.voice(f, now, d, type, type === 'square' ? 0.2 : 0.42, 0.004, this.sfxGain, { sweepTo });
      if (type === 'triangle' || type === 'sawtooth') this.voice(f * 0.5, now, d * 0.9, 'sine', 0.22, 0.003);
      if (p.noise) {
        const src = ctx.createBufferSource();
        src.buffer = this.noise();
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.18, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        src.connect(ng);
        ng.connect(this.sfxGain);
        src.start(now);
      }
    },
  };

  // =====================================================================
  // 特效覆盖层：氛围粒子（浮尘 / 萤火 / 星屑）+ 胜利特效（烟花 / 彩带 / 光环）
  // =====================================================================
  const FX = {
    canvas: null,
    ctx: null,
    parts: [],
    ambient: [],
    ambientKind: 'none',
    w: 0,
    h: 0,
    dpr: 1,

    init() {
      this.canvas = $('fxCanvas');
      if (!this.canvas) return;
      this.ctx = this.canvas.getContext('2d');
      this.resize();
      window.addEventListener('resize', () => this.resize());
      requestAnimationFrame((t) => this.loop(t));
    },

    resize() {
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = Math.floor(this.w * this.dpr);
      this.canvas.height = Math.floor(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    },

    setAmbient(kind) {
      const k = kind || 'none';
      if (k === this.ambientKind) return;
      this.ambientKind = k;
      this.ambient = [];
      if (!this.ctx || k === 'none') return;
      const count = k === 'dust' ? 26 : k === 'fireflies' ? 20 : 46;
      for (let i = 0; i < count; i += 1) this.ambient.push(this.newAmbient(k, true));
    },

    newAmbient(kind, anywhere) {
      const w = this.w || window.innerWidth;
      const h = this.h || window.innerHeight;
      if (kind === 'dust') {
        return { x: Math.random() * w, y: anywhere ? Math.random() * h : h + 12, vx: (Math.random() - 0.5) * 0.22, vy: -(0.1 + Math.random() * 0.28), r: 0.8 + Math.random() * 1.8, phase: Math.random() * 6.283, sp: 0.6 + Math.random() * 1.4 };
      }
      if (kind === 'fireflies') {
        return { x: Math.random() * w, y: anywhere ? Math.random() * h : h + 12, vx: (Math.random() - 0.5) * 0.42, vy: -(0.1 + Math.random() * 0.28), r: 1.5 + Math.random() * 2.1, phase: Math.random() * 6.283, sp: 0.9 + Math.random() * 1.6 };
      }
      return { x: Math.random() * w, y: Math.random() * h, vx: 0, vy: 0, r: 0.7 + Math.random() * 1.5, phase: Math.random() * 6.283, sp: 0.8 + Math.random() * 2.2 };
    },

    winEffect(kind) {
      if (!this.ctx || !kind || kind === 'none') return;
      const w = this.w;
      const h = this.h;
      const colors = ['#ffd166', '#ff6b6b', '#4f8cff', '#34d399', '#f472b6', '#fbbf24', '#a78bfa'];
      const now = performance.now();
      if (kind === 'fireworks') {
        for (let b = 0; b < 5; b += 1) {
          const bx = w * (0.18 + Math.random() * 0.64);
          const by = h * (0.16 + Math.random() * 0.36);
          const color = colors[b % colors.length];
          const delay = b * 170;
          for (let i = 0; i < 46; i += 1) {
            const ang = (Math.PI * 2 * i) / 46 + Math.random() * 0.12;
            const sp = 2.2 + Math.random() * 5.2;
            this.parts.push({
              type: 'dot', x: bx, y: by, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
              g: 0.055, drag: 0.982, life: 0, maxLife: 60 + Math.random() * 28,
              color: Math.random() < 0.3 ? '#fff7d6' : color, size: 1.6 + Math.random() * 2.2, born: now + delay,
            });
          }
        }
      } else if (kind === 'confetti') {
        for (let i = 0; i < 110; i += 1) {
          this.parts.push({
            type: 'confetti', x: Math.random() * w, y: -20 - Math.random() * h * 0.35,
            vx: (Math.random() - 0.5) * 1.6, vy: 1.6 + Math.random() * 2.6, g: 0.022, drag: 1,
            life: 0, maxLife: 170 + Math.random() * 60, color: colors[i % colors.length],
            size: 5 + Math.random() * 5, rot: Math.random() * 6.283, vr: (Math.random() - 0.5) * 0.26, sway: Math.random() * 6.283,
          });
        }
      } else if (kind === 'halo') {
        const board = $('board');
        const rect = board ? board.getBoundingClientRect() : null;
        const cx = rect && rect.width ? rect.left + rect.width / 2 : w / 2;
        const cy = rect && rect.height ? rect.top + rect.height / 2 : h / 2;
        for (let k = 0; k < 3; k += 1) {
          this.parts.push({
            type: 'ring', x: cx, y: cy, vx: 0, vy: 0, g: 0, drag: 1, life: 0, maxLife: 72,
            color: k === 1 ? '#ffd166' : '#4f8cff', size: 0, born: now + k * 220, ringSpeed: 7 + k * 2,
          });
        }
      }
    },

    loop(now) {
      requestAnimationFrame((t) => this.loop(t));
      const ctx = this.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, this.w, this.h);

      // 氛围粒子
      if (this.ambientKind !== 'none') {
        const amb = this.ambientKind;
        for (let i = 0; i < this.ambient.length; i += 1) {
          const p = this.ambient[i];
          if (amb === 'stars') {
            const a = 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(now * 0.001 * p.sp + p.phase));
            ctx.globalAlpha = a;
            ctx.fillStyle = i % 5 === 0 ? '#ffe9b0' : '#dbeafe';
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, 6.283);
            ctx.fill();
            continue;
          }
          p.x += p.vx;
          p.y += p.vy;
          if (amb === 'fireflies') p.x += Math.sin(now * 0.0006 + p.phase) * 0.25;
          if (p.y < -14) { p.y = this.h + 12; p.x = Math.random() * this.w; }
          if (p.x < -14) p.x = this.w + 12;
          else if (p.x > this.w + 14) p.x = -12;
          const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now * 0.001 * p.sp + p.phase));
          ctx.globalAlpha = amb === 'dust' ? tw * 0.5 : tw * 0.85;
          ctx.fillStyle = amb === 'dust' ? '#fde8c8' : '#fef08a';
          if (amb === 'fireflies') { ctx.shadowBlur = 10; ctx.shadowColor = '#fde047'; }
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, 6.283);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
      }

      // 特效粒子
      if (this.parts.length) {
        for (let i = this.parts.length - 1; i >= 0; i -= 1) {
          const p = this.parts[i];
          if (p.born && now < p.born) continue;
          p.life += 1;
          if (p.life > p.maxLife) { this.parts.splice(i, 1); continue; }
          p.x += p.vx;
          p.y += p.vy;
          p.vy += p.g || 0;
          if (p.drag && p.drag !== 1) { p.vx *= p.drag; p.vy *= p.drag; }
          const k = 1 - p.life / p.maxLife;
          if (p.type === 'dot') {
            ctx.globalAlpha = Math.max(0, k);
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * (0.5 + k * 0.8), 0, 6.283);
            ctx.fill();
          } else if (p.type === 'confetti') {
            p.rot += p.vr;
            p.x += Math.sin(now * 0.004 + p.sway) * 0.8;
            ctx.globalAlpha = Math.min(1, k * 2.2);
            ctx.fillStyle = p.color;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
            ctx.restore();
          } else if (p.type === 'ring') {
            p.size += p.ringSpeed;
            ctx.globalAlpha = Math.max(0, k) * 0.8;
            ctx.strokeStyle = p.color;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, 6.283);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }
    },
  };

  // =====================================================================
  // 状态应用
  // =====================================================================
  function buildNameMaps(cat) {
    const fill = (target, list) => { list.forEach((x) => { target[x.id] = x.name; }); };
    fill(NAME_MAPS.place, cat.placeFx);
    fill(NAME_MAPS.win, cat.winFx);
    fill(NAME_MAPS.last, cat.lastMarks);
    fill(NAME_MAPS.ambient, cat.ambients);
    fill(NAME_MAPS.theme, cat.boardThemes);
  }

  function stopPreview(silent) {
    if (preview && preview.timer) clearTimeout(preview.timer);
    const had = !!preview;
    preview = null;
    if (!silent && !Sound.muted && state && state.music && state.music.bgm) Sound.setTrack(state.music.bgm);
    if (had && catalog) renderBgmCandidates();
  }

  function applyState(next) {
    if (!next || !catalog) return;
    state = next;

    // 背景贴图
    const bgEl = $('bgArt');
    if (bgEl) {
      const bg = state.art && state.art.background;
      if (bg && bg.svg) {
        bgEl.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(bg.svg)}")`;
        bgEl.classList.add('has-art');
      } else {
        bgEl.style.backgroundImage = '';
        bgEl.classList.remove('has-art');
      }
    }

    // 配乐切换（只在曲目 id 变化时重启，避免规则/美术改动打断音乐）
    const newBgmId = state.music && state.music.bgm ? state.music.bgm.id : null;
    if (newBgmId !== appliedBgmId) {
      appliedBgmId = newBgmId;
      stopPreview(true);
      if (!Sound.muted && state.music.bgm) Sound.setTrack(state.music.bgm);
      else Sound.stopTrack();
    }

    FX.setAmbient(state.fx.ambient);

    renderAll();
    if (typeof listeners.change === 'function') {
      try { listeners.change(state); } catch (_) { /* 忽略回调异常 */ }
    }
  }

  function gameMeta(gameId) {
    const list = (catalog && catalog.games) || [];
    return list.find((g) => g.id === gameId) || null;
  }

  /** 通用规则摘要：按插件 fields 逐项取选项名拼接 */
  function summaryOf(gameId, cfg) {
    const meta = gameMeta(gameId);
    if (!meta || !cfg) return '';
    return meta.fields
      .map((f) => {
        const hit = (f.options || []).find((o) => String(o.id) === String(cfg[f.key]));
        return hit ? hit.name : '';
      })
      .filter(Boolean)
      .join(' · ');
  }

  function currentGameId() {
    const list = (catalog && catalog.games) || [];
    if (uiGame && list.some((g) => g.id === uiGame)) return uiGame;
    uiGame = (catalog && catalog.defaultGame && list.some((g) => g.id === catalog.defaultGame))
      ? catalog.defaultGame
      : (list[0] ? list[0].id : null);
    return uiGame;
  }

  // =====================================================================
  // 操作
  // =====================================================================
  async function postLogic(patch) {
    const gid = currentGameId();
    if (!gid) return;
    const cur = (state.logic && state.logic[gid]) || {};
    try {
      const data = await api('/api/studio/logic', { game: gid, ...cur, ...patch });
      applyState(data.studio);
      toast(`${gameMeta(gid)?.name || gid} 底层逻辑已生效：${summaryOf(gid, data.studio.logic[gid])}`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function postApply(category, id, okMsg) {
    try {
      const data = await api('/api/studio/apply', { category, id });
      applyState(data.studio);
      if (okMsg) toast(okMsg, 'success');
      return data.studio;
    } catch (err) { toast(err.message, 'error'); return null; }
  }

  async function postGenerate(kind, payload, btn, busyText) {
    if (btn) { btn.disabled = true; btn.dataset.old = btn.textContent; btn.textContent = busyText || '生成中…'; }
    try {
      const data = await api('/api/studio/generate', { kind, ...payload });
      return data.candidates || [];
    } catch (err) {
      toast(err.message, 'error');
      return null;
    } finally {
      if (btn) { btn.disabled = false; if (btn.dataset.old) btn.textContent = btn.dataset.old; }
    }
  }

  function setMuted(m) {
    Sound.muted = !!m;
    localStorage.setItem('wb_music', Sound.muted ? 'off' : 'on');
    updateMusicButtons();
    if (Sound.muted) {
      Sound.stopTrack();
      stopPreview(true);
    } else if (state && state.music && state.music.bgm) {
      Sound.ensure();
      Sound.setTrack(state.music.bgm);
    }
  }

  function updateMusicButtons() {
    const top = $('btnMusic');
    if (top) {
      top.textContent = Sound.muted ? '♪ 音乐 关' : '♪ 音乐 开';
      top.classList.toggle('off', Sound.muted);
    }
    const panelBtn = $('btnMusicPanel');
    if (panelBtn) panelBtn.textContent = Sound.muted ? '♪ 已静音，点此开启' : '♪ 开关配乐';
  }

  function fxSummary(fx) {
    return `落子 ${NAME_MAPS.place[fx.place] || fx.place} · 胜利 ${NAME_MAPS.win[fx.win] || fx.win} · 标记 ${NAME_MAPS.last[fx.last] || fx.last} · 氛围 ${NAME_MAPS.ambient[fx.ambient] || fx.ambient}`;
  }

  // =====================================================================
  // 渲染：各面板
  // =====================================================================
  function renderAll() {
    const rev = $('studioRev');
    if (rev) rev.textContent = `rev ${state.revision} · ${state.updatedAt ? new Date(state.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '-'}`;
    renderLogic();
    renderArt();
    renderMusic();
    renderFx();
  }

  function renderSeg(target, options, active, onPick) {
    if (!target) return;
    target.textContent = '';
    options.forEach((opt) => {
      const b = el('button', String(opt.id) === String(active) ? 'active' : '', opt.name);
      b.type = 'button';
      b.addEventListener('click', () => onPick(opt.id));
      target.appendChild(b);
    });
  }

  // ---------- 底层逻辑（按游戏类型动态渲染） ----------
  function renderLogic() {
    if (!catalog || !catalog.games || !catalog.games.length) return;
    const gid = currentGameId();
    const meta = gameMeta(gid);
    const st = (state.logic && state.logic[gid]) || {};

    // 游戏类型切换 chips
    const tabs = $('logicGameTabs');
    if (tabs) {
      tabs.textContent = '';
      catalog.games.forEach((g) => {
        const b = el('button', 'chip' + (g.id === gid ? ' active' : ''), g.name);
        b.type = 'button';
        b.title = g.desc || '';
        b.addEventListener('click', () => { uiGame = g.id; renderLogic(); });
        tabs.appendChild(b);
      });
    }
    $('logicGameMeta').textContent = `${meta.familyName} · ${meta.tagline}`;
    $('logicGameDesc').textContent = `${meta.desc} 当前规则：${summaryOf(gid, st)}`;

    // 动态字段（schema 驱动）
    const fieldsEl = $('logicFields');
    if (fieldsEl) {
      fieldsEl.textContent = '';
      meta.fields.forEach((f) => {
        const field = el('div', 'field');
        field.appendChild(el('label', '', f.label));
        const seg = el('div', 'seg');
        renderSeg(seg, f.options || [], st[f.key], (v) => postLogic({ [f.key]: Number(v) }));
        field.appendChild(seg);
        fieldsEl.appendChild(field);
      });
    }

    // 玩法预设
    const presetsEl = $('logicPresets');
    if (presetsEl) {
      presetsEl.textContent = '';
      (meta.presets || []).forEach((p) => {
        const b = el('button', 'chip', p.name);
        b.type = 'button';
        b.title = `一键套用：${p.name}`;
        b.addEventListener('click', () => postLogic({ ...p.cfg }));
        presetsEl.appendChild(b);
      });
    }

    const hint = $('logicHint');
    if (hint) hint.textContent = `${meta.name} 当前生效：${summaryOf(gid, st)}（点选即刻生效；该游戏对局中的房间保持本局规则，下一局生效）`;
  }

  // ---------- 美术资源 ----------
  function svgUrl(svg) {
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }

  function renderArt() {
    const wrap = $('boardThemes');
    if (!wrap) return;
    wrap.textContent = '';
    catalog.boardThemes.forEach((t) => {
      const b = el('button', 'swatch' + (state.art.boardTheme === t.id ? ' active' : ''));
      b.type = 'button';
      const ico = el('span', 'swatch-ico');
      ico.style.background = `repeating-linear-gradient(0deg, transparent 0 7px, ${t.line} 7px 8px), repeating-linear-gradient(90deg, transparent 0 7px, ${t.line} 7px 8px), linear-gradient(135deg, ${t.from}, ${t.to})`;
      b.append(ico, el('span', '', t.name));
      b.addEventListener('click', () => postApply('boardTheme', t.id, `棋盘材质已切换为「${t.name}」`));
      wrap.appendChild(b);
    });
    const cur = catalog.boardThemes.find((t) => t.id === state.art.boardTheme);
    $('artBoardCur').textContent = '当前：' + (cur ? cur.name : '-');
    const bg = state.art.background;
    $('artBgCur').textContent = '当前：' + (bg ? bg.name : '默认深空渐变');

    const sel = $('artStyle');
    if (sel && !sel.options.length) {
      const auto = el('option', '', '风格：随机混搭');
      auto.value = 'auto';
      sel.appendChild(auto);
      catalog.artStyles.forEach((s) => {
        const o = el('option', '', `风格：${s.name}（${s.desc}）`);
        o.value = s.id;
        sel.appendChild(o);
      });
    }
    renderArtCandidates();
  }

  function renderArtCandidates() {
    const wrap = $('artCandidates');
    if (!wrap) return;
    wrap.textContent = '';
    if (!cands.art.length) {
      wrap.appendChild(el('div', 'empty', '点「生成 4 张候选」获得内置生成服务产出的贴图：先预览缩略图，满意再点「采用」替换全站背景；也可以恢复默认。'));
      return;
    }
    cands.art.forEach((c) => {
      const applied = state.art.background && state.art.background.id === c.id;
      const card = el('div', 'cand-card' + (applied ? ' applied' : ''));
      const thumb = el('div', 'cand-thumb');
      thumb.style.backgroundImage = svgUrl(c.svg);
      const body = el('div', 'cand-body');
      const name = el('div', 'cand-name', c.name);
      name.title = c.name;
      const tags = el('div', 'cand-tags', `${c.styleName} · 程序化 SVG · 候选`);
      const acts = el('div', 'cand-actions');
      const btn = el('button', 'btn btn-primary btn-sm', applied ? '已采用' : '采用');
      btn.type = 'button';
      btn.addEventListener('click', () => postApply('background', c.id, `背景贴图已替换为「${c.name}」`));
      acts.appendChild(btn);
      body.append(name, tags, acts);
      card.append(thumb, body);
      wrap.appendChild(card);
    });
  }

  // ---------- 音乐音效 ----------
  function renderPresetChips(target, presets, currentId, category) {
    if (!target) return;
    target.textContent = '';
    presets.forEach((p) => {
      const b = el('button', 'chip' + (currentId === p.id ? ' active' : ''), '♪ ' + p.name);
      b.type = 'button';
      b.title = '点击采用并试听';
      b.addEventListener('click', async () => {
        Sound.ensure();
        const applied = await postApply(category, p.id, `${category === 'sfx' ? '行动音效' : '胜利音效'}已切换为「${p.name}」`);
        if (applied) Sound.sfx(applied.music[category]);
      });
      target.appendChild(b);
    });
  }

  function renderMusic() {
    const m = state.music;
    $('bgmCur').textContent = '当前：' + (m.bgm ? `${m.bgm.name}（${m.bgm.styleName} · ${m.bgm.bpm} BPM）` : '无');
    $('sfxCur').textContent = '当前：' + (m.sfx ? m.sfx.name : '-');
    $('winCur').textContent = '当前：' + (m.win ? m.win.name : '-');

    const sel = $('bgmStyle');
    if (sel && !sel.options.length) {
      catalog.musicStyles.forEach((s) => {
        const o = el('option', '', s.id === 'auto' ? '风格：随机' : `风格：${s.name}（${s.desc}）`);
        o.value = s.id;
        sel.appendChild(o);
      });
    }
    renderPresetChips($('sfxPresets'), catalog.sfxPresets, m.sfx ? m.sfx.id : '', 'sfx');
    renderPresetChips($('winPresets'), catalog.winPresets, m.win ? m.win.id : '', 'win');
    renderBgmCandidates();
    renderSfxCandidates();
    renderWinCandidates();
    updateMusicButtons();
  }

  function renderBgmCandidates() {
    const wrap = $('bgmCandidates');
    if (!wrap || !state) return;
    wrap.textContent = '';
    if (!cands.bgm.length) {
      wrap.appendChild(el('div', 'empty', '点「生成 3 首候选」：内置合成器按风格即兴作曲；先「▶ 试听」（本地循环 14 秒），满意再「采用」让所有玩家切换配乐。'));
      return;
    }
    cands.bgm.forEach((c) => {
      const row = el('div', 'cand-row');
      const main = el('div', 'cand-main');
      main.append(
        el('div', 'cand-name', c.name),
        el('div', 'cand-tags', `${c.styleName} · ${c.scaleName} · ${c.bpm} BPM · ${c.bars} 小节 · 约 ${Math.round((c.lengthBeats * 60) / c.bpm)} 秒循环`),
      );
      const playing = preview && preview.id === c.id;
      const pv = el('button', 'btn btn-secondary btn-sm', playing ? '■ 停止' : '▶ 试听');
      pv.type = 'button';
      pv.addEventListener('click', () => previewBgm(c));
      const applied = state.music.bgm && state.music.bgm.id === c.id;
      const use = el('button', 'btn btn-primary btn-sm', applied ? '已采用' : '采用');
      use.type = 'button';
      use.addEventListener('click', () => postApply('bgm', c.id, `配乐已切换为「${c.name}」`));
      row.append(main, pv, use);
      wrap.appendChild(row);
    });
  }

  function previewBgm(c) {
    Sound.ensure();
    if (preview && preview.id === c.id) { stopPreview(); return; }
    stopPreview(true);
    if (Sound.muted) setMuted(false);
    Sound.setTrack(c);
    preview = { id: c.id, timer: setTimeout(() => stopPreview(), 14000) };
    renderBgmCandidates();
  }

  function renderSfxCandidates() {
    const wrap = $('sfxCandidates');
    if (!wrap) return;
    wrap.textContent = '';
    if (!cands.sfx.length) return;
    cands.sfx.forEach((c) => {
      const applied = state.music.sfx && state.music.sfx.id === c.id;
      const row = el('div', 'cand-row');
      const main = el('div', 'cand-main');
      main.append(el('div', 'cand-name', c.name), el('div', 'cand-tags', (c.tags || []).join(' · ')));
      const pv = el('button', 'btn btn-secondary btn-sm', '▶ 试听');
      pv.type = 'button';
      pv.addEventListener('click', () => { Sound.ensure(); Sound.sfx(c); });
      const use = el('button', 'btn btn-primary btn-sm', applied ? '已采用' : '采用');
      use.type = 'button';
      use.addEventListener('click', async () => {
        const st = await postApply('sfx', c.id, `行动音效已切换为「${c.name}」`);
        if (st) Sound.sfx(st.music.sfx);
      });
      row.append(main, pv, use);
      wrap.appendChild(row);
    });
  }

  function renderWinCandidates() {
    const wrap = $('winCandidates');
    if (!wrap) return;
    wrap.textContent = '';
    if (!cands.win.length) return;
    cands.win.forEach((c) => {
      const applied = state.music.win && state.music.win.id === c.id;
      const row = el('div', 'cand-row');
      const main = el('div', 'cand-main');
      main.append(el('div', 'cand-name', c.name), el('div', 'cand-tags', (c.tags || []).join(' · ')));
      const pv = el('button', 'btn btn-secondary btn-sm', '▶ 试听');
      pv.type = 'button';
      pv.addEventListener('click', () => { Sound.ensure(); Sound.sfx(c); });
      const use = el('button', 'btn btn-primary btn-sm', applied ? '已采用' : '采用');
      use.type = 'button';
      use.addEventListener('click', async () => {
        const st = await postApply('win', c.id, `胜利音效已切换为「${c.name}」`);
        if (st) Sound.sfx(st.music.win);
      });
      row.append(main, pv, use);
      wrap.appendChild(row);
    });
  }

  // ---------- 特效氛围 ----------
  function renderFx() {
    const fx = state.fx;
    renderSeg($('segPlace'), catalog.placeFx, fx.place, (v) => postApply('fxPlace', v, '行动动效已更新'));
    renderSeg($('segLast'), catalog.lastMarks, fx.last, (v) => postApply('fxLast', v, '最后一手标记已更新'));
    renderSeg($('segWinFx'), catalog.winFx, fx.win, (v) => {
      postApply('fxWin', v, '胜利特效已更新').then((st) => {
        if (st && v !== 'none') {
          // 立即在本页演示一次新胜利特效
          FX.winEffect(v);
          if (st.music && st.music.win) { Sound.ensure(); Sound.sfx(st.music.win); }
        }
      });
    });
    renderSeg($('segAmbient'), catalog.ambients, fx.ambient, (v) => postApply('fxAmbient', v, '氛围粒子已更新'));
    $('fxCur').textContent = '当前：' + fxSummary(fx);
    renderFxCandidates();
  }

  function renderFxCandidates() {
    const wrap = $('fxCandidates');
    if (!wrap) return;
    wrap.textContent = '';
    if (!cands.fx.length) {
      wrap.appendChild(el('div', 'empty', '点「生成 3 套搭配方案」：把落子动效、胜利特效、最后一手标记和氛围粒子组合成协调的整套风格，一键采用。'));
      return;
    }
    cands.fx.forEach((c) => {
      const applied = state.fx.place === c.fx.place && state.fx.win === c.fx.win && state.fx.last === c.fx.last && state.fx.ambient === c.fx.ambient;
      const row = el('div', 'cand-row');
      const main = el('div', 'cand-main');
      main.append(el('div', 'cand-name', c.name), el('div', 'cand-tags', (c.tags || []).join(' · ')));
      const use = el('button', 'btn btn-primary btn-sm', applied ? '已采用' : '采用');
      use.type = 'button';
      use.addEventListener('click', async () => {
        const st = await postApply('fx', c.id, `已采用特效方案「${c.name}」`);
        if (st && st.fx.win !== 'none') {
          FX.winEffect(st.fx.win);
          if (st.music && st.music.win) { Sound.ensure(); Sound.sfx(st.music.win); }
        }
      });
      row.append(main, use);
      wrap.appendChild(row);
    });
  }

  // =====================================================================
  // 静态事件绑定
  // =====================================================================
  let bound = false;
  function bindStatic() {
    if (bound) return;
    bound = true;

    // 标签页切换
    document.querySelectorAll('.studio-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.studio-tab').forEach((b) => b.classList.toggle('active', b === btn));
        const tab = btn.dataset.tab;
        document.querySelectorAll('.studio-panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'panel-' + tab));
      });
    });

    // 配乐开关
    const toggleMusic = () => { Sound.ensure(); setMuted(!Sound.muted); };
    $('btnMusic')?.addEventListener('click', toggleMusic);
    $('btnMusicPanel')?.addEventListener('click', toggleMusic);

    // 美术：生成 / 恢复默认
    const btnArt = $('btnGenArt');
    btnArt?.addEventListener('click', async () => {
      const list = await postGenerate('art', {
        style: $('artStyle') ? $('artStyle').value : 'auto',
        prompt: $('artPrompt') ? $('artPrompt').value.trim() : '',
      }, btnArt, '生成中…');
      if (!list) return;
      cands.art = list;
      renderArtCandidates();
      toast(`已生成 ${list.length} 张背景候选，预览后点「采用」替换`, 'success');
    });
    $('btnResetBg')?.addEventListener('click', () => postApply('background', 'default', '已恢复默认深空背景'));

    // 音乐：生成 BGM / 落子音效 / 胜利音效
    const btnBgm = $('btnGenBgm');
    btnBgm?.addEventListener('click', async () => {
      const list = await postGenerate('music', { style: $('bgmStyle') ? $('bgmStyle').value : 'auto' }, btnBgm, '作曲中…');
      if (!list) return;
      stopPreview(true);
      cands.bgm = list;
      renderBgmCandidates();
      toast(`已生成 ${list.length} 首候选曲目，点「试听」后再采用`, 'success');
    });
    const btnSfx = $('btnGenSfx');
    btnSfx?.addEventListener('click', async () => {
      const list = await postGenerate('sfx', {}, btnSfx, '合成中…');
      if (!list) return;
      cands.sfx = list;
      renderSfxCandidates();
      toast(`已合成 ${list.length} 种行动音效候选，可试听后采用`, 'success');
    });
    const btnWin = $('btnGenWin');
    btnWin?.addEventListener('click', async () => {
      const list = await postGenerate('win', {}, btnWin, '合成中…');
      if (!list) return;
      cands.win = list;
      renderWinCandidates();
      toast(`已合成 ${list.length} 种胜利音效候选，可试听后采用`, 'success');
    });

    // 特效：整套生成
    const btnFx = $('btnGenFx');
    btnFx?.addEventListener('click', async () => {
      const list = await postGenerate('fx', {}, btnFx, '搭配中…');
      if (!list) return;
      cands.fx = list;
      renderFxCandidates();
      toast(`已生成 ${list.length} 套特效搭配方案`, 'success');
    });

    // 重置全部
    $('btnStudioReset')?.addEventListener('click', async () => {
      if (!confirm('将底层逻辑、美术、音乐音效、特效全部重置为默认配置？\n（所有在线玩家的页面会同步变化）')) return;
      try {
        const data = await api('/api/studio/reset', { category: 'all' });
        applyState(data.studio);
        toast('已重置全部创作配置', 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  // =====================================================================
  // 初始化与对外接口
  // =====================================================================
  async function init() {
    FX.init();
    bindStatic();
    // 支持 ?tab=art|music|fx|logic 直接定位到创作区对应分页
    const wantTab = new URLSearchParams(location.search).get('tab');
    if (wantTab) {
      const tabBtn = document.querySelector(`.studio-tab[data-tab="${wantTab}"]`);
      if (tabBtn) tabBtn.click();
    }
    const data = await api('/api/studio');
    catalog = data.catalog;
    buildNameMaps(catalog);
    const saved = localStorage.getItem('wb_game');
    const games = (catalog && catalog.games) || [];
    uiGame = saved && games.some((g) => g.id === saved) ? saved : (catalog.defaultGame || (games[0] && games[0].id) || null);
    state = null;
    appliedBgmId = null;
    applyState(data.studio);

    // 浏览器自动播放策略：首次交互后确保音频上下文已恢复
    document.addEventListener('pointerdown', () => {
      Sound.ensure();
      if (!Sound.muted && state && state.music && state.music.bgm && !Sound.track) Sound.setTrack(state.music.bgm);
    }, { passive: true });
  }

  window.Studio = {
    init,
    applyState,
    bindSocket(socket) {
      if (!socket) return;
      socket.on('studio-update', (st) => applyState(st));
    },
    toggleMusic() { Sound.ensure(); setMuted(!Sound.muted); },
    getState: () => state,
    getCatalog: () => catalog,
    gameCfg(gameId) {
      return state && state.logic && gameId ? state.logic[gameId] || null : null;
    },
    summaryOf,
    boardPalette() {
      const list = (catalog && catalog.boardThemes) || [];
      const found = list.find((t) => state && state.art && t.id === state.art.boardTheme);
      return found || list[0] || { from: '#ecc36d', to: '#cf9a35', line: 'rgba(80,50,10,.55)', star: 'rgba(70,40,5,.78)', markOnBlack: '#ffffff', markOnWhite: '#e74c3c' };
    },
    placeAnim: null,
    triggerPlace(lastMove) {
      if (!state || !lastMove) return;
      this.placeAnim = { x: lastMove.x, y: lastMove.y, color: lastMove.color, ts: performance.now() };
      if (state.fx.place !== 'none') {
        if (typeof listeners.anim === 'function') listeners.anim(600);
      }
      Sound.ensure();
      Sound.sfx(state.music.sfx);
    },
    triggerWin(won) {
      if (!state) return;
      FX.winEffect(state.fx.win);
      if (won !== false) {
        Sound.ensure();
        Sound.sfx(state.music.win);
      }
    },
    onStateChange(fn) { listeners.change = fn; },
    onAnim(fn) { listeners.anim = fn; },
  };
})();
