'use strict';

/**
 * 游戏创作区 · 资源生成器
 * 美术贴图（程序化 SVG）、背景音乐（生成式编曲描述）、落子/胜利音效、特效搭配方案
 * 全部本地确定性生成（seeded PRNG），不依赖外部素材与密钥；同 seed 可复现。
 */

const W = 1600;
const H = 1000;

// ---------- 基础工具 ----------
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function mulberry32(a) {
  let x = a >>> 0;
  return function next() {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.min(arr.length - 1, Math.floor(r() * arr.length))];
const n1 = (v) => Math.round(v * 10) / 10;
const n2 = (v) => Math.round(v * 100) / 100;
let nonce = 0;
const uid = (prefix, seed) => `${prefix}_${(seed >>> 0).toString(36)}${(nonce += 1).toString(36)}`;

// ---------- 目录（前端据此渲染选项） ----------
const BOARD_THEMES = [
  { id: 'classic', name: '原木', from: '#ecc36d', to: '#cf9a35', line: 'rgba(80,50,10,.55)', star: 'rgba(70,40,5,.78)', markOnBlack: '#ffffff', markOnWhite: '#e74c3c' },
  { id: 'ink', name: '墨玉', from: '#4d566b', to: '#232838', line: 'rgba(215,225,245,.32)', star: 'rgba(230,238,250,.72)', markOnBlack: '#ffd166', markOnWhite: '#ff6b6b' },
  { id: 'jade', name: '青瓷', from: '#e3f2ea', to: '#b4d9c8', line: 'rgba(22,78,64,.42)', star: 'rgba(16,66,54,.7)', markOnBlack: '#f8fafc', markOnWhite: '#dc2626' },
  { id: 'twilight', name: '暮紫', from: '#7764b8', to: '#3d2f72', line: 'rgba(235,225,255,.34)', star: 'rgba(244,236,255,.75)', markOnBlack: '#ffe08a', markOnWhite: '#ff7b8a' },
];

const PLACE_FX = [
  { id: 'ripple', name: '涟漪' },
  { id: 'pop', name: '弹跳' },
  { id: 'spark', name: '星屑' },
  { id: 'none', name: '无' },
];
const WIN_FX = [
  { id: 'fireworks', name: '粒子烟花' },
  { id: 'confetti', name: '彩带雨' },
  { id: 'halo', name: '光环扩散' },
  { id: 'none', name: '无' },
];
const LAST_MARKS = [
  { id: 'dot', name: '朱砂点' },
  { id: 'ring', name: '呼吸环' },
  { id: 'none', name: '无' },
];
const AMBIENTS = [
  { id: 'none', name: '无' },
  { id: 'dust', name: '浮尘' },
  { id: 'fireflies', name: '萤火' },
  { id: 'stars', name: '星屑' },
];

const ART_STYLES = [
  { id: 'ink', name: '水墨', desc: '宣纸、远山与朱砂日' },
  { id: 'aurora', name: '极光', desc: '夜幕下的青绿光带' },
  { id: 'star', name: '星河', desc: '星云与漫天星点' },
  { id: 'wood', name: '木纹', desc: '深色木材与流动纹理' },
  { id: 'cyber', name: '赛博', desc: '霓虹网格与落日' },
  { id: 'forest', name: '林间', desc: '晨雾、树影与流萤' },
  { id: 'ember', name: '熔岩', desc: '暗夜里的赤橙火光' },
  { id: 'paper', name: '宣纸', desc: '素雅纸纹与墨竹' },
];

const MUSIC_STYLES = [
  { id: 'auto', name: '随机', desc: '从全部风格中随机' },
  { id: 'guofeng', name: '国风', desc: '五声音阶 · 拨弦', scales: ['gong', 'yu'], bpm: [66, 86], timbre: 'pluck', root: [55, 62], pad: true },
  { id: 'zen', name: '空灵', desc: '慢板 · 钟磬', scales: ['gong', 'hirajoshi'], bpm: [48, 60], timbre: 'bell', root: [57, 64], pad: true },
  { id: 'arcade', name: '街机', desc: '小调 · 方波', scales: ['minor'], bpm: [100, 124], timbre: 'arcade', root: [57, 64], pad: false },
  { id: 'lullaby', name: '摇篮', desc: '大调 · 八音盒', scales: ['major'], bpm: [68, 84], timbre: 'bell', root: [60, 67], pad: true },
  { id: 'lofi', name: '漫游', desc: '中速 · 柔和拨弦', scales: ['major', 'minor'], bpm: [78, 92], timbre: 'pluck', root: [57, 64], pad: true },
];
const SCALES = {
  gong: [0, 2, 4, 7, 9],
  yu: [0, 3, 5, 7, 10],
  hirajoshi: [0, 2, 3, 7, 8],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};
const SCALE_NAMES = { gong: '五声宫调', yu: '五声羽调', hirajoshi: '平调子', major: '大调', minor: '小调' };
const MUSIC_WORDS_A = ['松风', '月下', '寒江', '山居', '竹影', '秋水', '云起', '听泉', '流萤', '夜航', '星河', '落花'];
const MUSIC_WORDS_B = ['清商', '慢板', '入梦', '流徵', '引', '行', '吟', '序', '小令', '夜曲'];

const SFX_PRESETS = [
  { id: 'preset_wood', kind: 'sfx', name: '木鱼', params: { timbre: 'triangle', freq: 640, decay: 0.09, sweep: 0.55, noise: true } },
  { id: 'preset_jade', kind: 'sfx', name: '玉石', params: { timbre: 'sine', freq: 1180, decay: 0.3, sweep: 1, noise: false } },
  { id: 'preset_drop', kind: 'sfx', name: '水滴', params: { timbre: 'sine', freq: 430, decay: 0.16, sweep: 2.3, noise: false } },
  { id: 'preset_arcade', kind: 'sfx', name: '街机', params: { timbre: 'square', freq: 540, decay: 0.07, sweep: 1.6, noise: false } },
  { id: 'preset_none', kind: 'sfx', name: '静音', params: { timbre: 'none', freq: 0, decay: 0, sweep: 1, noise: false } },
];
const WIN_PRESETS = [
  { id: 'preset_chime', kind: 'win', name: '清音琶音', params: { timbre: 'sine', base: 72, steps: [0, 4, 7, 12], gap: 0.13, decay: 0.42 } },
  { id: 'preset_bell', kind: 'win', name: '编钟', params: { timbre: 'bell', base: 64, steps: [0, 7, 12, 16], gap: 0.18, decay: 0.7 } },
  { id: 'preset_fanfare', kind: 'win', name: '通关号角', params: { timbre: 'square', base: 72, steps: [0, 4, 7, 12, 16], gap: 0.1, decay: 0.2 } },
  { id: 'preset_none', kind: 'win', name: '静音', params: { timbre: 'none', base: 0, steps: [], gap: 0, decay: 0 } },
];

const FX_STYLES = [
  { name: '柔光', place: 'ripple', win: 'halo', last: 'ring', ambient: 'dust' },
  { name: '国风', place: 'ripple', win: 'fireworks', last: 'dot', ambient: 'fireflies' },
  { name: '街机', place: 'pop', win: 'confetti', last: 'dot', ambient: 'stars' },
  { name: '极简', place: 'none', win: 'halo', last: 'none', ambient: 'none' },
  { name: '星夜', place: 'spark', win: 'fireworks', last: 'ring', ambient: 'stars' },
  { name: '派对', place: 'pop', win: 'confetti', last: 'ring', ambient: 'fireflies' },
];

// ---------- 美术：程序化 SVG 壁纸 ----------
const ART_WORDS = {
  ink: ['远山', '听松', '烟雨', '孤舟', '云岭', '寒汀', '溪亭'],
  aurora: ['极夜', '流光', '青幕', '北境', '星澜', '霜河'],
  star: ['星河', '夜航', '银汉', '深空', '天穹', '月汐'],
  wood: ['檀纹', '年轮', '秋木', '沉木', '古樟'],
  cyber: ['霓虹', '夜城', '电幻', '赛博', '脉冲'],
  forest: ['林间', '晨雾', '松影', '萤谷', '翠微'],
  ember: ['熔岩', '炉心', '赤焰', '余烬', '地火'],
  paper: ['宣纸', '墨竹', '素笺', '清供', '留白'],
};

function artInk(r) {
  const paper = pick(r, ['#f4efe3', '#efe9da', '#f6f1e7']);
  const sun = pick(r, ['#c0392b', '#b03a2e', '#d35400']);
  let body = `<rect width="${W}" height="${H}" fill="url(#paper)"/>`;
  const sx = n1(W * (0.62 + r() * 0.22));
  const sy = n1(H * (0.2 + r() * 0.12));
  const sr = n1(62 + r() * 44);
  body += `<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${sun}" opacity="0.82"/>`;
  for (let layer = 0; layer < 4; layer += 1) {
    const baseY = H * (0.58 + layer * 0.11);
    const amp = 150 - layer * 26;
    let d = `M0,${n1(baseY)}`;
    for (let i = 0; i < 8; i += 1) {
      const x1 = i * 200 + 100;
      const y1 = baseY - (r() * amp + 20);
      const x2 = (i + 1) * 200;
      const y2 = baseY - r() * amp * 0.55 - layer * 12;
      d += ` Q${x1},${n1(y1)} ${x2},${n1(y2)}`;
    }
    d += ` L${W},${H} L0,${H} Z`;
    body += `<path d="${d}" fill="#1b1e24" opacity="${n2(0.07 + layer * 0.055)}"/>`;
  }
  for (let i = 0; i < 7; i += 1) {
    const cx = r() * W;
    const cy = H * (0.45 + r() * 0.55);
    const rad = 70 + r() * 200;
    body += `<circle cx="${n1(cx)}" cy="${n1(cy)}" r="${n1(rad)}" fill="#1d2026" opacity="${n2(0.04 + r() * 0.1)}" filter="url(#soft)"/>`;
  }
  for (let i = 0; i < 6; i += 1) {
    const x0 = W * (0.03 + r() * 0.9);
    const sw = 2 + r() * 3.5;
    const topX = x0 + (r() - 0.5) * 180;
    const topY = H * (0.08 + r() * 0.35);
    body += `<path d="M${n1(x0)},${H + 40} Q${n1((x0 + topX) / 2 + (r() - 0.5) * 120)},${n1(H * 0.5)} ${n1(topX)},${n1(topY)}" fill="none" stroke="#262a30" stroke-width="${n1(sw)}" opacity="${n2(0.18 + r() * 0.25)}" stroke-linecap="round"/>`;
    for (let j = 0; j < 4; j += 1) {
      const lx = topX + (r() - 0.5) * 120;
      const ly = topY + r() * 150;
      const rot = r() * 180;
      body += `<ellipse cx="${n1(lx)}" cy="${n1(ly)}" rx="${n1(22 + r() * 24)}" ry="${n1(5 + r() * 3)}" fill="#262a30" opacity="${n2(0.25 + r() * 0.3)}" transform="rotate(${n1(rot)} ${n1(lx)} ${n1(ly)})"/>`;
    }
  }
  const sealChar = pick(r, ['弈', '和', '静', '禅', '趣']);
  body += `<g opacity="0.9"><rect x="${W - 150}" y="${H - 150}" width="74" height="74" rx="8" fill="#b83227"/><text x="${W - 113}" y="${H - 98}" font-size="44" text-anchor="middle" fill="#f7f1e6" font-family="serif" font-weight="700">${sealChar}</text></g>`;
  const defs = `<defs><linearGradient id="paper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${paper}"/><stop offset="1" stop-color="#e0d6c2"/></linearGradient><filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter></defs>`;
  return { defs, body };
}

function artAurora(r) {
  const defs = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#02070f"/><stop offset="0.55" stop-color="#071b2c"/><stop offset="1" stop-color="#0b2536"/></linearGradient><linearGradient id="au1" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#34d399" stop-opacity="0"/><stop offset="0.35" stop-color="#34d399"/><stop offset="0.7" stop-color="#22d3ee"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></linearGradient><linearGradient id="au2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22d3ee" stop-opacity="0"/><stop offset="0.4" stop-color="#22d3ee"/><stop offset="0.75" stop-color="#a78bfa"/><stop offset="1" stop-color="#a78bfa" stop-opacity="0"/></linearGradient><linearGradient id="au3" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a7f3d0" stop-opacity="0"/><stop offset="0.5" stop-color="#6ee7b7"/><stop offset="1" stop-color="#818cf8" stop-opacity="0"/></linearGradient><filter id="blur" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="28"/></filter></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  for (let i = 0; i < 90; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * H * 0.75)}" r="${n2(0.5 + r() * 1.5)}" fill="#e0f2fe" opacity="${n2(0.25 + r() * 0.6)}"/>`;
  for (let i = 0; i < 5; i += 1) {
    const y0 = H * (0.12 + i * 0.09 + r() * 0.05);
    const d = `M-120,${n1(y0)} C${n1(W * 0.22)},${n1(y0 - 140 - r() * 130)} ${n1(W * 0.5)},${n1(y0 + 150 + r() * 60)} ${n1(W * 0.74)},${n1(y0 - 60 - r() * 80)} S${W + 80},${n1(y0 - 20 + r() * 60)} ${W + 140},${n1(y0 - 60)}`;
    body += `<path d="${d}" fill="none" stroke="url(#au${(i % 3) + 1})" stroke-width="${n1(90 + r() * 120)}" stroke-linecap="round" opacity="${n2(0.3 + r() * 0.3)}" filter="url(#blur)"/>`;
  }
  body += `<path d="M0,${n1(H * 0.82)} Q${W * 0.15},${n1(H * 0.72)} ${W * 0.3},${n1(H * 0.82)} T${W * 0.62},${n1(H * 0.8)} T${W},${n1(H * 0.84)} L${W},${H} L0,${H} Z" fill="#020a12" opacity="0.9"/>`;
  body += `<path d="M0,${n1(H * 0.9)} Q${W * 0.2},${n1(H * 0.82)} ${W * 0.45},${n1(H * 0.9)} T${W},${n1(H * 0.88)} L${W},${H} L0,${H} Z" fill="#01060c"/>`;
  return { defs, body };
}

function artStar(r) {
  const defs = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#040714"/><stop offset="0.55" stop-color="#120d33"/><stop offset="1" stop-color="#1e1247"/></linearGradient><filter id="blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="55"/></filter><radialGradient id="core" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="0.4" stop-color="#c4b5fd" stop-opacity="0.5"/><stop offset="1" stop-color="#7c3aed" stop-opacity="0"/></radialGradient></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  body += `<g transform="rotate(-18 ${W / 2} ${H / 2})"><rect x="-200" y="${n1(H * 0.42)}" width="${W + 400}" height="220" fill="url(#core)" opacity="0.35" filter="url(#blur)"/></g>`;
  for (let i = 0; i < 7; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * H)}" r="${n1(120 + r() * 220)}" fill="${pick(r, ['#7c3aed', '#ec4899', '#38bdf8', '#6366f1'])}" opacity="${n2(0.1 + r() * 0.16)}" filter="url(#blur)"/>`;
  for (let i = 0; i < 180; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * H)}" r="${n2(0.4 + r() * 1.9)}" fill="#ffffff" opacity="${n2(0.3 + r() * 0.7)}"/>`;
  for (let i = 0; i < 9; i += 1) {
    const x = 80 + r() * (W - 160);
    const y = 60 + r() * (H - 200);
    const s = 7 + r() * 9;
    body += `<path d="M${n1(x)},${n1(y - s)} L${n1(x + s * 0.18)},${n1(y - s * 0.18)} L${n1(x + s)},${n1(y)} L${n1(x + s * 0.18)},${n1(y + s * 0.18)} L${n1(x)},${n1(y + s)} L${n1(x - s * 0.18)},${n1(y + s * 0.18)} L${n1(x - s)},${n1(y)} L${n1(x - s * 0.18)},${n1(y - s * 0.18)} Z" fill="#ffffff" opacity="${n2(0.75 + r() * 0.25)}"/>`;
  }
  const mx = W * (0.15 + r() * 0.4);
  const my = H * (0.1 + r() * 0.2);
  body += `<line x1="${n1(mx)}" y1="${n1(my)}" x2="${n1(mx + 150)}" y2="${n1(my + 70)}" stroke="#ffffff" stroke-width="2" opacity="0.7" stroke-linecap="round"/>`;
  return { defs, body };
}

