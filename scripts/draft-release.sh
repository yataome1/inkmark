#!/usr/bin/env bash
# 建立或重建不公开的草稿（specs/033 FR-3306、FR-3309）：draft-release.sh <标签> <文件夹>
set -euo pipefail
tag=$1
dir=$2
drafts=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq ".[] | select(.tag_name == \"$tag\") | [.id, .draft] | @tsv")
while read -r id draft; do
  [ -n "$id" ] || continue
  if [ "$draft" != true ]; then
    echo "$tag 已经公开，不能替换文件"
    exit 1
  fi
  gh api -X DELETE "repos/$GITHUB_REPOSITORY/releases/$id"
done <<< "$drafts"
pre=()
case "$tag" in *-*) pre=(--prerelease) ;; esac # 带 -beta.N 的标签为预发行版（.specify/memory/versioning.md）
gh release create "$tag" "$dir"/* --draft --verify-tag --generate-notes --title "$tag" ${pre[@]+"${pre[@]}"}
