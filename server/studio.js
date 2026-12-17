'use strict';

/**
 * 游戏创作区 · 状态与生成服务（多游戏框架版）
 * - 逻辑层按游戏类型分桶：state.logic[gameId]，每个游戏插件自带 schema / 默认规则 / 校验
 * - 美术 / 音乐 / 特效为全局创作层：改动立即广播到所有在线客户端
 * - 生成候选 → 用户「采用」→ 替换生效（生成结果只存草稿池，采用后才写入正式配置）
 * - 正式配置持久化到 data/studio.json（未跟踪文件，代码自动更新后仍保留）
 */

const fs = require('fs');
const path = require('path');
const gen = require('./generator');
const { registry } = require('./games');

const DATA_FILE = process.env.STUDIO_FILE || path.join(__dirname, '..', 'data', 'studio.json');
const PERSIST = process.env.STUDIO_PERSIST !== '0';
const MAX_DRAFTS = 160;

const themeIds = new Set(gen.BOARD_THEMES.map((t) => t.id));
const fxSets = {
  place: new Set(gen.PLACE_FX.map((x) => x.id)),
  win: new Set(gen.WIN_FX.map((x) => x.id)),
  last: new Set(gen.LAST_MARKS.map((x) => x.id)),
  ambient: new Set(gen.AMBIENTS.map((x) => x.id)),
};
const FX_FIELDS = {
  fxPlace: ['place', fxSets.place],
  fxWin: ['win', fxSets.win],
  fxLast: ['last', fxSets.last],
  fxAmbient: ['ambient', fxSets.ambient],
};

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}
function presetById(list, id) {
  const p = list.find((x) => x.id === id);
  return p ? clone(p) : null;
}

function defaultLogicMap() {
  const out = {};
  for (const def of registry.all()) out[def.id] = clone(def.defaults);
  return out;
}
function defaultFx() {
  return { place: 'ripple', win: 'fireworks', last: 'dot', ambient: 'none' };
}
function defaultMusic() {
  return {
    bgm: gen.generateMusic('guofeng', { seed: 20261217, id: 'bgm_default' }),
    sfx: presetById(gen.SFX_PRESETS, 'preset_wood'),
    win: presetById(gen.WIN_PRESETS, 'preset_chime'),
  };
}
function defaultState() {
  return {
    revision: 1,
    updatedAt: null,
    logic: defaultLogicMap(),
    art: { boardTheme: 'classic', background: null },
    music: defaultMusic(),
    fx: defaultFx(),
  };
}

function sanitizeBgm(track) {
  if (!track || typeof track !== 'object' || !Array.isArray(track.notes) || track.notes.length === 0 || track.notes.length > 600) return null;
  return {
    id: String(track.id || 'bgm'),
    kind: 'bgm',
    style: String(track.style || ''),
    styleName: String(track.styleName || ''),
    name: String(track.name || '未命名曲目'),
    seed: Number(track.seed) || 0,
    scale: String(track.scale || ''),
    scaleName: String(track.scaleName || ''),
    bpm: Math.min(200, Math.max(30, Number(track.bpm) || 80)),
    root: Number(track.root) || 60,
    timbre: String(track.timbre || 'pluck'),
    bars: Number(track.bars) || 8,
    lengthBeats: Number(track.lengthBeats) || 32,
    notes: track.notes.slice(0, 600).map((n) => ({ b: Number(n.b) || 0, d: Number(n.d) || 0.5, m: Number(n.m) || 60, v: String(n.v || 'pluck') })),
    tags: Array.isArray(track.tags) ? track.tags.map(String) : [],
  };
}

function sanitizeSfxLike(asset, kind) {
  if (!asset || typeof asset !== 'object' || !asset.params || typeof asset.params !== 'object') return null;
  const out = {
    id: String(asset.id || kind),
    kind,
    name: String(asset.name || '未命名'),
    params: clone(asset.params),
    tags: Array.isArray(asset.tags) ? asset.tags.map(String) : [],
  };
  if (kind === 'win') {
    out.params.steps = Array.isArray(out.params.steps) ? out.params.steps.slice(0, 10).map(Number) : [];
  }
  return out;
}

