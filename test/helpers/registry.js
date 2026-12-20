// 在 Node 中加载命令登记表（specs/027）：与浏览器中 app.js 启动时相同，填入 PlatformKeys 的 macOS 例外。
'use strict';

globalThis.PlatformKeys = require('../../src/platform-keys');
const Registry = require('../../src/registry');

Registry.load(require('../../src/commands.json'));
globalThis.Registry = Registry;

module.exports = Registry;
