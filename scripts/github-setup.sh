#!/bin/sh
# 直接对接 GitHub：自动建仓 + 推送。用户只负责「授权」，不负责「建仓库」。
#
# 用法：
#   GH_TOKEN=ghp_xxx sh scripts/github-setup.sh [owner/repo]
#
# 授权方式（任选其一，一次即可）：
#   GH_TOKEN / GITHUB_TOKEN  环境变量：GitHub PAT（classic，勾选 repo）
#   未设置时：沿用已配置好的 origin 直接推送（适合连接器/PAT 已配置好凭据的环境）
#
# 脚本行为：
#   1. 用 PAT 调 GET /user 校验授权并确认账号
#   2. GET /repos/{owner}/{repo} 判断仓库是否存在；不存在则 POST /user/repos 自动建公开空仓库
#   3. 配置临时带凭据的 remote → git push main
#   4. 立即把 remote 改回无凭据 URL（token 绝不写入任何仓库文件）
set -e
cd "$(dirname "$0")/.."

TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
REPO="${1:-${GITHUB_REPO:-wanfeng-hub/gomoku-live}}"
BRANCH="${BRANCH:-main}"
API="https://api.github.com"
OWNER="${REPO%%/*}"
NAME="${REPO##*/}"

auth_curl() {
  curl -fsS -m 30 \
    -H "Authorization: Bearer $TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$@"
}

if [ -z "$TOKEN" ]; then
  echo "[github] 未设置 GH_TOKEN，沿用现有 remote 直接推送（如需自动建仓，请提供一次 PAT 授权）"
  git branch -M "$BRANCH" 2>/dev/null || true
  git push -u origin "$BRANCH"
  exit 0
fi

echo "[github] 1/4 校验授权身份 …"
if ! USER_JSON=$(auth_curl "$API/user" 2>/dev/null); then
  echo "[github] 无法访问 GitHub API（代理 502 / 超时 / 凭据无效）。" >&2
  echo "[github] 这是网络或授权问题，不需要用户建仓库；通道恢复后重跑本脚本即可。" >&2
  exit 3
fi
if ! ME=$(printf '%s' "$USER_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['login'])" 2>/dev/null); then
  echo "[github] 授权响应异常，请检查 PAT 是否有效（需 classic PAT + repo 权限）。" >&2
  exit 4
fi
echo "[github] 已授权账号：$ME"

echo "[github] 2/4 检查仓库 $OWNER/$NAME …"
if auth_curl "$API/repos/$OWNER/$NAME" >/dev/null 2>&1; then
  echo "[github] 仓库已存在，跳过建仓"
else
  echo "[github] 仓库不存在，直接对接 API 自动创建公开空仓库 …"
  if ! auth_curl -X POST "$API/user/repos" \
      -d "{\"name\":\"$NAME\",\"description\":\"分享链接即可联机游玩的网页联机游戏工作台\",\"private\":false,\"auto_init\":false}" \
      >/dev/null; then
    echo "[github] 自动建仓失败：请确认 PAT 是 classic 且勾选 repo（fine-grained token 需 Administration: write）。" >&2
    echo "[github] 用户无需建仓库；修正授权后重跑本脚本即可。" >&2
    exit 5
  fi
  echo "[github] 已创建 $OWNER/$NAME （Public / 无 README、无 .gitignore、无 license）"
fi

echo "[github] 3/4 推送 $BRANCH …"
git branch -M "$BRANCH" 2>/dev/null || true
git remote remove origin 2>/dev/null || true
git remote add origin "https://$ME:$TOKEN@github.com/$OWNER/$NAME.git"
git push -u origin "$BRANCH"

echo "[github] 4/4 清除本地凭据 …"
git remote set-url origin "https://github.com/$OWNER/$NAME.git"
echo "[github] 完成：$OWNER/$NAME @ $BRANCH（凭据未落盘）"
