const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['dist/**', 'node_modules/**', 'src/vendor/**', 'src-tauri/target/**', 'src-tauri/gen/**'] },
  js.configs.recommended,
  {
    files: ['test/**/*.js', '*.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['scripts/**/*.mjs', 'test/e2e/**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
  {
    // 场景中有些函数在页面中执行
    files: ['test/e2e/{app,run,package}.mjs', 'test/e2e/scenarios/*.mjs'],
    languageOptions: { globals: { ...globals.browser, editor: 'readonly', state: 'readonly', tabs: 'readonly' } },
  },
  {
    files: ['src/**/*.js', 'scripts/bench-probe.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, module: 'readonly' } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: 'error',
      'prefer-const': 'error',
    },
  },
];