function artWood(r) {
  const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b2d16"/><stop offset="0.5" stop-color="#2e1a0c"/><stop offset="1" stop-color="#170b04"/></linearGradient><radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.6"/></radialGradient></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  for (let i = 0; i < 42; i += 1) {
    const y0 = r() * H;
    const amp = 14 + r() * 46;
    const ph = r() * 1000;
    let d = `M-60,${n1(y0)}`;
    for (let x = 0; x <= W + 160; x += 160) {
      d += ` C${n1(x + 40)},${n1(y0 + Math.sin((x + ph) / 140) * amp)} ${n1(x + 120)},${n1(y0 + Math.cos((x + ph) / 160) * amp)} ${n1(x + 160)},${n1(y0 + Math.sin((x + ph) / 200) * amp * 0.6)}`;
    }
    const light = r() > 0.45;
    body += `<path d="${d}" fill="none" stroke="${light ? '#d69a5c' : '#120803'}" stroke-width="${n1(1 + r() * 5)}" opacity="${n2(light ? 0.07 + r() * 0.14 : 0.25 + r() * 0.3)}"/>`;
  }
  for (let i = 0; i < 3; i += 1) {
    const cx = W * (0.15 + r() * 0.7);
    const cy = H * (0.15 + r() * 0.7);
    for (let k = 1; k <= 4; k += 1) body += `<ellipse cx="${n1(cx)}" cy="${n1(cy)}" rx="${n1(k * 16 + r() * 8)}" ry="${n1(k * 7 + r() * 4)}" fill="none" stroke="#150a04" stroke-width="2" opacity="0.35"/>`;
  }
  body += `<rect width="${W}" height="${H}" fill="url(#vig)"/>`;
  return { defs, body };
}