function reviveLogic(raw, fallback) {
  const out = {};
  const rawLogic = raw && typeof raw === 'object' ? raw : {};
  for (const def of registry.all()) {
    let src = rawLogic[def.id];
    // 兼容旧版本（只有五子棋时的扁平 logic 结构）
    if (!src && def.id === 'gomoku' && rawLogic.size !== undefined) src = rawLogic;
    out[def.id] = def.sanitize(src && typeof src === 'object' ? src : {}, fallback[def.id]);
  }
  return out;
}

function reviveState(raw) {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  d.logic = reviveLogic(raw.logic, d.logic);
  if (raw.art && typeof raw.art === 'object') {
    if (themeIds.has(raw.art.boardTheme)) d.art.boardTheme = raw.art.boardTheme;
    const bg = raw.art.background;
    if (bg && typeof bg.svg === 'string' && bg.svg.startsWith('<svg') && bg.svg.length < 120000) {
      d.art.background = {
        id: String(bg.id || 'art'),
        kind: 'art',
        style: String(bg.style || ''),
        styleName: String(bg.styleName || ''),
        name: String(bg.name || '背景贴图'),
        seed: Number(bg.seed) || 0,
        svg: bg.svg,
      };
    }
  }
  if (raw.music && typeof raw.music === 'object') {
    const bgm = sanitizeBgm(raw.music.bgm);
    if (bgm) d.music.bgm = bgm;
    const sfx = sanitizeSfxLike(raw.music.sfx, 'sfx');
    if (sfx) d.music.sfx = sfx;
    const win = sanitizeSfxLike(raw.music.win, 'win');
    if (win) d.music.win = win;
  }
  if (raw.fx && typeof raw.fx === 'object') {
    if (fxSets.place.has(raw.fx.place)) d.fx.place = raw.fx.place;
    if (fxSets.win.has(raw.fx.win)) d.fx.win = raw.fx.win;
    if (fxSets.last.has(raw.fx.last)) d.fx.last = raw.fx.last;
    if (fxSets.ambient.has(raw.fx.ambient)) d.fx.ambient = raw.fx.ambient;
  }
  if (Number.isInteger(raw.revision) && raw.revision > 0) d.revision = raw.revision;
  d.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  return d;
}

// ---------- 运行时状态 ----------
let state = null;
let onChange = () => {};
const drafts = new Map(); // candidateId -> asset（草稿池，采用时才进入正式配置）

function save() {
  if (!PERSIST) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    console.warn(`[studio] 持久化失败（仅内存生效）：${err.message}`);
  }
}

