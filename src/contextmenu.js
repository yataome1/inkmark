// 通用右键菜单（FR-203、FR-211、FR-2101）：支持二级子菜单、勾选态、键盘导航与视口避让；
// 不抢走编辑区/表格单元格焦点，弹出期间保持原有文本选区高亮可见。
'use strict';

(function (root) {
  let close = null;

  /**
   * @typedef {Object} MenuItem
   * @property {string} label
   * @property {string} [shortcut]
   * @property {boolean} [disabled]
   * @property {boolean} [checked]
   * @property {() => void} [action]
   * @property {Array<'-' | MenuItem>} [children]
   */

  /**
   * @param {number} x
   * @param {number} y
   * @param {Array<'-' | MenuItem>} items
   */
  function show(x, y, items) {
    close?.();
    const host = document.querySelector('dialog[open]') || document.body;
    const panels = [];
    let activePanel = null;

    const closeMenu = () => close?.();
    const onOutside = (e) => {
      if (!panels.some((p) => p.contains(e.target))) close?.();
    };
    const onKeydown = (e) => {
      if (!activePanel) return;
      if (activePanel._handleKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    close = () => {
      close = null;
      activePanel = null;
      while (panels.length) panels.pop().remove();
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('blur', closeMenu);
    };

    function buildPanel(list, parentPanel = null) {
      const menu = document.createElement('div');
      menu.className = 'im-menu';
      menu.setAttribute('role', 'menu');
      // 阻止点击菜单项时让当前单元格或编辑区失焦，从而保持文本选区高亮不消失
      menu.addEventListener('mousedown', (e) => e.preventDefault());

      const enabled = [];
      let selected = -1;
      let activeSub = null;
      let activeSubOwner = null;

      const closeSub = () => {
        if (!activeSub) return;
        const idx = panels.indexOf(activeSub);
        if (idx !== -1) panels.splice(idx, 1);
        activeSub.remove();
        activeSub = null;
        activeSubOwner?.classList.remove('sub-open');
        activeSubOwner = null;
        activePanel = menu;
      };

      const select = (i) => {
        enabled[selected]?.el.classList.remove('selected');
        selected = i;
        enabled[selected]?.el.classList.add('selected');
      };

      const openSub = (el, item, focusSub = false) => {
        if (activeSubOwner === el && activeSub) {
          if (focusSub) activeSub._focusFirst();
          return;
        }
        closeSub();
        const sub = buildPanel(item.children, menu);
        sub.style.left = '0';
        sub.style.top = '0';
        host.append(sub);
        panels.push(sub);
        const pRect = el.getBoundingClientRect();
        const sRect = sub.getBoundingClientRect();
        const left = pRect.right + sRect.width - 2 <= innerWidth ? pRect.right - 2 : Math.max(0, pRect.left - sRect.width + 2);
        const top = Math.max(0, Math.min(pRect.top - 4, innerHeight - sRect.height));
        sub.style.left = `${left}px`;
        sub.style.top = `${top}px`;
        activeSub = sub;
        activeSubOwner = el;
        el.classList.add('sub-open');
        if (focusSub) sub._focusFirst();
      };

      const run = (item) => {
        close();
        item.action?.();
      };

      for (const item of list) {
        if (item === '-') {
          const sep = document.createElement('div');
          sep.className = 'im-menu-sep';
          menu.append(sep);
          continue;
        }
        const el = document.createElement('div');
        el.className = `im-menu-item${item.disabled ? ' disabled' : ''}`;
        el.setAttribute('role', 'menuitem');
        if (item.disabled) el.setAttribute('aria-disabled', 'true');
        if (item.children) el.setAttribute('aria-haspopup', 'menu');
        const label = document.createElement('span');
        label.textContent = item.label;
        el.append(label);

        if (item.shortcut || item.checked || item.children) {
          const right = document.createElement('span');
          right.className = 'im-menu-right';
          if (item.shortcut) {
            const shortcut = document.createElement('span');
            shortcut.className = 'shortcut';
            // 逻辑快捷键（Mod+…）按平台显示（specs/015）
            shortcut.textContent = root.PlatformKeys
              ? root.PlatformKeys.label(item.shortcut, root.PlatformKeys.currentOs())
              : item.shortcut;
            right.append(shortcut);
          }
          if (item.checked) {
            const check = document.createElement('span');
            check.className = 'im-menu-check';
            check.textContent = '✓';
            right.append(check);
          }
          if (item.children) {
            const arrow = document.createElement('span');
            arrow.className = 'im-menu-arrow';
            arrow.textContent = '▸';
            right.append(arrow);
          }
          el.append(right);
        }

        if (!item.disabled) {
          const index = enabled.length;
          enabled.push({ el, item });
          el.addEventListener('mouseenter', () => {
            activePanel = menu;
            select(index);
            if (item.children) openSub(el, item, false);
            else closeSub();
          });
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            if (item.children) openSub(el, item, true);
            else run(item);
          });
        } else {
          el.addEventListener('mouseenter', closeSub);
        }
        menu.append(el);
      }

      menu._focusFirst = () => {
        activePanel = menu;
        if (enabled.length) select(0);
      };
      menu._closeSub = closeSub;
      menu._handleKey = (e) => {
        if (e.key === 'Escape') {
          close();
          return true;
        }
        if (e.key === 'ArrowDown' && enabled.length) {
          closeSub();
          select((selected + 1) % enabled.length);
          return true;
        }
        if (e.key === 'ArrowUp' && enabled.length) {
          closeSub();
          select((Math.max(selected, 0) - 1 + enabled.length) % enabled.length);
          return true;
        }
        if (e.key === 'ArrowRight' && enabled[selected]?.item.children) {
          openSub(enabled[selected].el, enabled[selected].item, true);
          return true;
        }
        if (e.key === 'ArrowLeft' && parentPanel) {
          parentPanel._closeSub();
          return true;
        }
        if (e.key === 'Enter' && enabled[selected]) {
          const { el, item } = enabled[selected];
          if (item.children) openSub(el, item, true);
          else run(item);
          return true;
        }
        return false;
      };

      return menu;
    }

    const rootMenu = buildPanel(items);
    rootMenu.style.left = '0';
    rootMenu.style.top = '0';
    host.append(rootMenu);
    panels.push(rootMenu);
    activePanel = rootMenu;
    const { width, height } = rootMenu.getBoundingClientRect();
    rootMenu.style.left = `${Math.max(0, Math.min(x, innerWidth - width))}px`;
    rootMenu.style.top = `${Math.max(0, Math.min(y, innerHeight - height))}px`;

    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('scroll', closeMenu, true);
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('blur', closeMenu);
  }

  root.ContextMenu = { show };
})(this);