function artCyber(r) {
  const horiz = H * 0.6;
  const defs = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05040f"/><stop offset="0.55" stop-color="#150726"/><stop offset="1" stop-color="#22092f"/></linearGradient><linearGradient id="sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset="0.5" stop-color="#ff4d8d"/><stop offset="1" stop-color="#7b2ff7"/></linearGradient><linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a0a2e"/><stop offset="1" stop-color="#05030c"/></linearGradient></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  for (let i = 0; i < 70; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * horiz * 0.9)}" r="${n2(0.5 + r() * 1.4)}" fill="#f5d0fe" opacity="${n2(0.25 + r() * 0.5)}"/>`;
  const sx = W * (0.42 + r() * 0.16);
  const sr = 150 + r() * 50;
  const sy = horiz - 40;
  body += `<circle cx="${n1(sx)}" cy="${n1(sy)}" r="${n1(sr)}" fill="url(#sun)" opacity="0.92"/>`;
  for (let i = 0; i < 6; i += 1) {
    const y = sy + sr * 0.12 + i * sr * 0.15;
    body += `<rect x="${n1(sx - sr)}" y="${n1(y)}" width="${n1(sr * 2)}" height="${n1(6 + i * 2.4)}" fill="#150726" opacity="0.9"/>`;
  }
  body += `<rect x="0" y="${n1(horiz)}" width="${W}" height="${n1(H - horiz)}" fill="url(#floor)"/>`;
  let bx = 0;
  while (bx < W) {
    const bw = 40 + r() * 90;
    const bh = 40 + r() * 150;
    body += `<rect x="${n1(bx)}" y="${n1(horiz - bh)}" width="${n1(bw)}" height="${n1(bh)}" fill="#0b0618"/>`;
    for (let k = 0; k < 6; k += 1) {
      if (r() > 0.5) body += `<rect x="${n1(bx + 8 + r() * Math.max(1, bw - 20))}" y="${n1(horiz - bh + 10 + r() * Math.max(1, bh - 24))}" width="6" height="4" fill="#22d3ee" opacity="${n2(0.3 + r() * 0.5)}"/>`;
    }
    bx += bw + 6;
  }
  for (let k = -14; k <= 14; k += 1) body += `<line x1="${n1(W / 2 + k * 22)}" y1="${n1(horiz)}" x2="${n1(W / 2 + k * 230)}" y2="${H}" stroke="#22d3ee" stroke-width="${k === 0 ? 3 : 2}" opacity="${n2(0.2 + r() * 0.2)}"/>`;
  for (let i = 1; i <= 12; i += 1) {
    const y = horiz + (H - horiz) * Math.pow(i / 12, 2.1);
    body += `<line x1="0" y1="${n1(y)}" x2="${W}" y2="${n1(y)}" stroke="#f472b6" stroke-width="${n1(1 + i * 0.18)}" opacity="${n2(0.22 + i * 0.025)}"/>`;
  }
  body += `<line x1="0" y1="${n1(horiz)}" x2="${W}" y2="${n1(horiz)}" stroke="#f0abfc" stroke-width="4" opacity="0.8"/>`;
  return { defs, body };
}

