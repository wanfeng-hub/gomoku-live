#!/bin/sh
# 幂等启动脚本：容器首次启动 / 重启 / 重新调度都能拿到仓库最新代码。
# Sealos App Launchpad 配置：Command = /bin/sh -c，Arguments = 本脚本内容（见 README 部署章节）。
set -e

REPO_URL="${REPO_URL:-https://github.com/wanfeng-hub/gomoku-live.git}"
APP_DIR="${APP_DIR:-/app}"
BRANCH="${BRANCH:-main}"

if [ -d "$APP_DIR/.git" ]; then
  echo "[start] 已有代码，拉取 $BRANCH 最新提交…"
  cd "$APP_DIR"
  git fetch --depth 1 origin "$BRANCH"
  git reset --hard FETCH_HEAD
else
  echo "[start] 首次拉取代码…"
  rm -rf "$APP_DIR"
  git clone --depth 1 -b "$BRANCH" "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
fi

npm install --omit=dev --no-audit --no-fund

# 让服务端自更新模块生效（server/updater.js）
export AUTO_UPDATE=1
export REPO_DIR="$APP_DIR"
export UPDATE_BRANCH="$BRANCH"

echo "[start] 启动服务，版本 $(git rev-parse --short HEAD)"
exec node server/index.js
