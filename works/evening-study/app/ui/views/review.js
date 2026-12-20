/* ==========================================================================
 * src/ui/views/review.js —— 页签③：执行与复盘
 * 依赖：Core.Stats.compute / weekReview、Core.Execution（写入执行记录）、plans
 * 图表全部 CSS/内联实现，无外部库。
 *
 * v2 改动（Dev-C）：
 *  1. 记录写入/清除改走 Core.Execution（契约 §8），Api 仅在 Core 缺失时兜底；
 *  2. 执行记录按日期分组，多天排程不再混淆（原来只有 HH:MM，跨天无法区分）；
 *  3. 表格下方加当日小结（完成/未完成/未记录），并支持一键清空当日记录；
 *  4. 实际用时输入补上限校验、min/max 提示与 aria 描述；
 *  5. 空状态与删除任务的兜底文案统一，避免出现「未分类」空白行。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;
  var App = global.App;

  var MAX_ACTUAL_MIN = 24 * 60; // 一天 1440 分钟，超过视为误输入

  function render(root, ctx) {
    var store = (ctx && ctx.store) || App.store();
    var plans = (store.plans || []).slice().sort(function (a, b) {
      return a.date === b.date ? a.startMin - b.startMin : (a.date < b.date ? -1 : 1);
    });
    var stats = (ctx && ctx.stats) || Api.stats(store);

    // 左右两栏高度尽量接近：左栏放记录表（最长），右栏放学科图 + 复盘 + 文本条形图。
    // Dev-C 给记录表加了汇总行后左栏变高，条形图再放左栏会被挤出首屏，故移到右栏末尾。
    root.appendChild(kpis(store, stats));
    root.appendChild(h('div', { class: 'split' }, [
      h('div', { class: 'stack' }, [
        recordsCard(store, plans)
      ]),
      h('div', { class: 'stack' }, [
        subjectsCard(stats),
        reviewCard(stats),
        barTextCard(stats)
      ])
    ]));
  }

  /* ---------------- Core.Execution 适配（契约 §8） ---------------- */
  function executionCore() {
    var core = global.Core && global.Core.Execution;
    return core && typeof core.upsertRecord === 'function' ? core : null;
  }

  function writeRecord(store, patch) {
    var core = executionCore();
    if (core) {
      try {
        return core.upsertRecord(store, patch);
      } catch (err) {
        App.toast('记录写入失败：' + (err && err.message ? err.message : err), 'err');
        return store;
      }
    }
    return Api.upsertRecord(store, patch); // Core 未就绪时兜底
  }

  function dropRecord(store, planId) {
    var core = executionCore();
    if (core && typeof core.removeRecord === 'function') {
      try {
        return core.removeRecord(store, planId);
      } catch (err) {
        App.toast('清除记录失败：' + (err && err.message ? err.message : err), 'err');
        return store;
      }
    }
    var next = JSON.parse(JSON.stringify(store));
    next.records = (next.records || []).filter(function (r) { return r.planId !== planId; });
    return next;
  }

  function recordOf(store, planId) {
    var list = (store.records || []).filter(function (r) { return r.planId === planId; });
    return list[0] || null;
  }

  /* ---------------- KPI ---------------- */
  function kpi(label, value, unit, desc) {
    var v = h('div', { class: 'v' }, [String(value)]);
    if (unit) v.appendChild(h('small', { text: unit }));
    return h('div', { class: 'kpi' }, [
      h('div', { class: 'k', text: label }),
      v,
      h('div', { class: 'd', text: desc })
    ]);
  }

  function oversOf(store, stats) {
    if (Array.isArray(stats.overs)) {
      // Core 提供 overs 时以 Core 为准，这里只做字段名归一（overMin → over）
      return stats.overs.map(function (item) {
        return {
          planId: item.planId,
          subject: item.subject || '未分类',
          name: item.name || '',
          over: item.overMin != null ? item.overMin : item.over
        };
      });
    }
    // 兜底：Core 版本较旧时自行比较（仅展示用，不改变统计口径）
    var recByPlan = {};
    (store.records || []).forEach(function (r) { recByPlan[r.planId] = r; });
    var taskById = {};
    (store.tasks || []).forEach(function (t) { taskById[t.id] = t; });
    var out = [];
    (store.plans || []).forEach(function (p) {
      var rec = recByPlan[p.id];
      if (!rec || rec.status !== 'done') return;
      var over = (rec.actualMin || 0) - (p.endMin - p.startMin);
      if (over > 0) {
        var t = taskById[p.taskId] || {};
        out.push({ subject: t.subject || '未分类', name: t.name || '', over: over });
      }
    });
    return out;
  }

  function kpis(store, stats) {
    var overs = oversOf(store, stats);
    var diff = stats.planMin - stats.actualMin;
    var diffText = !stats.plannedCount
      ? '还没有排程数据'
      : diff > 0 ? '比计划少 ' + diff + ' 分钟'
        : diff < 0 ? '比计划多 ' + (-diff) + ' 分钟'
          : '与计划持平';

    var worst = overs.slice().sort(function (a, b) { return b.over - a.over; })[0];

    // 时长完成率封顶 100%：超额部分不在大数字上体现，改为在副标题里如实标注「超时 N 分（按 100% 计）」，
    // 这样既符合「完成率不超过 100%」的直觉，也不会把超时信息藏掉。
    var rawRate = Math.max(0, stats.minuteRate || 0);
    var cappedRate = Math.min(1, rawRate);
    var overMin = Math.max(0, stats.actualMin - stats.planMin);
    var rateDesc = '实际 ' + App.fmt.hm(stats.actualMin) + ' / 计划 ' + App.fmt.hm(stats.planMin) +
      (overMin > 0 ? ' · 超时 ' + overMin + ' 分（按 100% 计）' : '');

    return h('div', { class: 'kpis' }, [
      kpi('计划完成率', Math.round(stats.taskRate * 100), '%',
        stats.doneCount + ' / ' + stats.plannedCount + ' 项' +
        (stats.unrecordedCount ? ' · ' + stats.unrecordedCount + ' 项未记录' : '')),
      kpi('时长完成率', Math.round(cappedRate * 100), '%', rateDesc),
      kpi('实际投入', App.fmt.hm(stats.actualMin), '', diffText),
      kpi('超时任务', overs.length, ' 项',
        worst ? worst.subject + ' 超出 ' + worst.over + ' 分钟' : (stats.plannedCount ? '暂无超时，节奏稳' : '暂无数据'))
    ]);
  }

  /* ---------------- 执行记录 ---------------- */
  function weekdayOf(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return '周' + '日一二三四五六'.charAt(d.getDay());
  }

  function recordsCard(store, plans) {
    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['执行记录', h('span', { class: 'sub', text: '勾选状态并填写实际用时' })])
    ]);
    var body = h('div', { class: 'card-b tight' });

    if (!plans.length) {
      body.appendChild(h('div', { class: 'empty' }, [
        '还没有排程可以记录。先去「② 自动排程」点 ',
        h('b', { text: '⚡ 生成排程' }),
        '。'
      ]));
      return h('div', { class: 'card' }, [head, body]);
    }

    var taskById = {};
    (store.tasks || []).forEach(function (t) { taskById[t.id] = t; });
    var recByPlan = {};
    (store.records || []).forEach(function (r) { recByPlan[r.planId] = r; });

    // 按日期分组：多天排程时只显示 HH:MM 会分不清是哪天
    var groups = [];
    var groupIndex = {};
    plans.forEach(function (p) {
      var key = String(p.date || '');
      if (!(key in groupIndex)) {
        groupIndex[key] = groups.length;
        groups.push({ date: key, plans: [], done: 0, skipped: 0, unrecorded: 0 });
      }
      var g = groups[groupIndex[key]];
      g.plans.push(p);
      var rec0 = recByPlan[p.id];
      if (!rec0) g.unrecorded += 1;
      else if (rec0.status === 'done') g.done += 1;
      else g.skipped += 1;
    });

    var rows = [];
    groups.forEach(function (g) {
      rows.push(h('tr', { class: 'grp' }, [
        h('td', { colspan: '4' }, [
          h('b', { text: g.date + ' ' + weekdayOf(g.date) }),
          h('span', {
            class: 'muted',
            style: 'margin-left:8px;font-size:12px',
            text: '共 ' + g.plans.length + ' 项 · 完成 ' + g.done +
              (g.skipped ? ' · 未完成 ' + g.skipped : '') +
              (g.unrecorded ? ' · 未记录 ' + g.unrecorded : '')
          })
        ])
      ]));
      g.plans.forEach(function (p) {
        rows.push(recordRow(p, taskById, recByPlan));
      });
    });

    body.appendChild(h('div', { class: 'table-wrap' }, [
      h('table', {}, [
        h('thead', {}, [h('tr', {}, [
          h('th', { text: '时间' }), h('th', { text: '任务' }),
          h('th', { text: '状态' }), h('th', { class: 'num', text: '实际用时' })
        ])]),
        h('tbody', {}, rows)
      ])
    ]));

    // 小结 + 一键清空当日记录
    var total = recordsSummary(store, plans);
    var foot = h('div', {
      class: 'row',
      style: 'justify-content:space-between;align-items:center;margin-top:10px'
    }, [
      h('div', {
        class: 'muted',
        style: 'font-size:12.5px',
        text: '共 ' + plans.length + ' 项排程 · 已完成 ' + total.done +
          ' · 未完成 ' + total.skipped + ' · 未记录 ' + total.unrecorded
      }),
      h('button', {
        class: 'btn sm', type: 'button',
        title: '清空列表中全部执行记录（不影响任务与排程）',
        on: { click: function () { clearAllRecords(plans); } }
      }, '清空全部记录')
    ]);
    body.appendChild(foot);

    return h('div', { class: 'card' }, [head, body]);
  }

  function recordsSummary(store, plans) {
    var recByPlan = {};
    (store.records || []).forEach(function (r) { recByPlan[r.planId] = r; });
    var out = { done: 0, skipped: 0, unrecorded: 0 };
    plans.forEach(function (p) {
      var rec = recByPlan[p.id];
      if (!rec) out.unrecorded += 1;
      else if (rec.status === 'done') out.done += 1;
      else out.skipped += 1;
    });
    return out;
  }

  function recordRow(p, taskById, recByPlan) {
    var t = taskById[p.taskId] || { subject: '未分类', name: '（任务已删除）' };
    var rec = recByPlan[p.id];
    var time = App.fmt.planTimeShort(p);
    var recId = 'min-' + p.id;

    var input = h('input', {
      type: 'text', inputmode: 'numeric', class: 'w-min', style: 'width:64px',
      id: recId,
      value: rec && rec.actualMin !== undefined ? String(rec.actualMin) : '',
      placeholder: '—',
      title: '实际用时（分钟，0~1440）；留空表示未记录，填写后默认记为已完成',
      'aria-label': (t.subject + ' ' + t.name + ' 的实际用时（分钟）'),
      'aria-describedby': recId + '-hint',
      on: {
        change: function (e) { onActualChange(p, e.target); },
        keydown: function (e) {
          if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
          if (e.key === 'Escape') {
            e.target.value = rec && rec.actualMin !== undefined ? String(rec.actualMin) : '';
            e.target.blur();
          }
        }
      }
    });

    return h('tr', {}, [
      h('td', { class: 'mono', text: time.text + (time.nextDay ? ' 次日' : '') }),
      h('td', { text: t.subject + ' · ' + t.name }),
      h('td', {}, [statusSeg(p, rec)]),
      h('td', { class: 'num' }, [
        input,
        h('span', { class: 'muted', id: recId + '-hint', style: 'font-size:12px;margin-left:4px', text: '分' })
      ])
    ]);
  }

  function statusSeg(plan, rec) {
    var status = rec ? rec.status : '';
    function btn(label, value, cls) {
      var active = status === value;
      return h('button', {
        type: 'button', class: cls || '',
        'aria-pressed': active ? 'true' : 'false',
        title: active ? '再点一次可清除记录（回到未记录）' : '标记为' + label,
        'aria-label': (active ? '取消' : '标记为') + label,
        on: { click: function () { onStatus(plan, value); } }
      }, label);
    }
    var seg = h('span', { class: 'seg' }, [
      btn('完成', 'done'),
      btn('未完成', 'skipped', 'miss')
    ]);
    if (!rec) {
      // 未记录的行两个按钮都不选中，容易被误解成"已标为未完成"，
      // 这里显式给一个灰标，让三态（完成/未完成/未记录）一眼可分。
      return h('span', { class: 'row tight', style: 'gap:6px;flex-wrap:nowrap' }, [
        seg,
        h('span', { class: 'pill', style: 'background:#EEF0F2;color:#5A6270', text: '未记录' })
      ]);
    }
    return seg;
  }

  function onStatus(plan, status) {
    var store = App.store();
    var rec = recordOf(store, plan.id);

    if (rec && rec.status === status) {
      App.commit(dropRecord(store, plan.id), '已清除该条记录，回到未记录');
      return;
    }

    var next = writeRecord(store, {
      planId: plan.id,
      taskId: plan.taskId,
      status: status,
      actualMin: rec ? rec.actualMin : 0
    });
    App.commit(next, status === 'done' ? '已标记完成' : '已标记未完成');
  }

  function onActualChange(plan, input) {
    var raw = String(input.value || '').trim();
    var store = App.store();
    var rec = recordOf(store, plan.id);

    if (raw === '') {
      if (!rec) { input.value = ''; return; }
      App.commit(dropRecord(store, plan.id), '已清除该条记录，回到未记录');
      return;
    }
    if (!/^\d+$/.test(raw)) {
      App.toast('实际用时必须是不小于 0 的整数分钟', 'err');
      input.value = rec && rec.actualMin !== undefined ? String(rec.actualMin) : '';
      return;
    }

    var minutes = parseInt(raw, 10);
    if (minutes > MAX_ACTUAL_MIN) {
      App.toast('实际用时不能超过 1440 分钟（一天）', 'err');
      input.value = rec && rec.actualMin !== undefined ? String(rec.actualMin) : '';
      return;
    }

    var next = writeRecord(store, {
      planId: plan.id,
      taskId: plan.taskId,
      status: rec ? rec.status : 'done',
      actualMin: minutes
    });
    App.commit(next, rec ? '实际用时已更新' : '已记录实际用时，并标记为完成');
  }

  function clearAllRecords(plans) {
    var store = App.store();
    if (!(store.records || []).length) {
      App.toast('当前没有执行记录可清空', 'warn');
      return;
    }
    App.confirm({
      title: '清空全部执行记录？',
      okText: '清空记录',
      danger: true,
      body: [
        h('div', { text: '将删除 ' + (store.records || []).length + ' 条执行记录（完成状态与实际用时）。' }),
        h('div', { class: 'muted', style: 'margin-top:6px', text: '任务、时段与排程不受影响，记录后可在本页重新勾选。' })
      ]
    }).then(function (ok) {
      if (!ok) return;
      var next = JSON.parse(JSON.stringify(store));
      next.records = [];
      App.commit(next, '已清空全部执行记录');
    });
  }

  /* ---------------- 学科条形图 ---------------- */
  function subjectsCard(stats) {
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['各学科投入时长', h('span', { class: 'sub', text: '按实际用时降序' })])
      ]),
      h('div', { class: 'card-b' }, [global.Charts.subjectBars(stats.subjects)])
    ]);
  }

  /* ---------------- Core 文本条形图 ---------------- */
  function barTextCard(stats) {
    var body = h('div', { class: 'card-b' });
    if (stats.barText) {
      body.appendChild(h('pre', { class: 'mono-block', text: stats.barText }));
    } else {
      body.appendChild(h('div', { class: 'empty', text: '暂无数据：Core.Stats.barText 需要至少一条排程' }));
    }
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['文本条形图', h('span', { class: 'sub', text: 'Core.Stats.barText · 等宽字体' })])
      ]),
      body
    ]);
  }

  /* ---------------- 一周复盘 ---------------- */
  function reviewCard(stats) {
    var text = stats.weeklyReview || Api.weekReview(App.store()) || '暂无复盘内容：先生成排程并记录执行。';
    var body = h('div', { class: 'card-b' }, [
      h('div', { class: 'review', id: 'review-text', text: text })
    ]);
    var copyBtn = h('button', {
      class: 'btn sm', type: 'button',
      on: { click: function () { copyText(text); } }
    }, '复制');

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['一周复盘']),
        h('div', { class: 'actions' }, [copyBtn])
      ]),
      body
    ]);
  }

  function copyText(text) {
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0', value: text });
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      App.toast(ok ? '复盘文字已复制到剪贴板' : '复制失败，请手动选中文字复制', ok ? 'ok' : 'err');
    }
    if (global.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        App.toast('复盘文字已复制到剪贴板');
      }).catch(fallback);
    } else {
      fallback();
    }
  }

  global.Views = global.Views || {};
  global.Views.review = { render: render };
})(window);