function artForest(r) {
  const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03120d"/><stop offset="0.55" stop-color="#0a2a1e"/><stop offset="1" stop-color="#0e3a29"/></linearGradient><linearGradient id="ray" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d1fae5" stop-opacity="0.7"/><stop offset="1" stop-color="#d1fae5" stop-opacity="0"/></linearGradient><linearGradient id="fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a7f3d0" stop-opacity="0"/><stop offset="1" stop-color="#a7f3d0" stop-opacity="0.22"/></linearGradient><filter id="blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="16"/></filter></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  const ox = W * (0.15 + r() * 0.2);
  for (let i = 0; i < 5; i += 1) {
    const x1 = ox + i * 90 + r() * 40;
    const spread = 200 + r() * 260;
    const bottom = W * (0.3 + i * 0.14);
    body += `<polygon points="${n1(x1)},-20 ${n1(x1 + 40)},-20 ${n1(bottom + spread)},${H} ${n1(bottom - spread * 0.4)},${H}" fill="url(#ray)" opacity="${n2(0.08 + r() * 0.1)}" filter="url(#blur)"/>`;
  }
  for (let i = 0; i < 24; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * H)}" r="${n1(20 + r() * 95)}" fill="${pick(r, ['#34d399', '#a7f3d0', '#fbbf24', '#6ee7b7'])}" opacity="${n2(0.05 + r() * 0.14)}" filter="url(#blur)"/>`;
  for (let i = 0; i < 9; i += 1) {
    const tx = r() * W;
    const tw = 10 + r() * 22;
    const top = H * (0.15 + r() * 0.25);
    body += `<rect x="${n1(tx)}" y="${n1(top)}" width="${n1(tw)}" height="${n1(H - top)}" fill="#03100b" opacity="0.88"/>`;
  }
  for (let i = 0; i < 16; i += 1) body += `<ellipse cx="${n1(r() * W)}" cy="${n1(r() * H * 0.3)}" rx="${n1(120 + r() * 180)}" ry="${n1(60 + r() * 80)}" fill="#03100b" opacity="0.8" filter="url(#blur)"/>`;
  for (let i = 0; i < 46; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(H * 0.3 + r() * H * 0.65)}" r="${n2(1.2 + r() * 2.4)}" fill="#fef08a" opacity="${n2(0.45 + r() * 0.5)}"/>`;
  body += `<rect x="0" y="${n1(H * 0.6)}" width="${W}" height="${n1(H * 0.4)}" fill="url(#fog)"/>`;
  return { defs, body };
}

