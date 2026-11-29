// 设为默认 Markdown 编辑器引导对话框（specs/019 FR-1901–FR-1904）。浏览器中挂到 window.DefaultEditor，Node 中供测试 require。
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

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** @param {{ dialog: HTMLDialogElement, api: object, onStatus: (text: string) => void }} options */
  function create({ dialog, api, onStatus }) {
    dialog.append(el('div', 'about-frame'));
    dialog.setAttribute('aria-labelledby', 'default-editor-title');
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());

    let checking = false;
    async function recheck(silent = false) {
      if (checking || !dialog.open) return;
      checking = true;
      try {
        const res = await api.defaultEditorStatus();
        if (res?.isDefault) {
          dialog.close();
          onStatus('已将 Inkmark 设为默认 Markdown 编辑器');
        } else if (!silent) {
          onStatus('尚未检测到 .md 默认关联到 Inkmark，请在系统设置中完成选择');
        }
      } catch {
        // 忽略后台复检异常
      } finally {
        checking = false;
      }
    }

    const onWindowFocus = () => recheck(true);
    dialog.addEventListener('close', () => window.removeEventListener('focus', onWindowFocus));

    function showGuide(platform) {
      const { summary, steps, hasSettingsButton } = guideSteps(platform);
      const header = el('header', 'about-header');
      const heading = el('h2', 'about-heading', '设为默认 Markdown 编辑器');
      heading.id = 'default-editor-title';
      const closeBtn = el('button', 'dialog-close');
      closeBtn.type = 'button';
      closeBtn.title = '关闭 (Esc)';
      closeBtn.setAttribute('aria-label', '关闭');
      closeBtn.innerHTML =
        '<svg viewBox="0 0 16 16" aria-hidden="true"><line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/><line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/></svg>';
      closeBtn.addEventListener('click', () => dialog.close());
      header.append(heading, closeBtn);

      const body = el('div', 'about-body');
      body.append(el('p', 'default-editor-summary', summary));
      const ol = el('ol', 'default-editor-steps');
      for (const s of steps) ol.append(el('li', '', s));
      body.append(ol);

      const actions = el('div', 'image-folder-actions');
      if (hasSettingsButton) {
        const openBtn = el('button', 'about-button primary', '打开系统默认应用设置');
        openBtn.type = 'button';
        openBtn.addEventListener('click', async () => {
          try {
            await api.openDefaultAppsSettings();
          } catch (e) {
            alert(`无法打开系统默认应用设置：\n${e}`);
          }
        });
        actions.append(openBtn);
      }
      const checkBtn = el('button', 'about-button', '重新检测');
      checkBtn.type = 'button';
      checkBtn.addEventListener('click', () => recheck(false));
      actions.append(checkBtn);
      body.append(actions);

      dialog.firstElementChild.replaceChildren(header, body);
      window.addEventListener('focus', onWindowFocus);
      dialog.showModal();
    }

    async function run() {
      if (dialog.open) return;
      let res;
      try {
        res = await api.setupDefaultEditor();
      } catch (e) {
        alert(`无法注册默认 Markdown 编辑器：\n${e}`);
        return;
      }
      if (res?.isDefault) {
        onStatus('Inkmark 已是默认的 Markdown 编辑器');
        return;
      }
      showGuide(res?.platform || 'windows');
    }

    return { run };
  }

  const api = { guideSteps, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DefaultEditor = api;
})(this);
