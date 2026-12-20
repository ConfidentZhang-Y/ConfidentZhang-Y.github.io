/* ==========================================================================
 * src/ui/views/home.js —— 首页（总览）
 * 只做"聚合展示 + 快捷入口"，不引入任何新规则：
 *   数字来自 Core.Stats / Core.Scheduler，交互只是跳到对应页签。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;
  var App = global.App;
  var Api = global.Api;

  function go(tab) {
    if (App && typeof App.go === 'function') App.go(tab);
  }

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  function dateLabel(dateStr) {
    var parts = String(dateStr || '').split('-');
    if (parts.length !== 3) return dateStr || '';
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return parts[1] + '-' + parts[2] + ' ' + (WEEK[d.getDay()] || '');
  }

  function render(root) {
    var store = App.store();
    var stats = Api.stats(store);
    var run = App.runResult();
    var today = Api.time.todayStr();

    root.appendChild(hero(store, stats, run, today));
    root.appendChild(h('div', { class: 'home-grid' }, [
      todayTimeline(store, run, today),
      h('div', { class: 'stack' }, [
        subjectsMini(stats),
        reviewMini(stats)
      ])
    ]));
  }

  /* ---------------- 顶部主卡 ---------------- */
  function hero(store, stats, run, today) {
    var tasks = store.tasks || [];
    var todayPlans = (run.plans || []).filter(function (p) { return p.date === today; });

    var actions = h('div', { class: 'row', style: 'margin-top:16px' }, [
      h('button', { class: 'btn primary', type: 'button', on: { click: function () { go('schedule'); } } }, '⚡ 去生成排程'),
      h('button', { class: 'btn', type: 'button', on: { click: function () { go('tasks'); } } }, '＋ 录入任务'),
      h('button', { class: 'btn', type: 'button', on: { click: function () { go('review'); } } }, '查看复盘')
    ]);

    return h('div', { class: 'card home-hero' }, [
      h('div', { class: 'card-b' }, [
        h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;gap:16px' }, [
          h('div', {}, [
            h('div', { class: 'muted', style: 'font-size:12.5px;letter-spacing:.06em', text: dateLabel(today) + ' · 晚自习' }),
            h('h2', { style: 'margin:6px 0 0;font-size:24px;letter-spacing:-.01em', text: greeting() }),
            h('div', { style: 'margin-top:6px' }, summaryLines(tasks.length, todayPlans.length, stats).map(function (line) {
              return h('div', { class: 'muted', style: 'font-size:13.5px', text: line });
            }))
          ]),
          h('div', { class: 'home-stats' }, [
            stat('任务', tasks.length + ' 项'),
            stat('今日排程', todayPlans.length + ' 项'),
            stat('完成率', Math.round(stats.taskRate * 100) + '%')
          ])
        ]),
        actions
      ])
    ]);
  }

  function greeting() {
    var hour = new Date().getHours();
    if (hour < 11) return '今天想先做什么？';
    if (hour < 18) return '晚自习开始前，先排一下';
    return '开始今晚的自习吧';
  }

  function summaryLines(taskCount, todayPlanCount, stats) {
    if (!taskCount) return ['还没有任务。先录入今晚要做的几件事，再回来排程。'];
    if (!todayPlanCount) return ['今天还没有排程，共 ' + taskCount + ' 项任务待安排。'];
    // 两行分属两个口径，必须写清楚"今天"和"本周"，否则 4 项/14 项并排会让人误解
    return [
      '今天排了 ' + todayPlanCount + ' 项',
      '本周 ' + stats.plannedCount + ' 项中已完成 ' + stats.doneCount + ' 项 · 实际投入 ' + Api.time.fmtDur(stats.actualMin)
    ];
  }

  function stat(label, value) {
    return h('div', { class: 'home-stat' }, [
      h('div', { class: 'k', text: label }),
      h('div', { class: 'v', text: value })
    ]);
  }

  /* ---------------- 今日安排 ---------------- */
  function todayTimeline(store, run, today) {
    var taskById = {};
    (store.tasks || []).forEach(function (t) { taskById[t.id] = t; });
    var plans = (run.plans || [])
      .filter(function (p) { return p.date === today; })
      .sort(function (a, b) { return a.startMin - b.startMin; })
      .slice(0, 6);

    var body = h('div', { class: 'card-b' });
    if (!plans.length) {
      body.appendChild(h('div', { class: 'empty' }, [
        '今天还没有排程。',
        h('div', { style: 'margin-top:10px' }, [
          h('button', { class: 'btn primary sm', type: 'button', on: { click: function () { go('schedule'); } } }, '现在就排')
        ])
      ]));
    } else {
      plans.forEach(function (p) {
        var t = taskById[p.taskId] || {};
        body.appendChild(h('div', { class: 'plan' }, [
          h('i', { class: 'rail', style: 'background:' + (Api.colorOf ? Api.colorOf(t.subject || '') : '#8A9099') }),
          h('div', { class: 't', text: Api.time.fmtHHMM(p.startMin) + '–' + Api.time.fmtHHMM(p.endMin) }),
          h('div', { class: 'body' }, [
            h('div', { class: 'name', text: t.name || '（任务已删除）' }),
            h('div', { class: 'meta' }, [
              h('span', { text: (t.subject || '未分类') + ' · ' + (p.endMin - p.startMin) + ' 分' })
            ])
          ]),
          h('div', { class: 'dur', text: (p.endMin - p.startMin) + '′' })
        ]));
      });
    }

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['今日安排', h('span', { class: 'sub', text: plans.length + ' 项' })]),
        h('button', { class: 'btn sm', type: 'button', on: { click: function () { go('schedule'); } } }, '全部')
      ]),
      body
    ]);
  }

  /* ---------------- 学科投入 ---------------- */
  function subjectsMini(stats) {
    var list = (stats.subjects || []).filter(function (s) { return s.actualMin > 0 || s.plannedMin > 0; }).slice(0, 5);
    var max = list.reduce(function (m, s) { return Math.max(m, s.actualMin); }, 0) || 1;
    var body = h('div', { class: 'card-b' });

    if (!list.length) {
      body.appendChild(h('div', { class: 'muted', style: 'font-size:13px', text: '还没有执行记录，完成一项后这里会出现学科投入。' }));
    } else {
      body.appendChild(h('div', { class: 'bars' }, list.map(function (s) {
        return h('div', { class: 'bar' }, [
          h('span', { class: 'lab', text: s.subject }),
          h('span', { class: 'track' }, [
            h('i', { class: 'fill', style: 'display:block;width:' + Math.round((s.actualMin / max) * 100) + '%;background:' + (s.color || '#1D5C4D') })
          ]),
          h('span', { class: 'val', text: s.actualMin + ' 分' })
        ]);
      })));
    }

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [h('h2', {}, ['学科投入', h('span', { class: 'sub', text: '按实际用时' })])]),
      body
    ]);
  }

  /* ---------------- 复盘摘要 ---------------- */
  function reviewMini(stats) {
    var text = stats.plannedCount
      ? (stats.weeklyReview || '').slice(0, 96) + '…'
      : '完成几项任务后，这里会生成一段可以粘贴到周记里的复盘。';
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['复盘摘要']),
        h('button', { class: 'btn sm', type: 'button', on: { click: function () { go('review'); } } }, '展开')
      ]),
      h('div', { class: 'card-b' }, [
        h('div', { class: 'review', style: 'font-size:13px', text: text })
      ])
    ]);
  }

  window.Views = window.Views || {};
  window.Views.home = { render: render };
})(window);
