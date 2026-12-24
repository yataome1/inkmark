// 模态对话框公共构造辅助（遵循 .specify/memory/design-system.md）：统一元素创建、按钮、右上角关闭图标与遮罩关闭。
/* global Icons */
'use strict';

(function (root) {
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, action, className = 'about-button') {
    const b = el('button', className, text);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  }

  /** 对话框右上角标准 X 图标关闭按钮（统一复用 Icons.svg('close')） */
  function closeButton(action) {
    const b = el('button', 'dialog-close');
    b.type = 'button';
    b.title = '关闭 (Esc)';
    b.setAttribute('aria-label', '关闭');
    b.innerHTML = Icons.svg('close');
    b.addEventListener('click', action);
    return b;
  }

  /** 初始化模态框外框、aria-labelledby 与点击遮罩关闭 */
  function mount(dialog, titleId) {
    dialog.append(el('div', 'about-frame'));
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
  }

  const api = { el, button, closeButton, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DialogUi = api;
})(this);
