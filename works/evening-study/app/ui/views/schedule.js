/* ==========================================================================
 * src/ui/views/schedule.js —— 页签②：自动排程
 * 依赖：Core.Scheduler.run/apply/order、Core.Validate.store
 * 规则原文必须展示；冲突 error 红 / warning 黄，每条带「建议：」。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;
  var App = global.App;
  var C = null; // 本次渲染的 ctx

  function ctxStore() { return (C && C.store) || App.store(); }
  function ctxSave(next, msg) { return C && C.save ? C.save(next, msg) : App.save(next, msg); }
  function ctxToast(msg, kind) { return C && C.toast ? C.toast(msg, kind) : App.toast(msg, kind); }
  function ctxConfirm(opts) { return C && C.confirm ? C.confirm(opts) : App.showConfirm(opts); }
  function ctxRefresh() { return C && C.refresh ? C.refresh() : App.render(); }

  // 排程规则原文由 Core 提供（Core.Scheduler.STRATEGIES），界面只负责展示；
  // 具体用哪条由用户选，切换后重新渲染规则条与时间轴。

  var BLOCK_CODES = [
    'SLOT_OVERLAP', 'TIME_FORMAT', 'TIME_END_NOT_AFTER_START',
    'SLOT_ZERO_LENGTH', 'CROSS_MIDNIGHT_FLAG_MISMATCH'
  ];

  var REASON_TEXT = {
    NO_SLOTS: '没有可用时段',
    NO_FIT: '没有能容纳它的连续时段',
    OVER_CAPACITY: '可用时长已经用完'
  };

  function render(root, ctx) {
    C = ctx || null;
    var store = ctxStore();
    var run = App.runResult();

    root.appendChild(rulesBar());
    root.appendChild(toolbar(run));
    root.appendChild(h('div', { class: 'split' }, [
      timelineCard(store, run),
      h('div', { class: 'stack' }, [
        overviewNote(run),
        conflictsCard(run),
        unplacedCard(store, run),
        orderCard(store)
      ])
    ]));
  }

  /* ---------------- 规则条 ---------------- */
  function currentStrategy() {
    var id = App.strategy ? App.strategy() : 'deadline';
    var list = Api.strategies();
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id === id) return list[i];
    }
    return list[0];
  }

  function rulesBar() {
    var current = currentStrategy();
    var kids = [h('span', { class: 'r strong' }, ['排程依据：' + current.label])];
    current.rules.forEach(function (text, i) {
      if (i > 0) kids.push(h('span', { class: 'arrow', text: '→' }));
      kids.push(h('span', { class: 'r' }, [h('b', { text: String(i + 1) }), text]));
    });
    return h('div', { class: 'rules', style: 'margin-bottom:16px' }, kids);
  }

  /* ---------------- 排程依据选择 ---------------- */
  function strategySelect() {
    var list = Api.strategies();
    var select = h('select', {
      'aria-label': '排程依据',
      style: 'padding:7px 10px;font-size:13px',
      on: {
        change: function (e) {
          App.setStrategy(e.target.value);
          App.render();
        }
      }
    }, list.map(function (item) {
      return h('option', { value: item.id, text: item.label + ' · ' + item.hint });
    }));
    select.value = currentStrategy().id;
    return h('label', { class: 'inline-field' }, [
      h('span', { class: 'k', text: '排程依据' }),
      select
    ]);
  }

  /* ---------------- 操作栏 ---------------- */
  function toolbar(run) {
    var sum = run.summary;
    return h('div', { class: 'toolbar' }, [
      strategySelect(),
      h('button', { class: 'btn primary', type: 'button', on: { click: generate } }, '⚡ 生成排程'),
      h('button', { class: 'btn', type: 'button', on: { click: clearPlans } }, '清空排程'),
      h('div', { class: 'spacer' }),
      h('span', {
        class: 'muted', style: 'font-size:12.5px',
        text: '已排 ' + sum.placedCount + ' 项 · ' + sum.placedMin + ' 分 / 可用 ' + sum.availableMin +
          ' 分 · 利用率 ' + App.fmt.pct(sum.utilization)
      })
    ]);
  }

  /* ---------------- 时间轴 ---------------- */
  function timelineCard(store, run) {
    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['时间轴', h('span', { class: 'sub', text: '按日期分组，颜色=学科' })])
    ]);
    var body = h('div', { class: 'card-b' });

    var slotsByDate = {};
    (store.slots || []).forEach(function (s) {
      if (!slotsByDate[s.date]) slotsByDate[s.date] = { slotMin: 0, count: 0 };
      var r = Api.time.slotRange(s);
      if (r && r.ok) slotsByDate[s.date].slotMin += (r.endMin - r.startMin);
      slotsByDate[s.date].count += 1;
    });

    var dayMap = {};
    Object.keys(slotsByDate).forEach(function (d) {
      dayMap[d] = { date: d, plans: [], slotMin: slotsByDate[d].slotMin, slotCount: slotsByDate[d].count };
    });
    var taskById = {};
    (store.tasks || []).forEach(function (t) { taskById[t.id] = t; });
    (run.plans || []).forEach(function (p) {
      if (!dayMap[p.date]) dayMap[p.date] = { date: p.date, plans: [], slotMin: 0, slotCount: 0 };
      dayMap[p.date].plans.push(p);
    });

    var days = Object.keys(dayMap).sort();
    if (!days.length) {
      body.appendChild(h('div', { class: 'empty' }, [
        '还没有排程。先在「① 任务与时段」录入任务与可用时段，再点上方 ',
        h('b', { text: '⚡ 生成排程' }),
        '。'
      ]));
      return h('div', { class: 'card' }, [head, body]);
    }

    var records = {};
    (store.records || []).forEach(function (r) { records[r.planId] = r; });

    days.forEach(function (d) {
      var day = dayMap[d];
      var plans = day.plans.slice().sort(function (a, b) {
        return a.startMin - b.startMin;
      });
      var placedMin = plans.reduce(function (a, p) { return a + (p.endMin - p.startMin); }, 0);
      var ratio = day.slotMin ? placedMin / day.slotMin : 0;

      var dayEl = h('div', { class: 'day' }, [
        h('div', { class: 'day-h' }, [
          h('span', { class: 'd', text: App.fmt.dateWeek(d) }),
          h('span', {
            class: 'load',
            text: '已排 ' + App.fmt.hm(placedMin) + ' / 可用 ' + App.fmt.hm(day.slotMin)
          }),
          global.Charts.loadBar(ratio),
          day.slotCount
            ? h('span', { class: 'muted', style: 'font-size:11.5px', text: day.slotCount + ' 个时段' })
            : h('span', { class: 'tag mid', text: '无可用时段' })
        ])
      ]);

      if (!plans.length) {
        dayEl.appendChild(h('div', { class: 'empty', style: 'padding:16px' },
          '该时段空闲 · 共 ' + day.slotMin + ' 分钟，可把后面的任务挪过来'));
      } else {
        plans.forEach(function (p) {
          var t = taskById[p.taskId];
          var rec = records[p.id];
          var time = App.fmt.planTimeShort(p);
          var times = time.text + (time.nextDay ? '' : '');
          var badge = rec
            ? (rec.status === 'done'
              ? h('span', { class: 'pill p-done', text: '已完成 · 实 ' + (rec.actualMin || 0) + ' 分' })
              : h('span', { class: 'pill p-miss', text: '未完成' }))
            : h('span', { class: 'pill p-miss', text: '未记录' });

          dayEl.appendChild(h('div', {
            class: 'plan',
            title: (t ? t.subject + ' · ' + t.name : '任务已删除') + '，' +
              Api.time.fmtHHMM(p.startMin) + '–' + Api.time.fmtHHMM(p.endMin) +
              '（' + (p.endMin - p.startMin) + ' 分钟）'
          }, [
            h('i', { class: 'rail', style: 'background:' + App.fmt.subjectColor(t ? t.subject : '') }),
            h('div', { class: 't' }, [times, time.nextDay ? h('span', { class: 'muted', text: ' 次日' }) : null]),
            h('div', { class: 'body' }, [
              h('div', { class: 'name', text: t ? t.name : '（任务已删除）' }),
              h('div', { class: 'meta' }, [
                h('span', { text: (t ? t.subject : '未分类') + ' · ' + (p.endMin - p.startMin) + ' 分' }),
                badge
              ])
            ]),
            h('div', { class: 'dur', text: (p.endMin - p.startMin) + '′' })
          ]));
        });
      }
      body.appendChild(dayEl);
    });

    return h('div', { class: 'card' }, [head, body]);
  }

  /* ---------------- 总览提示 ---------------- */
  function overviewNote(run) {
    var errs = (run.conflicts || []).filter(function (c) { return c.severity === 'error'; });
    var warns = (run.conflicts || []).filter(function (c) { return c.severity === 'warning'; });
    var sum = run.summary;

    if (!errs.length && !warns.length) {
      return h('div', { class: 'note ok' }, [
        h('span', { class: 'ico', text: '✓' }),
        h('div', { class: 'body' }, [
          h('b', { text: '无冲突：' }),
          '任务总用时 ' + sum.totalEstMin + ' 分 ≤ 可用 ' + sum.availableMin +
            ' 分，无时段重叠，无重复安排。'
        ])
      ]);
    }
    var isErr = errs.length > 0;
    return h('div', { class: 'note ' + (isErr ? 'err' : 'warn') }, [
      h('span', { class: 'ico', text: isErr ? '✕' : '!' }),
      h('div', { class: 'body' }, [
        h('b', { text: isErr ? '发现 ' + errs.length + ' 个错误' : '有 ' + warns.length + ' 条提醒' }),
        '：' + (isErr ? '必须先修正下方错误才能排程。' : '排程可执行，但建议先确认。') +
          (warns.length && isErr ? '另有 ' + warns.length + ' 条提醒。' : '')
      ])
    ]);
  }

  /* ---------------- 冲突与建议 ---------------- */
  function conflictsCard(run) {
    var conflicts = (run.conflicts || []).slice();
    // 没有冲突时整卡不渲染：上方绿色提示条已经说明"无冲突"，再放一个空卡是重复噪音
    if (!conflicts.length) return null;
    // error 在前
    conflicts.sort(function (a, b) {
      var sa = a.severity === 'error' ? 0 : 1, sb = b.severity === 'error' ? 0 : 1;
      return sa - sb;
    });

    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['冲突与建议', h('span', { class: 'sub', text: conflicts.length + ' 条' })])
    ]);
    var body = h('div', { class: 'card-b stack tight' });

    conflicts.forEach(function (c) {
      var cls = c.severity === 'error' ? 'err' : 'warn';
      body.appendChild(h('div', { class: 'note ' + cls }, [
        h('span', { class: 'ico', text: c.severity === 'error' ? '✕' : '!' }),
        h('div', { class: 'body' }, [
          h('div', {}, [h('b', { text: c.code + '：' }), c.message]),
          c.fix ? h('div', { style: 'margin-top:3px', text: '建议：' + c.fix }) : null
        ])
      ]));
    });
    return h('div', { class: 'card' }, [head, body]);
  }

  /* ---------------- 未排入任务 ---------------- */
  function unplacedCard(store, run) {
    var unplaced = run.unplaced || [];
    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['未排入任务', h('span', { class: 'sub', text: unplaced.length + ' 项' })])
    ]);
    var body = h('div', { class: 'card-b stack tight' });
    var taskById = {};
    (store.tasks || []).forEach(function (t) { taskById[t.id] = t; });

    if (!unplaced.length) {
      body.appendChild(h('div', { class: 'muted', style: 'font-size:13px', text: '✓ 全部任务都已排入时间轴。' }));
    } else {
      unplaced.forEach(function (u) {
        var t = taskById[u.taskId];
        body.appendChild(h('div', { class: 'note warn' }, [
          h('span', { class: 'ico', text: '!' }),
          h('div', { class: 'body' }, [
            h('div', {}, [
              h('b', { text: (t ? t.subject + ' · ' + t.name : u.taskId) }),
              '（需 ' + (u.needMin || (t && t.estMin) || 0) + ' 分钟）'
            ]),
            h('div', { style: 'margin-top:3px', text: '原因：' + (REASON_TEXT[u.reason] || u.reason) }),
            u.suggestion ? h('div', { style: 'margin-top:2px', text: '建议：' + u.suggestion }) : null
          ])
        ]));
      });
    }
    return h('div', { class: 'card' }, [head, body]);
  }

  /* ---------------- 排程顺序 ---------------- */
  function orderCard(store) {
    var ordered = Api.order(store.tasks || [], App.strategy ? App.strategy() : 'deadline');
    var body = h('div', { class: 'card-b tight' });
    if (!ordered.length) {
      body.appendChild(h('div', { class: 'empty', text: '还没有任务' }));
    } else {
      body.appendChild(h('div', { class: 'table-wrap' }, [
        h('table', {}, [
          h('tbody', {}, ordered.map(function (t, i) {
            return h('tr', {}, [
              h('td', { class: 'num muted', style: 'width:28px', text: String(i + 1) }),
              h('td', { text: t.subject + ' · ' + t.name }),
              h('td', { class: 'num muted', text: (t.estMin || 0) + '′' })
            ]);
          }))
        ])
      ]));
    }
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [h('h2', {}, ['排程顺序（按规则）'])]),
      body
    ]);
  }

  /* ---------------- 操作 ---------------- */
  function generate() {
    var store = ctxStore();
    if (!(store.slots || []).length) {
      ctxToast('还没有可用时段，请先到「① 任务与时段」添加', 'warn');
      return;
    }
    var result = Api.run(store, App.strategy ? App.strategy() : 'deadline');
    var blockers = (result.conflicts || []).filter(function (c) {
      return c.severity === 'error' && BLOCK_CODES.indexOf(c.code) >= 0;
    });
    if (blockers.length) {
      ctxToast('有 ' + blockers.length + ' 个时段错误必须先修正：' + blockers[0].message, 'err');
      return;
    }
    var next = Api.apply(store, result);
    App.invalidate();
    ctxSave(next, '排程已生成：排入 ' + result.summary.placedCount + ' 项' +
      (result.unplaced.length ? '，' + result.unplaced.length + ' 项未排入' : ''));
  }

  function clearPlans() {
    var store = ctxStore();
    if (!(store.plans || []).length) {
      ctxToast('当前没有排程可清空', 'warn');
      return;
    }
    ctxConfirm({
      title: '清空全部排程？',
      danger: true,
      okText: '清空排程',
      body: [
        h('div', { text: '将删除 ' + store.plans.length + ' 条排程，以及对应的 ' + (store.records || []).length + ' 条执行记录。' }),
        h('div', { class: 'muted', style: 'margin-top:6px', text: '任务与可用时段会保留，可以随时重新生成。' })
      ]
    }).then(function (ok) {
      if (!ok) return;
      var next = JSON.parse(JSON.stringify(store));
      next.plans = [];
      next.records = [];
      ctxSave(next, '已清空排程，任务与时段已保留');
    });
  }

  global.Views = global.Views || {};
  global.Views.schedule = { render: render };
})(window);
