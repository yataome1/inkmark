// Web Worker（specs/025）：字数与大纲（FR-2503）、用户正则的查找（FR-2506）都在这里算，不占输入线程。
// 正则可能灾难性回溯：主线程超时后直接 terminate 本 Worker 再新建，因此查找与字数各用一个实例。
/* global importScripts, TextUtils, SearchQuery, FindUtils */
'use strict';

importScripts('text-utils.js', 'search-query.js', 'find-utils.js');

self.onmessage = (e) => {
  const { id, type } = e.data;
  if (type === 'panels') {
    const { text } = e.data;
    const { words, chars } = TextUtils.countWords(text);
    self.postMessage({ id, words, chars, headings: TextUtils.parseHeadings(text) });
  } else if (type === 'find') {
    // RegExp 子类经结构化克隆会丢失，故传查找条件在此重新编译
    const { query, text, limit, rendered } = e.data;
    const { re, error } = SearchQuery.compile(query);
    if (error || !re) self.postMessage({ id, error: error || null, matches: [], overflow: false, crossLine: false });
    else self.postMessage({ id, ...FindUtils.collectMatches(text, re, { limit, rendered }) });
  }
};