function artEmber(r) {
  const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#120302"/><stop offset="0.55" stop-color="#2a0804"/><stop offset="1" stop-color="#4a1206"/></linearGradient><filter id="blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="42"/></filter></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  for (let i = 0; i < 9; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(H * (0.55 + r() * 0.5))}" r="${n1(120 + r() * 210)}" fill="${pick(r, ['#ff7a18', '#ff3d00', '#ffb703', '#e63946'])}" opacity="${n2(0.2 + r() * 0.25)}" filter="url(#blur)"/>`;
  let d = `M0,${n1(H * 0.78)}`;
  for (let i = 0; i < 8; i += 1) d += ` L${n1(i * 220 + 110)},${n1(H * (0.62 + r() * 0.16))} L${n1((i + 1) * 220)},${n1(H * (0.72 + r() * 0.1))}`;
  body += `<path d="${d} L${W},${H} L0,${H} Z" fill="#0a0202"/>`;
  for (let i = 0; i < 8; i += 1) {
    let x = r() * W;
    let y = H * (0.8 + r() * 0.18);
    let p = `M${n1(x)},${n1(y)}`;
    for (let k = 0; k < 5; k += 1) {
      x += (r() - 0.5) * 220;
      y += (r() - 0.3) * 40;
      p += ` L${n1(x)},${n1(Math.min(H, y))}`;
    }
    body += `<path d="${p}" fill="none" stroke="${pick(r, ['#ffb703', '#ff7a18', '#ffd166'])}" stroke-width="${n1(2 + r() * 3)}" opacity="${n2(0.45 + r() * 0.35)}" stroke-linecap="round"/>`;
  }
  for (let i = 0; i < 70; i += 1) body += `<circle cx="${n1(r() * W)}" cy="${n1(r() * H)}" r="${n2(0.8 + r() * 2.2)}" fill="${pick(r, ['#ffd166', '#ff7a18', '#ffe8b0'])}" opacity="${n2(0.35 + r() * 0.6)}"/>`;
  return { defs, body };
}

