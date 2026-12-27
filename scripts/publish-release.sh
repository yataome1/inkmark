#!/usr/bin/env bash
# 草稿附件与检查过的文件逐一相同才公开（specs/033 US2-6）：publish-release.sh <标签> <记录文件夹>
set -euo pipefail
tag=$1
dir=$2
release=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq ".[] | select(.tag_name == \"$tag\") | [.id, .draft] | @tsv")
if [ "$(wc -l <<< "$release")" -ne 1 ] || [ "$(cut -f2 <<< "$release")" != true ]; then
  echo "没有唯一的草稿 $tag"
  exit 1
fi
id=$(cut -f1 <<< "$release")
gh api --paginate "repos/$GITHUB_REPOSITORY/releases/$id/assets?per_page=100" > "$RUNNER_TEMP/assets.json"
node scripts/release-flow.mjs compare "$dir" "$RUNNER_TEMP/assets.json"
gh api -X PATCH "repos/$GITHUB_REPOSITORY/releases/$id" -F draft=false --jq .html_url
