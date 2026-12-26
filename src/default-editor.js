// 设为默认 Markdown 编辑器引导对话框（specs/019 FR-1901–FR-1904）。浏览器中挂到 window.DefaultEditor，Node 中供测试 require。
/* global DialogUi, Icons */
'use strict';

(function (root) {
  /** 按平台返回操作引导文案（可测试）；legacySettings 表示 Windows 10，只能打开默认应用总页 */
  function guideSteps(platform, { legacySettings = false } = {}) {
    if (platform === 'macos') {
      return {
        scope: '适用于 .md、.markdown、.mdown',
        lead: '系统没有允许自动设置，请在访达中完成：',
        steps: ['右键任意 .md 文件，选择“显示简介”', '在“打开方式”中选择 Inkmark', '点击“全部更改…”'],
        pending: '还没有生效，请确认已点击“全部更改…”',
        hasSettingsButton: false,
      };
    }
    return {
      scope: '设置 .md 即可；.markdown、.mdown 可在同一页一并设置',
      lead: 'Windows 要求由你在系统设置中确认：',
      steps: legacySettings
        ? ['在页面底部点击“按文件类型指定默认应用”', '找到 .md，将右侧的应用改为 Inkmark']
        : ['在打开的页面中点击 .md', '选择 Inkmark，再点“设为默认值”'],
      pending: '还没有生效，请确认 .md 已选择 Inkmark',
      hasSettingsButton: true,
    };
  }

  /** Windows 10 没有单个应用的默认值页面；平台版本号 13 起为 Windows 11 */
  async function usesLegacySettings() {
    try {
      const { platformVersion } = await navigator.userAgentData.getHighEntropyValues(['platformVersion']);
      return parseInt(platformVersion, 10) < 13;
    } catch {
      return false;
    }
  }

  /** @param {{ dialog: HTMLDialogElement, api: object, onStatus: (text: string) => void }} options */
  function create({ dialog, api, onStatus }) {
    const { el, button, closeButton, mount } = DialogUi;
    mount(dialog, 'default-editor-title');

    let running = false;
    let checking = false;
    let guide = null;
    let noteEl = null;

    const header = el('header', 'about-header');
    const heading = el('h2', 'about-heading', '设为默认 Markdown 编辑器');
    heading.id = 'default-editor-title';
    header.append(
      heading,
      closeButton(() => dialog.close()),
    );

    function render({ title, detail, done = false, extra = [], note = '', actions }) {
      const hero = el('div', 'default-editor-hero');
      const icon = el('img');
      icon.src = 'vendor/doc-md.svg';
      icon.alt = '';
      const text = el('div');
      text.append(el('div', 'default-editor-title', title), el('div', 'default-editor-detail', detail));
      hero.append(icon, text);
      if (done) {
        const check = el('span', 'default-editor-check');
        check.innerHTML = Icons.svg('check');
        hero.append(check);
      }
      const body = el('div', 'about-body');
      body.append(hero, ...extra);

      const footer = el('div', 'dialog-footer');
      noteEl = el('span', 'dialog-footer-note muted', note);
      noteEl.setAttribute('role', 'status');
      const group = el('div', 'dialog-footer-actions');
      group.append(...actions);
      footer.append(noteEl, group);
      dialog.firstElementChild.replaceChildren(header, body, footer);
    }

    function renderGuide() {
      const steps = el('ol', 'default-editor-steps');
      for (const s of guide.steps) steps.append(el('li', '', s));
      const actions = guide.hasSettingsButton
        ? [button('以后再说', () => dialog.close()), button('打开系统设置', openSettings, 'about-button primary')]
        : [button('知道了', () => dialog.close())];
      render({
        title: '双击 Markdown 文件，直接用 Inkmark 打开',
        detail: guide.scope,
        extra: [el('div', 'default-editor-lead', guide.lead), steps],
        note: '完成后回到这里，会自动识别',
        actions,
      });
    }

    function renderDone() {
      guide = null;
      render({
        title: '已设为默认 Markdown 编辑器',
        detail: '双击 .md 文件，就会用 Inkmark 打开',
        done: true,
        actions: [button('完成', () => dialog.close(), 'about-button primary')],
      });
    }

    async function openSettings() {
      try {
        await api.openDefaultAppsSettings();
      } catch (e) {
        await api.showError('无法打开系统默认应用设置', String(e));
      }
    }

    /** 回到窗口时复查（FR-1904）：生效则显示完成状态，否则只更新左下角说明 */
    async function recheck() {
      if (checking || !guide || !dialog.open) return;
      checking = true;
      try {
        const res = await api.defaultEditorStatus();
        if (!guide || !dialog.open) return;
        if (res?.isDefault) renderDone();
        else noteEl.textContent = guide.pending;
      } catch {
        // 忽略后台复检异常
      } finally {
        checking = false;
      }
    }

    window.addEventListener('focus', recheck);
    dialog.addEventListener('close', () => (guide = null));

    async function run() {
      if (running || dialog.open) return;
      running = true;
      try {
        // 已是默认时仍执行一次设置：刷新文件关联与图标注册（US1-3）
        const before = await api.defaultEditorStatus();
        const res = await api.setupDefaultEditor();
        if (res.isDefault) {
          onStatus(before.isDefault ? 'Inkmark 已是默认的 Markdown 编辑器' : '已将 Inkmark 设为默认 Markdown 编辑器');
          return;
        }
        guide = guideSteps(res.platform, { legacySettings: res.platform === 'windows' && (await usesLegacySettings()) });
        renderGuide();
        dialog.showModal();
      } catch (e) {
        await api.showError('无法设为默认 Markdown 编辑器', String(e));
      } finally {
        running = false;
      }
    }

    return { run };
  }

  const api = { guideSteps, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DefaultEditor = api;
})(this);