function artPaper(r) {
  const bg = pick(r, ['#f5efe1', '#f2ead8', '#f7f2e6']);
  const defs = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#e6dcc6"/></linearGradient><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.28  0 0 0 0 0.16  0 0 0 0.09 0"/></filter><filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="24"/></filter></defs>`;
  let body = `<rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  body += `<rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.8"/>`;
  body += `<ellipse cx="${n1(W * 0.3)}" cy="${n1(H * 0.85)}" rx="520" ry="160" fill="#8b7f6a" opacity="0.12" filter="url(#soft)"/>`;
  body += `<ellipse cx="${n1(W * 0.8)}" cy="${n1(H * 0.2)}" rx="380" ry="140" fill="#b8a98c" opacity="0.16" filter="url(#soft)"/>`;
  for (let i = 0; i < 4; i += 1) {
    const x0 = W * (0.55 + i * 0.09 + r() * 0.03);
    const base = H + 20;
    const top = H * (0.08 + r() * 0.2);
    const lean = (r() - 0.5) * 140;
    const segs = 6;
    for (let s = 0; s < segs; s += 1) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs - 0.012;
      const xa = x0 + lean * Math.pow(t0, 1.6);
      const ya = base + (top - base) * t0;
      const xb = x0 + lean * Math.pow(t1, 1.6);
      const yb = base + (top - base) * t1;
      body += `<line x1="${n1(xa)}" y1="${n1(ya)}" x2="${n1(xb)}" y2="${n1(yb)}" stroke="#3c4a38" stroke-width="${n1(9 - t0 * 4)}" stroke-linecap="round" opacity="${n2(0.42 + r() * 0.25)}"/>`;
      if (s >= 2 && r() > 0.25) {
        for (let k = 0; k < 3; k += 1) {
          const lx = xb + (r() - 0.5) * 120;
          const ly = yb + (r() - 0.5) * 40;
          const rot = -30 + r() * 90;
          body += `<ellipse cx="${n1(lx)}" cy="${n1(ly)}" rx="${n1(26 + r() * 22)}" ry="${n1(5 + r() * 3)}" fill="#3c4a38" opacity="${n2(0.32 + r() * 0.3)}" transform="rotate(${n1(rot)} ${n1(lx)} ${n1(ly)})"/>`;
        }
      }
    }
  }
  const sealChar = pick(r, ['雅', '竹', '清', '墨']);
  body += `<g opacity="0.88"><rect x="96" y="${H - 160}" width="66" height="66" rx="7" fill="#b83227"/><text x="129" y="${H - 112}" font-size="40" text-anchor="middle" fill="#f7f1e6" font-family="serif" font-weight="700">${sealChar}</text></g>`;
  return { defs, body };
}

const ART_BUILDERS = { ink: artInk, aurora: artAurora, star: artStar, wood: artWood, cyber: artCyber, forest: artForest, ember: artEmber, paper: artPaper };

function resolveSeed(value, salt) {
  if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) return Number(value) >>> 0;
  return hashStr(`${salt}|${Date.now()}|${Math.random()}|${(nonce += 1)}`);
}

function generateArt(styleId, opts = {}) {
  const sid = ART_BUILDERS[styleId] ? styleId : 'auto';
  const prompt = String(opts.prompt || '').slice(0, 60);
  const seed = resolveSeed(opts.seed, `${sid}|${prompt}`);
  const finalStyle = sid === 'auto' ? ART_STYLES[Math.floor(mulberry32(seed)() * ART_STYLES.length) % ART_STYLES.length].id : sid;
  const style = ART_STYLES.find((s) => s.id === finalStyle);
  const r = mulberry32((seed + hashStr(prompt)) >>> 0);
  const { defs, body } = ART_BUILDERS[finalStyle](r);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">${defs}${body}</svg>`;
  const suffix = prompt ? `「${prompt}」` : '';
  return {
    id: opts.id || uid('art', seed),
    kind: 'art',
    style: finalStyle,
    styleName: style.name,
    name: `${pick(r, ART_WORDS[finalStyle])} · ${style.name}${suffix}`,
    seed,
    prompt,
    tags: [style.name, ...(prompt ? [prompt] : []), '程序化 SVG'],
    svg,
  };
}

