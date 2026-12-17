#!/bin/sh
# 一键发布一轮「改进对话」的成果：对接 GitHub（自动建仓+推送）→ 触发线上更新 → 校验版本。
# 用法：sh scripts/publish.sh
# 可选环境变量：GH_TOKEN（GitHub 授权，仅首次建仓需要）、GITHUB_REPO、PUBLIC_BASE_URL、UPDATE_TOKEN
set -e
cd "$(dirname "$0")/.."

BASE="${PUBLIC_BASE_URL:-https://ofeqljtdcovk.sealoshzh.site}"

echo "[publish] 1/3 对接 GitHub（仓库不存在则自动创建，然后推送）…"
sh scripts/github-setup.sh

echo "[publish] 2/3 触发线上立即更新 …"
if [ -n "$UPDATE_TOKEN" ]; then
  curl -fsS -m 20 -X POST -H "x-update-token: $UPDATE_TOKEN" "$BASE/api/admin/update" || \
    echo "[publish] 管理端点暂不可用（若线上仍是旧版本，需在 Sealos 应用管理里重启一次容器）"
else
  curl -fsS -m 20 -X POST "$BASE/api/admin/update" || \
    echo "[publish] 管理端点暂不可用（若线上仍是旧版本，需在 Sealos 应用管理里重启一次容器）"
fi

echo "[publish] 3/3 线上版本："
curl -fsS -m 20 "$BASE/api/version" || true
echo ""
echo "[publish] 完成。若版本号未变化，等待 15 秒自动轮询后再刷新页面。"
