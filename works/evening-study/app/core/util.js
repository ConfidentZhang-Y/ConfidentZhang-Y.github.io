/**
 * Core.Util —— 通用小工具
 * 浏览器：window.Core.Util；Node：require('./util.js')
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Util = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  let seq = 0;

  /** 生成短 id：uid('t') -> 't_lq3f9a1b' */
  function uid(prefix) {
    seq += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return (prefix || 'id') + '_' + Date.now().toString(36) + rand + seq.toString(36);
  }

  /** 渲染前的 HTML 转义（所有用户输入都必须过这里） */
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  /** 0.834 -> "83%" */
  function fmtPct(ratio) {
    if (!isFinite(ratio) || ratio <= 0) return '0%';
    return Math.round(ratio * 100) + '%';
  }

  /** 深拷贝（数据量小，JSON 足够） */
  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /** 粗略显示宽度：CJK 字符按 2 计，用于等宽文本对齐 */
  function strWidth(text) {
    let width = 0;
    for (const ch of String(text)) {
      width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1;
    }
    return width;
  }

  /** 按显示宽度右补空格 */
  function padEndWidth(text, width) {
    const pad = Math.max(0, width - strWidth(text));
    return String(text) + ' '.repeat(pad);
  }

  /** 稳定排序：先按 key 提取器，全部相等时保持原序 */
  function sortBy(list, keyOf, dir) {
    const sign = dir === 'desc' ? -1 : 1;
    return list
      .map((item, index) => ({ item, index }))
      .sort((a, b) => {
        const ka = keyOf(a.item);
        const kb = keyOf(b.item);
        if (ka < kb) return -1 * sign;
        if (ka > kb) return 1 * sign;
        return a.index - b.index;
      })
      .map((entry) => entry.item);
  }

  return {
    uid,
    escapeHtml,
    clamp,
    fmtPct,
    clone,
    strWidth,
    padEndWidth,
    sortBy
  };
});