function generateArtCandidates(opts = {}) {
  const count = Math.min(Math.max(Number(opts.count) || 4, 1), 6);
  let style = String(opts.style || 'auto');
  if (!ART_BUILDERS[style]) style = 'auto';
  const prompt = String(opts.prompt || '').slice(0, 60);
  const baseSeed = resolveSeed(opts.seed, `${style}|${prompt}|batch`);
  const out = [];
  const usedStyles = [];
  for (let i = 0; i < count; i += 1) {
    let sid = style;
    if (sid === 'auto') {
      // 一批候选尽量覆盖不同风格
      const order = ART_STYLES.map((s) => s.id);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const cand = order[Math.floor(mulberry32((baseSeed + i * 7919 + attempt * 104729) >>> 0)() * order.length) % order.length];
        if (!usedStyles.includes(cand) || attempt === 5) { sid = cand; break; }
      }
      usedStyles.push(sid);
    }
    out.push(generateArt(sid, { prompt, seed: (baseSeed + i * 2654435761) >>> 0 }));
  }
  return out;
}

// ---------- 音乐：生成式编曲描述（前端 WebAudio 合成播放） ----------
const RHYTHMS = [[1, 1, 1, 1], [1, 1, 2], [2, 1, 1], [1, 0.5, 0.5, 1, 1], [1, 1, 1, 0.5, 0.5], [1.5, 0.5, 1, 1], [2, 2], [1.5, 0.5, 1.5, 0.5]];

function generateMusic(styleId, opts = {}) {
  const wanted = MUSIC_STYLES.find((s) => s.id === styleId && s.id !== 'auto');
  const seed = resolveSeed(opts.seed, `music|${styleId || 'auto'}`);
  const r0 = mulberry32(seed);
  const pool = MUSIC_STYLES.filter((s) => s.id !== 'auto');
  const style = wanted || pool[Math.floor(r0() * pool.length) % pool.length];
  const r = mulberry32((seed + 17) >>> 0);

  const scaleId = pick(r, style.scales);
  const scale = SCALES[scaleId];
  const bpm = Math.round(style.bpm[0] + r() * (style.bpm[1] - style.bpm[0]));
  const root = Math.round(style.root[0] + r() * (style.root[1] - style.root[0]));
  const bars = 8;
  const lengthBeats = bars * 4;
  const degToMidi = (deg, oct = 0) => {
    const n = scale.length;
    const o = Math.floor(deg / n);
    const d = ((deg % n) + n) % n;
    return root + 12 * (o + oct) + scale[d];
  };
  const notes = [];
  let deg = Math.floor(r() * scale.length);
  const restChance = style.timbre === 'arcade' ? 0.06 : 0.2;
  for (let bar = 0; bar < bars; bar += 1) {
    const rhythm = pick(r, RHYTHMS);
    let b = 0;
    for (const d of rhythm) {
      const at = bar * 4 + b;
      const rest = r() < restChance && !(bar === 0 && b === 0);
      if (!rest) {
        deg += Math.round((r() - 0.5) * 3.4);
        deg = Math.max(-1, Math.min(scale.length * 2 + 1, deg));
        // 乐句末尾回到主音附近，听感更完整
        let useDeg = deg;
        if (at + d >= lengthBeats - 0.01) useDeg = scale.length;
        notes.push({ b: n2(at), d: n2(at + d >= lengthBeats ? d : d * 0.92), m: degToMidi(useDeg, 1), v: style.timbre });
      }
      b += d;
    }
    // 低音
    notes.push({ b: bar * 4, d: 1.7, m: root - 12 + scale[0], v: 'bass' });
    notes.push({ b: bar * 4 + 2, d: 1.5, m: root - 12 + (r() < 0.5 ? scale[2] : scale[Math.min(4, scale.length - 1)]), v: 'bass' });
    if (style.timbre === 'arcade') notes.push({ b: bar * 4 + 1, d: 0.8, m: root - 12 + scale[Math.min(4, scale.length - 1)], v: 'bass' });
    // 铺底和弦
    if (style.pad) {
      const chord = pick(r, [[0, 2, 4], [0, 3, 4], [0, 2, 3], [0, 1, 4]]);
      for (const c of chord) notes.push({ b: bar * 4, d: 3.9, m: degToMidi(c, 0), v: 'pad' });
    }
  }
  notes.sort((a, b) => a.b - b.b);

  return {
    id: opts.id || uid('bgm', seed),
    kind: 'bgm',
    style: style.id,
    styleName: style.name,
    name: `${pick(r, MUSIC_WORDS_A)} · ${pick(r, MUSIC_WORDS_B)}`,
    seed,
    scale: scaleId,
    scaleName: SCALE_NAMES[scaleId],
    bpm,
    root,
    timbre: style.timbre,
    bars,
    lengthBeats,
    notes,
    tags: [style.name, SCALE_NAMES[scaleId], `${bpm} BPM`],
  };
}

function generateMusicCandidates(opts = {}) {
  const count = Math.min(Math.max(Number(opts.count) || 3, 1), 6);
  const style = String(opts.style || 'auto');
  const baseSeed = resolveSeed(opts.seed, `music-batch|${style}`);
  const out = [];
  for (let i = 0; i < count; i += 1) out.push(generateMusic(style, { seed: (baseSeed + i * 104729) >>> 0 }));
  return out;
}

// ---------- 音效：参数化描述（前端合成） ----------
const SFX_ADJ = ['清', '沉', '脆', '润', '远', '灵', '亮', '幽'];

