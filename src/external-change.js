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
   * 编辑区顶部非阻塞提示条（FR-1806、FR-1808）
   * @param {{ bar: HTMLElement, onReload: () => void, onKeep: () => void, onDismiss: () => void, saveShortcut: string }} options
   */
  function createBanner({ bar, onReload, onKeep, onDismiss, saveShortcut }) {
    function button(label, className, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (className) btn.className = className;
      btn.textContent = label;
      btn.addEventListener('click', onClick);
      return btn;
    }

    function show(state) {
      if (!state) {
        bar.hidden = true;
        bar.replaceChildren();
        return;
      }
      const msg = document.createElement('span');
      msg.className = 'external-bar-msg';
      const actions = document.createElement('span');
      actions.className = 'external-bar-actions';

      if (state === 'modified') {
        msg.textContent = '文件已在外部修改，当前有未保存的编辑。';
        actions.append(button('重新加载', 'primary', onReload), button('保留当前内容', '', onKeep));
      } else if (state === 'deleted') {
        msg.textContent = `文件已在外部删除或移动，按 ${saveShortcut} 可重新保存。`;
        actions.append(button('知道了', '', onDismiss));
      } else {
        bar.hidden = true;
        bar.replaceChildren();
        return;
      }

      bar.replaceChildren(msg, actions);
      bar.hidden = false;
    }

    return { show };
  }

  const api = { decide, createBanner };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ExternalChange = api;
})(this);
