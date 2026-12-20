/* ==========================================================================
 * src/ui/charts.js —— 图表（零依赖：CSS 宽度条形图 + 纯 CSS 进度条）
 * 数据由 Core.Stats.compute() 提供，本文件只负责画。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;

  /**
   * 学科投入时长条形图（按 Core 给出的降序顺序渲染）
   * @param {Array} subjects Core.Stats.compute().subjects
   * @returns {HTMLElement}
   */
  function subjectBars(subjects) {
    var list = (subjects || []).slice();
    var max = list.reduce(function (a, s) { return Math.max(a, s.actualMin || 0); }, 0);
    var wrap = h('div', { class: 'bars', role: 'img',
      'aria-label': '各学科实际投入时长降序条形图' });

    if (!list.length) {
      wrap.appendChild(h('div', { class: 'empty', text: '暂无学科数据：生成排程并记录执行后自动统计' }));
      return wrap;
    }

    list.forEach(function (s) {
      var ratio = max > 0 ? (s.actualMin || 0) / max : 0;
      var width = Math.max(0, Math.min(100, Math.round(ratio * 100)));
      var color = global.App.fmt.subjectColor(s.subject);
      var row = h('div', { class: 'bar', title: s.subject + '：实际 ' + (s.actualMin || 0) + ' 分 / 计划 ' + (s.plannedMin || 0) + ' 分，完成 ' + (s.doneCount || 0) + '/' + (s.taskCount || 0) + ' 项' }, [
        h('span', { class: 'lab' }, [
          h('i', { class: 'dot', style: 'background:' + color }),
          s.subject
        ]),
        h('span', { class: 'track' }, [
          h('i', { class: 'fill', style: 'width:' + width + '%;background:' + color + ';display:block' })
        ]),
        h('span', { class: 'val', text: (s.actualMin || 0) + ' 分' })
      ]);
      wrap.appendChild(row);
    });
    return wrap;
  }

  /**
   * 进度条（已排 / 可用）
   * @param {number} ratio 0~1
   */
  function loadBar(ratio) {
    var pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
    return h('span', { class: 'loadbar', 'aria-hidden': 'true' }, [
      h('i', { style: 'width:' + Math.round(pct) + '%' })
    ]);
  }

  global.Charts = { subjectBars: subjectBars, loadBar: loadBar };
})(window);