function generateSfxCandidates(opts = {}) {
  const count = Math.min(Math.max(Number(opts.count) || 4, 1), 6);
  const baseSeed = resolveSeed(opts.seed, 'sfx-batch');
  const out = [];
  const pool = SFX_PRESETS.filter((p) => p.id !== 'preset_none');
  for (let i = 0; i < count; i += 1) {
    const r = mulberry32((baseSeed + i * 7919) >>> 0);
    const base = pool[(i + Math.floor(r() * pool.length)) % pool.length];
    const p = base.params;
    const freq = Math.round(p.freq * (0.72 + r() * 0.66));
    const decay = n2(p.decay * (0.8 + r() * 0.55));
    const sweep = n2(p.sweep * (0.85 + r() * 0.35));
    const seed = (baseSeed + i * 2654435761) >>> 0;
    out.push({
      id: uid('sfx', seed),
      kind: 'sfx',
      name: `${base.name} · ${pick(r, SFX_ADJ)}`,
      seed,
      params: { timbre: p.timbre, freq, decay, sweep, noise: p.noise || r() > 0.82 },
      tags: [`${freq} Hz`, `${decay}s`, p.noise ? '带噪声' : '纯音'],
    });
  }
  return out;
}

const WIN_WORDS_A = ['凯旋', '流光', '星落', '清风', '凯歌', '云开'];
const WIN_WORDS_B = ['清音', '钟磬', '跳跃', '回响', '余韵'];
const WIN_STEPS = [[0, 4, 7, 12], [0, 2, 4, 7, 12], [0, 7, 12], [0, 4, 9, 12, 16], [0, 5, 7, 12, 17], [0, 3, 7, 12]];

function generateWinCandidates(opts = {}) {
  const count = Math.min(Math.max(Number(opts.count) || 3, 1), 6);
  const baseSeed = resolveSeed(opts.seed, 'win-batch');
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const r = mulberry32((baseSeed + i * 7919) >>> 0);
    const seed = (baseSeed + i * 2654435761) >>> 0;
    const timbre = pick(r, ['sine', 'bell', 'square', 'triangle']);
    const base = 60 + Math.floor(r() * 16);
    const steps = pick(r, WIN_STEPS);
    const gap = n2(0.1 + r() * 0.08);
    const decay = n2(0.25 + r() * 0.35);
    out.push({
      id: uid('win', seed),
      kind: 'win',
      name: `${pick(r, WIN_WORDS_A)} · ${pick(r, WIN_WORDS_B)}`,
      seed,
      params: { timbre, base, steps, gap, decay },
      tags: [timbre, `起始 ${base}`, `${steps.length} 音`],
    });
  }
  return out;
}

// ---------- 特效：整套搭配方案 ----------
function generateFxCandidates(opts = {}) {
  const count = Math.min(Math.max(Number(opts.count) || 3, 1), FX_STYLES.length);
  const baseSeed = resolveSeed(opts.seed, 'fx-batch');
  const r = mulberry32(baseSeed);
  const deck = FX_STYLES.slice();
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const nameOf = (list, id) => (list.find((x) => x.id === id) || {}).name || id;
  return deck.slice(0, count).map((s, i) => ({
    id: uid('fx', (baseSeed + i * 7919) >>> 0),
    kind: 'fx',
    name: `方案 · ${s.name}`,
    fx: { place: s.place, win: s.win, last: s.last, ambient: s.ambient },
    tags: [`落子 ${nameOf(PLACE_FX, s.place)}`, `胜利 ${nameOf(WIN_FX, s.win)}`, `标记 ${nameOf(LAST_MARKS, s.last)}`, `氛围 ${nameOf(AMBIENTS, s.ambient)}`],
  }));
}

function catalog() {
  return {
    boardThemes: BOARD_THEMES,
    placeFx: PLACE_FX,
    winFx: WIN_FX,
    lastMarks: LAST_MARKS,
    ambients: AMBIENTS,
    artStyles: ART_STYLES,
    musicStyles: MUSIC_STYLES.map(({ id, name, desc }) => ({ id, name, desc })),
    sfxPresets: SFX_PRESETS,
    winPresets: WIN_PRESETS,
    options: {
      size: [9, 13, 15, 19],
      winLength: [3, 4, 5, 6],
      firstPlayer: [
        { id: 1, name: '黑棋先手' },
        { id: 2, name: '白棋先手' },
        { id: 0, name: '随机先手' },
      ],
      turnSeconds: [
        { id: 0, name: '不限时' },
        { id: 15, name: '15 秒' },
        { id: 30, name: '30 秒' },
        { id: 60, name: '60 秒' },
      ],
    },
  };
}

module.exports = {
  BOARD_THEMES,
  PLACE_FX,
  WIN_FX,
  LAST_MARKS,
  AMBIENTS,
  ART_STYLES,
  MUSIC_STYLES,
  SFX_PRESETS,
  WIN_PRESETS,
  catalog,
  hashStr,
  mulberry32,
  generateArt,
  generateArtCandidates,
  generateMusic,
  generateMusicCandidates,
  generateSfxCandidates,
  generateWinCandidates,
  generateFxCandidates,
};
