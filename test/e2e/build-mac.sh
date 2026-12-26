#!/bin/sh
# 构建 macOS 测试版（specs/033 原型）：独立的应用标识，不与本机正在运行的 Inkmark 互相转发文件
exec npx tauri build --debug --no-bundle --features e2e --config test/e2e/tauri.e2e.json
