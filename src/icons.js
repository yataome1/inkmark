// 全站统一 UI 图标库（方案 A · 极简细线 SVG，16×16 viewBox，1.45–1.5px 圆头描边，currentColor，零依赖）
'use strict';

(function (root) {
  const S = 'viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

  const SVGS = {
    // 表格操作栏
    tableGrid: `<svg ${S} stroke-width="1.45"><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2"/><line x1="2.25" y1="6.5" x2="13.75" y2="6.5"/><line x1="8" y1="6.5" x2="8" y2="13.75"/></svg>`,
    alignLeft: `<svg ${S} stroke-width="1.5"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="2.5" y1="8" x2="9.5" y2="8"/><line x1="2.5" y1="12" x2="12" y2="12"/></svg>`,
    alignCenter: `<svg ${S} stroke-width="1.5"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="4.5" y1="8" x2="11.5" y2="8"/><line x1="3.25" y1="12" x2="12.75" y2="12"/></svg>`,
    alignRight: `<svg ${S} stroke-width="1.5"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="6.5" y1="8" x2="13.5" y2="8"/><line x1="4" y1="12" x2="13.5" y2="12"/></svg>`,
    copy: `<svg ${S} stroke-width="1.45"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>`,
    trash: `<svg ${S} stroke-width="1.45"><path d="M2.75 4.5h10.5"/><path d="M6 4.5V3.25A1 1 0 0 1 7 2.25h2a1 1 0 0 1 1 1V4.5"/><path d="M4.25 4.5l.65 8.1a1.3 1.3 0 0 0 1.3 1.15h3.6a1.3 1.3 0 0 0 1.3-1.15l.65-8.1"/></svg>`,
    moreHorizontal:
      '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>',

    // 通用控件（关闭、新建、缩放、窗口展开/恢复、编辑、箭头、折叠、星标）
    close: `<svg ${S} stroke-width="1.6"><line x1="4" y1="4" x2="12" y2="12"/><line x1="12" y1="4" x2="4" y2="12"/></svg>`,
    check: `<svg ${S} stroke-width="1.6"><polyline points="3 8.5 6.5 12 13 4.5"/></svg>`,
    plus: `<svg ${S} stroke-width="1.6"><line x1="8" y1="3" x2="8" y2="13"/><line x1="3" y1="8" x2="13" y2="8"/></svg>`,
    minus: `<svg ${S} stroke-width="1.6"><line x1="3" y1="8" x2="13" y2="8"/></svg>`,
    edit: `<svg ${S} stroke-width="1.45"><path d="M11.2 2.6a1.45 1.45 0 0 1 2.05 2.05L5.6 12.3 2.5 13.5l1.2-3.1 7.5-7.8z"/></svg>`,
    maximize: `<svg ${S} stroke-width="1.5"><polyline points="9.5 2.5 13.5 2.5 13.5 6.5"/><line x1="9" y1="7" x2="13.5" y2="2.5"/><polyline points="6.5 13.5 2.5 13.5 2.5 9.5"/><line x1="7" y1="9" x2="2.5" y2="13.5"/></svg>`,
    restore: `<svg ${S} stroke-width="1.5"><polyline points="13.5 6.5 9.5 6.5 9.5 2.5"/><line x1="13.5" y1="2.5" x2="9.5" y2="6.5"/><polyline points="2.5 9.5 6.5 9.5 6.5 13.5"/><line x1="2.5" y1="13.5" x2="6.5" y2="9.5"/></svg>`,
    wordWrap: `<svg ${S} stroke-width="1.5"><line x1="2.5" y1="4" x2="13.5" y2="4"/><path d="M2.5 8h8a2 2 0 1 1 0 4H8.5"/><polyline points="10 10.5 8.5 12 10 13.5"/><line x1="2.5" y1="12" x2="5.5" y2="12"/></svg>`,
    image: `<svg ${S} stroke-width="1.45"><rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.6"/><circle cx="5.75" cy="6.25" r="1"/><path d="M13.75 10.5l-2.75-2.75-3.25 3.25-1.75-1.75-3.75 3.75"/></svg>`,
    lock: `<svg ${S} stroke-width="1.45"><rect x="3.5" y="7.25" width="9" height="6.25" rx="1.5"/><path d="M5.5 7.25V5.25a2.5 2.5 0 0 1 5 0v2"/></svg>`,
    arrowUp: `<svg ${S} stroke-width="1.5"><line x1="8" y1="12.5" x2="8" y2="3.5"/><polyline points="4.25 7.25 8 3.5 11.75 7.25"/></svg>`,
    arrowDown: `<svg ${S} stroke-width="1.5"><line x1="8" y1="3.5" x2="8" y2="12.5"/><polyline points="4.25 8.75 8 12.5 11.75 8.75"/></svg>`,
    chevronRight: `<svg ${S} stroke-width="1.6"><polyline points="6 3.5 10.5 8 6 12.5"/></svg>`,
    chevronDown: `<svg ${S} stroke-width="1.6"><polyline points="3.5 6 8 10.5 12.5 6"/></svg>`,
    star: `<svg ${S} stroke-width="1.45"><path d="M8 2.25l1.78 3.6 3.97.58-2.88 2.8.68 3.96L8 11.32l-3.55 1.87.68-3.96-2.88-2.8 3.97-.58L8 2.25z"/></svg>`,
    starFilled:
      '<svg viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.25l1.78 3.6 3.97.58-2.88 2.8.68 3.96L8 11.32l-3.55 1.87.68-3.96-2.88-2.8 3.97-.58L8 2.25z"/></svg>',

    // 文件树、收藏、起始页
    folder: `<svg ${S} stroke-width="1.45"><path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.6l1.35 1.65h4.55a1.5 1.5 0 0 1 1.5 1.5v5.85a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5v-7.5z"/></svg>`,
    folderOpen: `<svg ${S} stroke-width="1.45"><path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.6l1.35 1.65h4.3a1.5 1.5 0 0 1 1.5 1.5v1.1H4.35a1.3 1.3 0 0 0-1.24.92L2.25 11.5V4.25z"/><path d="M2.25 11.75l.9-3.9a1.25 1.25 0 0 1 1.22-.95h8.78a1 1 0 0 1 .97 1.24l-.82 3.46a1.4 1.4 0 0 1-1.36 1.15H3.5a1.25 1.25 0 0 1-1.25-1z"/></svg>`,
    fileText: `<svg ${S} stroke-width="1.45"><path d="M9.5 2.25H4.5A1.5 1.5 0 0 0 3 3.75v8.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5V5.75L9.5 2.25z"/><polyline points="9.25 2.25 9.25 5.75 13 5.75"/><line x1="5.5" y1="8.75" x2="10.5" y2="8.75"/><line x1="5.5" y1="11.25" x2="8.75" y2="11.25"/></svg>`,
    fileOpen: `<svg ${S} stroke-width="1.45"><path d="M9.25 2.25H4.5A1.5 1.5 0 0 0 3 3.75v8.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5V8.5"/><polyline points="9.5 2.5 13.5 2.5 13.5 6.5"/><line x1="8" y1="8" x2="13.25" y2="2.75"/></svg>`,
    rotateCcw: `<svg ${S} stroke-width="1.5"><path d="M3.25 7.5A4.75 4.75 0 1 1 4.6 11.35"/><polyline points="2.5 4.25 3.25 7.5 6.5 6.75"/></svg>`,
    bookOpen: `<svg ${S} stroke-width="1.45"><path d="M2.25 3.5h3.5A2.25 2.25 0 0 1 8 5.75v7.5a1.75 1.75 0 0 0-1.75-1.75h-4v-8z"/><path d="M13.75 3.5h-3.5A2.25 2.25 0 0 0 8 5.75v7.5a1.75 1.75 0 0 1 1.75-1.75h4v-8z"/></svg>`,
  };

  const api = {
    svg: (name) => SVGS[name] || '',
  };

  if (typeof module === 'object') module.exports = api;
  else root.Icons = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