function init(opts = {}) {
  if (typeof opts.onChange === 'function') onChange = opts.onChange;
  let raw = null;
  try {
    if (PERSIST && fs.existsSync(DATA_FILE)) raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (err) {
    console.warn(`[studio] 读取存档失败，使用默认配置：${err.message}`);
  }
  state = reviveState(raw);
  if (!raw) save();
  return publicState();
}

function publicState() {
  return clone(state);
}

/** 取某个游戏的当前逻辑配置；不传 gameId 时返回默认游戏（向后兼容） */
function getLogic(gameId) {
  const def = registry.get(gameId) || registry.defaultDef();
  const cfg = state.logic[def.id] || def.defaults;
  return { ...cfg };
}

function catalog() {
  const base = gen.catalog();
  return {
    ...base,
    defaultGame: registry.defaultDef().id,
    games: registry.list(),
    variant: 'multi-game-framework',
  };
}

function commit(change = {}) {
  state.revision += 1;
  state.updatedAt = new Date().toISOString();
  save();
  const snapshot = publicState();
  try {
    onChange(snapshot, change);
  } catch (err) {
    console.warn(`[studio] 广播失败：${err.message}`);
  }
  return snapshot;
}

/** 更新某个游戏的底层逻辑；input 中缺失字段沿用当前值 */
function setLogic(gameId, input) {
  const def = registry.get(gameId);
  if (!def) throw new Error(`未知的游戏类型：${gameId || '(空)'}`);
  state.logic[def.id] = def.sanitize(input || {}, state.logic[def.id] || def.defaults);
  return commit({ logic: def.id });
}

function generate(kind, payload = {}) {
  const k = String(kind || '');
  const opts = payload && typeof payload === 'object' ? payload : {};
  let candidates;
  if (k === 'art') candidates = gen.generateArtCandidates({ style: opts.style, prompt: opts.prompt, seed: opts.seed, count: 4 });
  else if (k === 'music') candidates = gen.generateMusicCandidates({ style: opts.style, seed: opts.seed, count: 3 });
  else if (k === 'sfx') candidates = gen.generateSfxCandidates({ seed: opts.seed, count: 4 });
  else if (k === 'win') candidates = gen.generateWinCandidates({ seed: opts.seed, count: 3 });
  else if (k === 'fx') candidates = gen.generateFxCandidates({ seed: opts.seed, count: 3 });
  else throw new Error(`未知的生成类型：${k || '(空)'}`);

  candidates.forEach((c) => drafts.set(c.id, c));
  while (drafts.size > MAX_DRAFTS) {
    const oldest = drafts.keys().next().value;
    drafts.delete(oldest);
  }
  return { kind: k, candidates: candidates.map(clone) };
}

function apply(category, id) {
  const cat = String(category || '');
  const aid = String(id || '');
  const draft = drafts.get(aid);

  if (cat === 'background') {
    if (aid === 'default' || aid === 'none') {
      state.art.background = null;
      return commit({ art: true });
    }
    if (!draft || draft.kind !== 'art') throw new Error('背景候选不存在或已过期，请重新生成');
    state.art.background = {
      id: draft.id,
      kind: 'art',
      style: draft.style,
      styleName: draft.styleName,
      name: draft.name,
      seed: draft.seed,
      svg: draft.svg,
    };
    return commit({ art: true });
  }
  if (cat === 'boardTheme') {
    if (!themeIds.has(aid)) throw new Error('未知棋盘材质');
    state.art.boardTheme = aid;
    return commit({ art: true });
  }
  if (cat === 'bgm') {
    if (!draft || draft.kind !== 'bgm') throw new Error('曲目候选不存在或已过期，请重新生成');
    state.music.bgm = sanitizeBgm(draft);
    return commit({ music: true, bgm: true });
  }
  if (cat === 'sfx' || cat === 'win') {
    const preset = (cat === 'sfx' ? gen.SFX_PRESETS : gen.WIN_PRESETS).find((p) => p.id === aid);
    const asset = draft && draft.kind === cat ? draft : preset;
    if (!asset) throw new Error(`${cat === 'sfx' ? '行动音效' : '胜利音效'}候选不存在或已过期`);
    state.music[cat] = clone(asset);
    return commit({ music: true, [cat]: true });
  }
  if (cat === 'fx') {
    if (!draft || draft.kind !== 'fx') throw new Error('特效方案不存在或已过期，请重新生成');
    state.fx = { ...draft.fx };
    return commit({ fx: true });
  }
  if (FX_FIELDS[cat]) {
    const [field, set] = FX_FIELDS[cat];
    if (!set.has(aid)) throw new Error('未知特效选项');
    state.fx[field] = aid;
    return commit({ fx: true });
  }
  throw new Error(`未知的应用类别：${cat || '(空)'}`);
}

/**
 * 重置：category = all | logic | art | background | music | fx
 * opts.game 仅对 logic 生效：重置指定游戏的逻辑；不传则重置全部游戏逻辑
 */
function reset(category = 'all', opts = {}) {
  const c = String(category || 'all');
  if (c === 'all') {
    const rev = state.revision;
    state = defaultState();
    state.revision = rev;
    return commit({ logic: '*', art: true, music: true, fx: true, bgm: true });
  }
  if (c === 'logic') {
    const gameId = opts.game ? String(opts.game) : '';
    if (gameId) {
      const def = registry.get(gameId);
      if (!def) throw new Error(`未知的游戏类型：${gameId}`);
      state.logic[def.id] = clone(def.defaults);
      return commit({ logic: def.id });
    }
    state.logic = defaultLogicMap();
    return commit({ logic: '*' });
  }
  if (c === 'art') state.art = { boardTheme: 'classic', background: null };
  else if (c === 'background') state.art.background = null;
  else if (c === 'music') state.music = defaultMusic();
  else if (c === 'fx') state.fx = defaultFx();
  else throw new Error(`未知的重置范围：${c}`);
  const change = { [c]: true };
  if (c === 'music') change.bgm = true;
  return commit(change);
}

module.exports = { init, get: publicState, getLogic, catalog, setLogic, generate, apply, reset, DATA_FILE };
