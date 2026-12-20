// 外部文件修改检测与非阻塞提示条（specs/018-auto-reload）。浏览器中挂到 window.ExternalChange，Node 中供测试 require。
'use strict';

(function (root) {
  /**
   * 决定收到外部文件变更事件后的动作（FR-1802、FR-1803、FR-1806、FR-1807、FR-1808）
   * @param {{ kind: 'modified'|'deleted'|string, dirty: boolean, active: boolean }} input
   * @returns {{ action: 'reload'|'prompt'|'deleted'|'ignore', externalState: 'modified'|'deleted'|null, status: string|null }}
   */
  function decide({ kind, dirty, active }) {
    if (kind === 'modified') {
      if (!dirty) {
        return {
          action: 'reload',
          externalState: null,
          status: active ? '文件已在外部更新，已重新加载' : null,
        };
      }
      return { action: 'prompt', externalState: 'modified', status: null };
    }
    if (kind === 'deleted') {
      return { action: 'deleted', externalState: 'deleted', status: null };
    }
    return { action: 'ignore', externalState: null, status: null };
  }

  /**
   * 提示条的文案与按钮（设计系统 3.3：每种最多两个按钮，主按钮最多一个）
   * @returns {{ message: string, buttons: Array<{ label: string, action: string, primary?: boolean, link?: boolean }> } | null}
   */
  function bannerContent(state, saveShortcut) {
    const recovered = '已恢复上次未保存的修改';
    const recoveredButtons = [
      { label: '查看差异', action: 'diff', primary: true },
      { label: '丢弃恢复内容', action: 'discard' },
    ];
    switch (state) {
      case 'modified':
        return {
          message: '文件已在外部修改，当前有未保存的编辑。',
          buttons: [
            { label: '重新加载', action: 'reload', primary: true },
            { label: '保留当前内容', action: 'keep' },
          ],
        };
      case 'deleted':
        return { message: `文件已在外部删除或移动，按 ${saveShortcut} 可重新保存。`, buttons: [{ label: '知道了', action: 'dismiss' }] };
      // specs/022 FR-2202：启动时恢复的标签
      case 'recovered':
        return { message: `${recovered}。`, buttons: recoveredButtons };
      case 'recovered-changed':
        return { message: `${recovered}，磁盘上的文件在此期间已变化。`, buttons: recoveredButtons };
      case 'recovered-deleted':
        return {
          message: `${recovered}，原文件已不存在，按 ${saveShortcut} 可保存回原路径。`,
          buttons: [{ label: '知道了', action: 'dismiss' }],
        };
      // specs/025 FR-2502：超过 5MB 的文件以源代码模式打开
      case 'large-file':
        return {
          message: '文件较大，已用源代码模式打开以保证流畅。',
          buttons: [
            { label: '仍切换到即时渲染', action: 'live' },
            { label: '知道了', action: 'dismiss', link: true },
          ],
        };
      default:
        return null;
    }
  }

  /**
   * 编辑区顶部非阻塞提示条（FR-1806、FR-1808、FR-2202、FR-2502）
   * @param {{ bar: HTMLElement, onReload: () => void, onKeep: () => void, onDismiss: () => void,
   *   onDiff: () => void, onDiscard: () => void, onLive: () => void, saveShortcut: () => string }} options
   */
  function createBanner({ bar, onReload, onKeep, onDismiss, onDiff, onDiscard, onLive, saveShortcut }) {
    const handlers = { reload: onReload, keep: onKeep, dismiss: onDismiss, diff: onDiff, discard: onDiscard, live: onLive };

    function button({ label, action, primary, link }) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (primary) btn.className = 'primary';
      else if (link) btn.className = 'link';
      btn.textContent = label;
      btn.addEventListener('click', () => handlers[action]());
      return btn;
    }

    function show(state) {
      const content = state ? bannerContent(state, saveShortcut()) : null; // 快捷键文字显示时再取（specs/027）
      if (!content) {
        bar.hidden = true;
        bar.replaceChildren();
        return;
      }
      const msg = document.createElement('span');
      msg.className = 'external-bar-msg';
      msg.textContent = content.message;
      const actions = document.createElement('span');
      actions.className = 'external-bar-actions';
      actions.append(...content.buttons.map(button));
      bar.replaceChildren(msg, actions);
      bar.hidden = false;
    }

    return { show };
  }

  const api = { decide, bannerContent, createBanner };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ExternalChange = api;
})(this);
