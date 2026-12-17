'use strict';

/**
 * 在线自更新 —— 让「用户提改进 → 我改代码推 GitHub → 用户刷新网址即见新版本」闭环成立。
 *
 * 前提：容器内 /app 是 git 仓库（由 scripts/start.sh 以幂等方式 clone / fetch）。
 * 每 UPDATE_CHECK_MS（默认 15 秒）比较本地 HEAD 与远端分支的最新 commit：
 *   - 无变化：什么都不做
 *   - 有变化：git fetch + reset --hard 更新磁盘文件
 *       · public/* 前端资源立即生效 —— 用户刷新页面即拿到新 UI / 新逻辑
 *       · package.json / package-lock.json 变化 → 重新 npm install
 *       · server/* 变化 → 调用 onRestart 优雅退出，K8s 拉起新容器跑新后端
 *
 * 也可 POST /api/admin/update 主动触发一次检查（设置 UPDATE_TOKEN 时需带 x-update-token 头）。
 *
 * 环境变量：
 *   AUTO_UPDATE      1 开启（scripts/start.sh 自动设置），本地默认关闭
 *   REPO_DIR         git 仓库根目录，默认 process.cwd()
 *   UPDATE_BRANCH    跟踪分支，默认 main
 *   UPDATE_CHECK_MS  轮询间隔，默认 15000
 */

const { execFile } = require('child_process');
const path = require('path');

const REPO_DIR = process.env.REPO_DIR || process.cwd();
const BRANCH = process.env.UPDATE_BRANCH || 'main';
const CHECK_MS = Math.max(5000, Number(process.env.UPDATE_CHECK_MS) || 15000);
const ENABLED = process.env.AUTO_UPDATE === '1';

let timer = null;
let checking = false;
let lastCheck = null;
let lastError = null;
let updateCount = 0;
let onRestart = () => process.exit(0);

function git(args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', REPO_DIR, ...args], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${err.message} ${String(stderr || '').trim()}`));
      resolve(String(stdout || '').trim());
    });
  });
}

function npm(args) {
  return new Promise((resolve, reject) => {
    execFile('npm', ['--prefix', REPO_DIR, ...args], { timeout: 180000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${err.message} ${String(stderr || '').trim()}`));
      resolve(String(stdout || '').trim());
    });
  });
}

async function currentVersion() {
  try {
    return await git(['rev-parse', '--short', 'HEAD']);
  } catch (_) {
    return 'dev';
  }
}

async function remoteVersion() {
  const out = await git(['ls-remote', '--heads', 'origin', BRANCH]);
  const line = out.split('\n').find((l) => l.trim());
  return line ? line.split(/\s+/)[0] : null;
}

/** 返回本次更新涉及的相对路径列表 */
async function changedFiles(oldSha) {
  try {
    const out = await git(['diff', '--name-only', oldSha, 'HEAD']);
    return out ? out.split('\n').map((s) => s.trim()).filter(Boolean) : [];
  } catch (_) {
    return ['server/index.js']; // 无法判定时按"需要重启"保守处理
  }
}

/**
 * 执行一次更新检查。
 * @returns {{updated:boolean, version:string, files:string[], error?:string}}
 */
async function checkNow() {
  if (checking) return { updated: false, version: await currentVersion(), files: [], busy: true };
  checking = true;
  lastCheck = new Date().toISOString();
  try {
    const local = await git(['rev-parse', 'HEAD']);
    const remote = await remoteVersion();
    if (!remote) throw new Error('无法读取远端分支 ' + BRANCH);
    if (remote === local) {
      lastError = null;
      return { updated: false, version: local.slice(0, 7), files: [] };
    }

    console.log(`[updater] 发现新版本 ${local.slice(0, 7)} -> ${remote.slice(0, 7)}，开始更新…`);
    await git(['fetch', '--depth', '1', 'origin', BRANCH]);
    await git(['reset', '--hard', 'FETCH_HEAD']);
    const files = await changedFiles(local);

    if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) {
      console.log('[updater] 依赖变化，重新安装…');
      await npm(['install', '--omit=dev', '--no-audit', '--no-fund']);
    }

    updateCount += 1;
    lastError = null;
    console.log(`[updater] 更新完成，变更文件：${files.join(', ') || '(无)'}`);

    const backendChanged = files.some((f) => f.startsWith('server/'));
    if (backendChanged) {
      console.log('[updater] 后端代码变化，触发优雅重启…');
      setTimeout(() => onRestart(), 1200); // 留出时间让本次 HTTP 响应发回
    }

    return { updated: true, version: remote.slice(0, 7), files, restart: backendChanged };
  } catch (err) {
    lastError = err.message;
    console.warn('[updater] 检查失败：' + err.message);
    return { updated: false, version: await currentVersion(), files: [], error: err.message };
  } finally {
    checking = false;
  }
}

function start(opts = {}) {
  if (typeof opts.onRestart === 'function') onRestart = opts.onRestart;
  if (!ENABLED) {
    console.log('[updater] 未开启（AUTO_UPDATE!=1），本地开发模式');
    return { enabled: false };
  }
  console.log(`[updater] 已开启，跟踪 ${BRANCH}，每 ${CHECK_MS / 1000}s 检查一次，仓库 ${REPO_DIR}`);
  timer = setInterval(() => { checkNow().catch(() => {}); }, CHECK_MS);
  timer.unref?.();
  setTimeout(() => { checkNow().catch(() => {}); }, 3000);
  return { enabled: true };
}

function status() {
  return {
    enabled: ENABLED,
    branch: BRANCH,
    repoDir: path.basename(REPO_DIR),
    checkIntervalMs: CHECK_MS,
    lastCheck,
    lastError,
    updateCount,
  };
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, checkNow, currentVersion, status };
