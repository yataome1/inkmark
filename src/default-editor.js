// 设为默认 Markdown 编辑器引导对话框（specs/019 FR-1901–FR-1904）。浏览器中挂到 window.DefaultEditor，Node 中供测试 require。
/* global DialogUi */
'use strict';

(function (root) {
  /** 按平台返回操作引导文案（可测试） */
  function guideSteps(platform) {
    if (platform === 'macos') {
      return {
        summary: '请在访达中将 Markdown 文件的默认打开方式设为 Inkmark：',
        steps: [
          '在访达中右键任意一个 .md 文件，选择“显示简介”。',
          '展开“打开方式”，在下拉列表中选择“Inkmark”。',
          '点击“全部更改…”，即可将所有 .md 文件默认用 Inkmark 打开。',
        ],
        hasSettingsButton: false,
      };
    }
    return {
      summary: '已为当前用户注册 Inkmark 及专属 Markdown 文档图标，接下来只需在系统设置中确认：',
      steps: [
        '点击下方“打开系统默认应用设置”，在默认应用列表中找到并选择“Inkmark”。',
        '将 .md（以及可选的 .markdown / .mdown）的默认应用设为 Inkmark 即可生效。',
      ],
      hasSettingsButton: true,
    };
  }

  /** @param {{ dialog: HTMLDialogElement, api: object }} options */
  function create({ dialog, api }) {
    const { el, button, closeButton, mount } = DialogUi;
    mount(dialog, 'default-editor-title');

    let checking = false;
    let currentPlatform = 'windows';
    let statusEl = null;

    function buildHeader() {
      const header = el('header', 'about-header');
      const heading = el('h2', 'about-heading', '设为默认 Markdown 编辑器');
      heading.id = 'default-editor-title';
      header.append(
        heading,
        closeButton(() => dialog.close()),
      );
      return header;
    }

    function renderConnected() {
      statusEl = null;
      window.removeEventListener('focus', onWindowFocus);
      const body = el('div', 'about-body');
      const status = el('div', 'default-editor-status ok', 'Inkmark 已设为默认 Markdown 编辑器');
      status.setAttribute('role', 'status');
      const tip = el(
        'p',
        'default-editor-summary',
        currentPlatform === 'macos'
          ? '现在可以直接在访达中双击 .md 文件，使用 Inkmark 打开并编辑。'
          : '现在可以直接双击 .md 文件，使用 Inkmark 打开并编辑。',
      );
      body.append(status, tip);
      dialog.firstElementChild.replaceChildren(buildHeader(), body);
    }

    function renderGuide(platform) {
      currentPlatform = platform;
      const { summary, steps, hasSettingsButton } = guideSteps(platform);
      const body = el('div', 'about-body');
      statusEl = el('div', 'default-editor-status warn', '当前尚未将 Inkmark 设为默认 Markdown 编辑器');
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('aria-live', 'polite');
      body.append(statusEl, el('p', 'default-editor-summary', summary));
      const ol = el('ol', 'default-editor-steps');
      for (const s of steps) ol.append(el('li', '', s));
      body.append(ol);

      if (hasSettingsButton) {
        const actions = el('div', 'image-folder-actions');
        actions.append(
          button(
            '打开系统默认应用设置',
            async () => {
              try {
                await api.openDefaultAppsSettings();
              } catch (e) {
                await api.showError('无法打开系统默认应用设置', String(e));
              }
            },
            'about-button primary',
          ),
        );
        body.append(actions);
      }

      dialog.firstElementChild.replaceChildren(buildHeader(), body);
      window.addEventListener('focus', onWindowFocus);
    }

    async function recheck() {
      if (checking || !dialog.open) return;
      checking = true;
      try {
        const res = await api.defaultEditorStatus();
        if (res?.isDefault) renderConnected();
      } catch {
        // 忽略后台复检异常
      } finally {
        checking = false;
      }
    }

    const onWindowFocus = () => recheck();
    dialog.addEventListener('close', () => window.removeEventListener('focus', onWindowFocus));

    async function run() {
      if (dialog.open) return;
      let res;
      try {
        res = await api.setupDefaultEditor();
      } catch (e) {
        await api.showError('无法注册默认 Markdown 编辑器', String(e));
        return;
      }
      currentPlatform = res?.platform || 'windows';
      if (res?.isDefault) renderConnected();
      else renderGuide(currentPlatform);
      dialog.showModal();
    }

    return { run };
  }

  const api = { guideSteps, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DefaultEditor = api;
})(this);
