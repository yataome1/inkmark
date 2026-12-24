// 查找替换栏 UI 控制器（FR-013、specs/025）：选项持久化、防抖查找与替换。
/* global Finder, Registry */
'use strict';

(function (root) {
  const FIND_TOGGLES = {
    'find-case': { option: 'caseSensitive' },
    'find-word': { option: 'wholeWord' },
    'find-regex': { option: 'regex' },
  };

  function create({ el, api, getEditor, isReadOnly, keyLabel, largeDocChars, onSettings }) {
    const findInput = el.querySelector('#find-input');
    const replaceInput = el.querySelector('#replace-input');
    const findCount = el.querySelector('#find-count');

    let keepFindNotice = false;
    let findOptions = { caseSensitive: false, wholeWord: false, regex: false };
    let refreshFindTimer = null;
    let runFindTimer = null;

    const findRendered = () => !getEditor().isSource();
    const findQuery = () => ({ text: findInput.value, ...findOptions });

    function showOptions() {
      for (const [id, { option }] of Object.entries(FIND_TOGGLES)) {
        const btn = el.querySelector(`#${id}`);
        btn.setAttribute('aria-pressed', String(findOptions[option]));
        btn.title = `${Registry.get(id).label} (${keyLabel(Registry.keysOf(id)[0])})`;
      }
    }

    function setOptions(saved) {
      findOptions = { ...findOptions, ...saved };
      showOptions();
    }

    function toggleOption(id) {
      if (el.hidden) return;
      const { option } = FIND_TOGGLES[id];
      findOptions = { ...findOptions, [option]: !findOptions[option] };
      showOptions();
      api.setSettings({ find: findOptions }).then(onSettings);
      runFind();
    }

    /** r 为 null 表示该次查找已过期（被更新的查找取代） */
    function showResult(r) {
      if (!r) return;
      const bad = !!(r.error || r.timeout);
      findInput.classList.toggle('error', bad);
      findCount.classList.toggle('error', bad);
      let text;
      if (!findInput.value) text = '';
      else if (bad) text = r.error || r.timeout;
      else if (r.total) text = `${r.active}/${r.overflow ? `${Finder.LIMIT}+` : r.total}`;
      else text = r.notice || '无结果';
      findCount.textContent = text;
    }

    function refresh() {
      if (keepFindNotice) {
        keepFindNotice = false; // 全部替换后保留“已替换”提示
        return;
      }
      if (!el.hidden) Finder.refresh(getEditor().view, findQuery(), findRendered()).then(showResult);
    }

    function refreshSoon() {
      clearTimeout(refreshFindTimer);
      refreshFindTimer = setTimeout(refresh, getEditor().view.state.doc.length >= largeDocChars ? 600 : 150);
    }

    function runFindNow() {
      clearTimeout(runFindTimer);
      return Finder.search(getEditor().view, findQuery(), findRendered()).then(showResult);
    }

    function runFind() {
      clearTimeout(runFindTimer);
      if (findOptions.regex) runFindTimer = setTimeout(runFindNow, 150);
      else runFindNow();
    }

    function show(withReplace) {
      el.hidden = false;
      el.classList.toggle('with-replace', withReplace);
      const selected = getEditor().getSelectionText();
      if (selected && !selected.includes('\n')) findInput.value = selected;
      findInput.focus();
      findInput.select();
      runFindNow();
    }

    function hide() {
      el.hidden = true;
      clearTimeout(runFindTimer);
      Finder.clear(getEditor().view);
      findCount.textContent = '';
      findInput.classList.remove('error');
      findCount.classList.remove('error');
      getEditor().focus();
    }

    function hideForStart() {
      el.hidden = true;
      findCount.textContent = '';
    }

    async function step(forward) {
      showResult(await Finder.step(getEditor().view, forward, findQuery(), findRendered()));
    }

    const replaceOpen = () => !el.hidden && el.classList.contains('with-replace');

    /** 替换当前一处并跳到下一处（FR-2505）；只读文档不可用（READ_ONLY_BLOCKED） */
    async function replaceOne() {
      if (!findInput.value || isReadOnly()) return;
      const r = await Finder.replaceOne(getEditor().view, findQuery(), replaceInput.value, findRendered());
      if (!r) return;
      if (Finder.isCurrent(getEditor().view)) clearTimeout(refreshFindTimer);
      showResult(r);
      if (r.skipped) findCount.textContent = `已跳过跨格式匹配 · ${findCount.textContent}`;
    }

    async function replaceAll() {
      if (!findInput.value || isReadOnly()) return;
      const r = await Finder.replaceAll(getEditor().view, findQuery(), replaceInput.value, findRendered());
      if (!r) return;
      if (r.error || r.timeout) return showResult(r);
      keepFindNotice = r.replaced > 0;
      findCount.textContent = `已替换 ${r.replaced} 处${r.skipped ? `，跳过 ${r.skipped} 处跨格式匹配` : ''}`;
    }

    findInput.addEventListener('input', runFind);
    findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') step(!e.shiftKey);
    });
    replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
        e.preventDefault();
        replaceOne();
      }
    });
    for (const id of Object.keys(FIND_TOGGLES)) {
      const btn = el.querySelector(`#${id}`);
      btn.addEventListener('mousedown', (e) => e.preventDefault()); // 不夺走输入框焦点
      btn.addEventListener('click', () => toggleOption(id));
    }
    el.querySelector('#find-next').addEventListener('click', () => step(true));
    el.querySelector('#find-prev').addEventListener('click', () => step(false));
    el.querySelector('#find-close').addEventListener('click', hide);
    el.querySelector('#replace-one').addEventListener('click', replaceOne);
    el.querySelector('#replace-all').addEventListener('click', replaceAll);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hide();
    });

    return {
      isHidden: () => el.hidden,
      setOptions,
      show,
      hide,
      hideForStart,
      refresh,
      refreshSoon,
      toggleOption,
      replaceAllOrOpen: () => (replaceOpen() && findInput.value ? replaceAll() : show(true)),
    };
  }

  root.FindBar = { create };
})(this);
