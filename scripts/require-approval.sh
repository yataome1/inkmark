#!/usr/bin/env bash
# 核对 release 环境设有审批人：没有时 GitHub 会直接放行（specs/033 FR-3308）
set -euo pipefail
n=$(gh api "repos/$GITHUB_REPOSITORY/environments/release" --jq '[.protection_rules[] | select(.type == "required_reviewers")] | length' 2> /dev/null || echo 0)
if [ "$n" -lt 1 ] 2> /dev/null || ! [[ "$n" =~ ^[0-9]+$ ]]; then
  echo "release 环境不存在或没有审批人：请在仓库设置 → Environments 中建立后重试"
  exit 1
fi
