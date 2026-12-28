#!/usr/bin/env bash
# Linux 定时备份脚本（配合 cron 使用，仅调用项目备份命令并保留最近 14 份快照）
# 示例 crontab（每天凌晨 2 点执行）：
#   0 2 * * * /opt/case-desk/deploy/scripts/backup-cron.sh /opt/case-desk/deploy/lan-nas
set -euo pipefail

COMPOSE_DIR="${1:-$(cd "$(dirname "$0")/../lan-nas" && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/backups}"
KEEP="${KEEP:-14}"

STAMP="snap-$(date +%Y-%m-%dT%H-%M-%S)"
echo "[$(date -Is)] 开始生成备份 ${STAMP}"

docker compose -f "${COMPOSE_DIR}/docker-compose.yml" exec -T app \
  npx tsx tools/data.ts backup "/backups/${STAMP}"

# 仅清理本脚本生成的 snap-* 目录，保留手动命名的快照
mapfile -t snaps < <(find "${BACKUP_DIR}" -maxdepth 1 -mindepth 1 -type d -name 'snap-*' | sort)
if (( ${#snaps[@]} > KEEP )); then
  for old in "${snaps[@]:0:${#snaps[@]}-KEEP}"; do
    echo "清理过期快照: ${old}"
    rm -rf "${old}"
  done
fi

echo "[$(date -Is)] 备份完成"
