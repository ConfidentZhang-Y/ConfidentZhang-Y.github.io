/* ==========================================================================
 * src/ui/views/tasks.js —— 页签①：任务与时段
 * 依赖：Core.Validate（经 Api 转发）、Core.Time、Core.Scheduler.removeTask/removeSlot
 * 约束：空输入/非法输入一律中文就地提示且不落库；删除需二次确认。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;
  var App = global.App;
  var C = null; // 本次渲染的 ctx（由 app.js 传入）

  function ctxStore() { return (C && C.store) || ctxStore(); }
  function ctxSave(next, msg) { return C && C.save ? C.save(next, msg) : App.save(next, msg); }
  function ctxToast(msg, kind) { return C && C.toast ? C.toast(msg, kind) : ctxToast(msg, kind); }
  function ctxConfirm(opts) { return C && C.confirm ? C.confirm(opts) : App.showConfirm(opts); }
  function ctxRefresh() { return C && C.refresh ? C.refresh() : App.render(); }

  var ui = {
    editingTaskId: null,
    taskFormOpen: false,
    task: { subject: '', name: '', estMin: '', priority: '3', deadline: '' },
    slot: { date: '', start: '19:00', end: '21:00', crossMidnight: false },
    taskErrors: {},
    taskGeneral: '',
    slotError: ''
  };

  function today() {
    return Api.time.todayStr() || new Date().toISOString().slice(0, 10);
  }

  function resetTaskDraft() {
    ui.editingTaskId = null;
    ui.task = { subject: '', name: '', estMin: '', priority: '3', deadline: '' };
    ui.taskErrors = {};
    ui.taskGeneral = '';
  }

  function resetSlotDraft() {
    ui.slot = { date: today(), start: '19:00', end: '21:00', crossMidnight: false };
    ui.slotError = '';
  }

  /* ---------------- 渲染入口 ---------------- */
  function render(root, ctx) {
    C = ctx || null;
    var store = ctxStore();
    var tasks = store.tasks || [];
    var slots = store.slots || [];
    if (!ui.slot.date) ui.slot.date = today();

    root.appendChild(h('div', { class: 'split' }, [
      taskCard(tasks),
      h('div', { class: 'stack' }, [
        slotCard(slots),
        slotFormCard()
      ])
    ]));
    // 提示条移到两栏之外通栏显示：放右栏会把右栏拉长，两栏高度差一眼可见
    root.appendChild(h('div', { class: 'note info', style: 'margin-top:16px' }, [
      h('span', { class: 'ico', text: 'i' }),
      h('div', { class: 'body' }, ['数据已自动保存在本机浏览器，关闭页面不会丢失。换电脑请用「④ 数据」导出 JSON。'])
    ]));
  }

  /* ---------------- 任务卡片 ---------------- */
  function taskCard(tasks) {
    var totalMin = tasks.reduce(function (a, t) { return a + Math.max(0, Math.round(t.estMin || 0)); }, 0);
    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['任务', h('span', { class: 'sub', text: tasks.length + ' 项 · 合计 ' + Api.time.fmtDur(totalMin) })]),
      h('div', { class: 'actions' }, [
        h('button', {
          class: 'btn sm primary', type: 'button', id: 'btn-add-task',
          on: { click: function () { ui.taskFormOpen = true; resetTaskDraft(); ctxRefresh(); focusSoon('task-subject'); } }
        }, '＋ 新增任务')
      ])
    ]);

    var body = h('div', { class: 'card-b tight' });
    if (ui.taskFormOpen) body.appendChild(taskForm(tasks));
    body.appendChild(tasks.length ? taskTable(tasks) : emptyBlock('还没有任务。点右上角「＋ 新增任务」录入今晚要做什么。', true));

    // 同科同名重复提示（来自 Core.Validate.store 的 warning，不阻断）
    var v = Api.validateStore(ctxStore());
    var dup = (v.warnings || []).filter(function (w) { return w.code === 'DUPLICATE_TASK'; });
    if (dup.length) {
      body.appendChild(h('div', { class: 'note warn', style: 'margin:8px 2px 4px' }, [
        h('span', { class: 'ico', text: '!' }),
        h('div', { class: 'body' }, [
          h('b', { text: '可能重复录入：' }),
          dup[0].message,
          dup[0].fix ? h('span', { class: 'muted', text: '（' + dup[0].fix + '）' }) : null
        ])
      ]));
    }

    return h('div', { class: 'card' }, [head, body]);
  }

  function taskTable(tasks) {
    var rows = tasks.map(function (t) {
      var p = App.fmt.priority(t.priority);
      return h('tr', {}, [
        h('td', {}, [
          h('span', { class: 'subject' }, [
            h('i', { class: 'dot', style: 'background:' + App.fmt.subjectColor(t.subject) }),
            t.subject
          ])
        ]),
        h('td', { text: t.name }),
        h('td', { class: 'num', text: (t.estMin || 0) + ' 分' }),
        h('td', {}, [h('span', { class: 'pill ' + p.cls, text: p.label })]),
        h('td', { class: 'muted', text: App.fmt.deadline(t.deadline) }),
        h('td', { class: 'num' }, [
          h('button', {
            class: 'btn sm ghost', type: 'button', title: '编辑任务',
            on: { click: function () { openTaskEdit(t); } }
          }, '编辑'),
          h('button', {
            class: 'btn sm ghost', type: 'button', title: '删除任务',
            on: { click: function () { askRemoveTask(t); } }
          }, '删')
        ])
      ]);
    });

    return h('div', { class: 'table-wrap' }, [
      h('table', {}, [
        h('thead', {}, [
          h('tr', {}, [
            h('th', { text: '学科' }), h('th', { text: '任务' }),
            h('th', { class: 'num', text: '预计' }), h('th', { text: '优先级' }),
            h('th', { text: '截止' }), h('th', { text: '' })
          ])
        ]),
        h('tbody', {}, rows)
      ])
    ]);
  }

  /* ---------------- 任务新增/编辑表单 ---------------- */
  function taskForm(tasks) {
    var d = ui.task;
    var editing = !!ui.editingTaskId;

    var subjectInput = h('input', {
      id: 'task-subject', type: 'text', value: d.subject, placeholder: '如 数学',
      autocomplete: 'off', 'aria-invalid': ui.taskErrors.subject ? 'true' : 'false',
      on: { input: bind('subject'), keydown: enterSubmit }
    });
    var nameInput = h('input', {
      id: 'task-name', type: 'text', value: d.name, placeholder: '如 函数与导数专题练习',
      autocomplete: 'off',
      on: { input: bind('name'), keydown: enterSubmit }
    });
    var estInput = h('input', {
      id: 'task-est', type: 'text', inputmode: 'numeric', class: 'w-min', value: d.estMin,
      placeholder: '45', autocomplete: 'off',
      on: { input: bind('estMin'), keydown: enterSubmit }
    });
    var priSelect = h('select', {
      id: 'task-priority',
      on: { change: function (e) { d.priority = e.target.value; } }
    }, ['3', '2', '1'].map(function (v) {
      return h('option', { value: v, text: App.fmt.priority(+v).label + '（' + v + '）', selected: String(d.priority) === v });
    }));
    var deadlineInput = h('input', {
      id: 'task-deadline', type: 'datetime-local', value: d.deadline,
      on: { input: function (e) { d.deadline = e.target.value; } }
    });

    var errFor = function (key) {
      return h('div', { class: 'field-err', dataset: { for: key }, text: ui.taskErrors[key] || '' });
    };

    var form = h('form', {
      class: 'form-grid', id: 'task-form', novalidate: 'novalidate',
      on: { submit: function (e) { e.preventDefault(); submitTask(); } }
    }, [
      field('学科', 'task-subject', subjectInput, errFor('subject'), 'full'),
      field('任务名称', 'task-name', nameInput, errFor('name'), 'full'),
      field('预计用时（分钟）', 'task-est', estInput, errFor('estMin')),
      h('div', { class: 'field' }, [
        h('label', { for: 'task-priority', text: '优先级' }),
        priSelect,
        h('div', { class: 'field-err' })
      ]),
      field('截止时间（可空）', 'task-deadline', deadlineInput, errFor('deadline'), 'full'),
      h('div', { class: 'form-actions full' }, [
        h('button', { class: 'btn primary sm', type: 'submit', text: editing ? '保存修改' : '保存任务' }),
        h('button', {
          class: 'btn sm', type: 'button', text: '取消',
          on: { click: function () { ui.taskFormOpen = false; resetTaskDraft(); ctxRefresh(); } }
        }),
        ui.taskGeneral ? h('span', { class: 'field-err', text: ui.taskGeneral }) : null,
        h('span', { class: 'muted', style: 'font-size:12px', text: editing ? '正在编辑已有任务' : '回车即可提交' })
      ])
    ]);

    return h('div', { style: 'border:1px solid var(--line-2);background:#FCFBF7;border-radius:8px;padding:14px;margin:6px 0 12px' }, [
      h('div', { class: 'row', style: 'margin-bottom:10px' }, [
        h('strong', { style: 'font-size:13.5px', text: editing ? '编辑任务' : '新增任务' }),
        h('span', { class: 'muted', style: 'font-size:12px', text: '空输入与非法输入会被拦截，不会写入数据' })
      ]),
      form
    ]);
  }

  function field(label, id, input, errNode, cls) {
    return h('div', { class: 'field' + (cls ? ' ' + cls : '') }, [
      h('label', { for: id, text: label }),
      input,
      errNode
    ]);
  }

  function bind(key) {
    return function (e) {
      ui.task[key] = e.target.value;
      clearFieldError(e.target);
    };
  }

  function enterSubmit(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitTask();
    }
  }

  function clearFieldError(input) {
    input.classList.remove('invalid');
    input.removeAttribute('aria-invalid');
    var errNode = input.parentNode && input.parentNode.querySelector('.field-err');
    if (errNode) errNode.textContent = '';
    if (ui.taskGeneral) {
      ui.taskGeneral = '';
      var g = global.DOM.qs('#task-form .form-actions .field-err');
      if (g) g.textContent = '';
    }
  }

  var FIELD_OF = {
    EMPTY_SUBJECT: ['subject', 'task-subject'],
    EMPTY_TASK_NAME: ['name', 'task-name'],
    EST_NOT_INTEGER: ['estMin', 'task-est'],
    EST_NOT_POSITIVE: ['estMin', 'task-est'],
    PRIORITY_INVALID: ['priority', 'task-priority'],
    DEADLINE_INVALID: ['deadline', 'task-deadline']
  };

  function applyTaskErrors(issues) {
    ui.taskErrors = {};
    ui.taskGeneral = '';
    var unmapped = [];
    issues.forEach(function (it) {
      var map = FIELD_OF[it.code];
      if (!map) { unmapped.push(it.message); return; }
      var key = map[0], id = map[1];
      ui.taskErrors[key] = it.message + (it.fix ? '（' + it.fix + '）' : '');
      var input = global.DOM.qs('#' + id);
      if (input) {
        input.classList.add('invalid');
        input.setAttribute('aria-invalid', 'true');
        var errNode = input.parentNode.querySelector('.field-err');
        if (errNode) errNode.textContent = ui.taskErrors[key];
      }
    });
    ui.taskGeneral = unmapped.join('；');
    var g = global.DOM.qs('#task-form .form-actions .field-err');
    if (g && ui.taskGeneral) g.textContent = ui.taskGeneral;
  }

  function submitTask() {
    var d = ui.task;
    var estText = String(d.estMin).trim();
    var est = /^\d+$/.test(estText) ? parseInt(estText, 10) : NaN;
    var task = {
      id: ui.editingTaskId || Api.uid('t'),
      subject: String(d.subject || '').trim(),
      name: String(d.name || '').trim(),
      estMin: est,
      priority: parseInt(d.priority, 10) || 0,
      deadline: String(d.deadline || ''),
      createdAt: new Date().toISOString()
    };

    var issues = (Api.validateTask(task) || []).filter(function (i) { return i.severity === 'error'; });
    if (issues.length) {
      applyTaskErrors(issues);
      return;
    }

    var store = ctxStore();
    var next = JSON.parse(JSON.stringify(store));
    next.tasks = next.tasks || [];
    if (ui.editingTaskId) {
      for (var i = 0; i < next.tasks.length; i++) {
        if (next.tasks[i].id === ui.editingTaskId) {
          task.createdAt = next.tasks[i].createdAt || task.createdAt;
          next.tasks[i] = task;
          break;
        }
      }
    } else {
      next.tasks.push(task);
    }

    var dupWarn = (Api.validateStore(next).warnings || []).filter(function (w) {
      return w.code === 'DUPLICATE_TASK' && w.refId === task.id;
    });

    var wasEditing = !!ui.editingTaskId;
    var ok = ctxSave(next, wasEditing ? '任务已更新' : '已新增任务：' + task.subject + ' · ' + task.name);
    if (ok) {
      ui.taskFormOpen = false;
      resetTaskDraft();
      ctxRefresh();
      if (dupWarn.length) ctxToast('注意：同学科同名任务已存在，可能重复录入', 'warn');
    }
  }

  function openTaskEdit(task) {
    ui.editingTaskId = task.id;
    ui.taskFormOpen = true;
    ui.task = {
      subject: task.subject || '',
      name: task.name || '',
      estMin: String(task.estMin === undefined ? '' : task.estMin),
      priority: String(task.priority || 3),
      deadline: task.deadline || ''
    };
    ui.taskErrors = {};
    ui.taskGeneral = '';
    ctxRefresh();
    focusSoon('task-name');
  }

  function askRemoveTask(task) {
    var store = ctxStore();
    var plans = (store.plans || []).filter(function (p) { return p.taskId === task.id; });
    var planIds = {};
    plans.forEach(function (p) { planIds[p.id] = 1; });
    var recs = (store.records || []).filter(function (r) { return planIds[r.planId]; });

    ctxConfirm({
      title: '删除任务「' + task.subject + ' · ' + task.name + '」？',
      danger: true,
      okText: '删除',
      body: [
        h('div', { text: '删除后不可恢复，以下数据会一并清理：' }),
        h('ul', {}, [
          h('li', { text: '该任务本身（1 条）' }),
          h('li', { text: plans.length ? '已有排程 ' + plans.length + ' 条' : '暂无排程' }),
          h('li', { text: recs.length ? '执行记录 ' + recs.length + ' 条' : '暂无执行记录' })
        ])
      ]
    }).then(function (ok) {
      if (!ok) return;
      var res = Api.removeTask(ctxStore(), task.id);
      var msg = '已删除任务' + (res && res.removedPlanCount ? '，同步清理 ' + res.removedPlanCount + ' 条排程' : '');
      ctxSave(res.store, msg);
    });
  }

  /* ---------------- 时段卡片 ---------------- */
  function slotCard(slots) {
    var total = 0;
    var rows = slots.map(function (s) {
      var r = Api.time.slotRange(s);
      var dur = r && r.ok ? (r.endMin - r.startMin) : 0;
      total += dur;
      return h('tr', {}, [
        h('td', { text: App.fmt.dateWeek(s.date) }),
        h('td', { class: 'mono', title: r && r.error ? '时段不合法：' + r.error : '' }, [
          String(s.start) + '–' + (s.crossMidnight ? '次日 ' + s.end : String(s.end)),
          s.crossMidnight ? h('span', { class: 'tag mid', style: 'margin-left:6px', text: '跨零点' }) : null
        ]),
        h('td', { class: 'num', text: r && r.ok ? dur + ' 分' : '—' }),
        h('td', { class: 'num' }, [
          h('button', {
            class: 'btn sm ghost', type: 'button', title: '删除时段',
            on: { click: function () { askRemoveSlot(s); } }
          }, '删')
        ])
      ]);
    });

    var head = h('div', { class: 'card-h' }, [
      h('h2', {}, ['可用时段', h('span', { class: 'sub', text: slots.length + ' 段 · ' + Api.time.fmtDur(total) })]),
      h('div', { class: 'actions' }, [
        h('button', {
          class: 'btn sm primary', type: 'button', on: { click: function () { focusSoon('slot-date'); } }
        }, '＋ 新增时段')
      ])
    ]);

    var body = h('div', { class: 'card-b tight' });
    body.appendChild(slots.length
      ? h('div', { class: 'table-wrap' }, [
        h('table', {}, [
          h('thead', {}, [h('tr', {}, [
            h('th', { text: '日期' }), h('th', { text: '起止' }),
            h('th', { class: 'num', text: '时长' }), h('th', { text: '' })
          ])]),
          h('tbody', {}, rows)
        ])
      ])
      : emptyBlock('还没有可用时段。先添加今晚能自习的时间，例如 19:00–21:00。'));

    return h('div', { class: 'card' }, [head, body]);
  }

  function slotFormCard() {
    var d = ui.slot;
    var dateInput = h('input', {
      id: 'slot-date', type: 'date', class: 'w-date', value: d.date,
      on: { change: function (e) { d.date = e.target.value; clearSlotError(); } }
    });
    var startInput = h('input', {
      id: 'slot-start', type: 'text', class: 'w-time', value: d.start, placeholder: '19:00',
      inputmode: 'numeric', autocomplete: 'off',
      on: { input: function (e) { d.start = e.target.value; clearSlotError(); }, keydown: enterSlot }
    });
    var endInput = h('input', {
      id: 'slot-end', type: 'text', class: 'w-time', value: d.end, placeholder: '21:00',
      inputmode: 'numeric', autocomplete: 'off',
      on: { input: function (e) { d.end = e.target.value; clearSlotError(); }, keydown: enterSlot }
    });
    var cross = h('input', {
      id: 'slot-cross', type: 'checkbox', checked: !!d.crossMidnight,
      on: { change: function (e) { d.crossMidnight = e.target.checked; clearSlotError(); } }
    });

    var form = h('form', {
      id: 'slot-form', novalidate: 'novalidate',
      on: { submit: function (e) { e.preventDefault(); submitSlot(); } }
    }, [
      h('div', { class: 'row tight' }, [
        dateInput,
        startInput,
        h('span', { class: 'muted', text: '→' }),
        endInput,
        h('label', { class: 'check-line', for: 'slot-cross' }, [cross, '跨零点（次日结束）'])
      ]),
      h('div', { class: 'field-err', id: 'slot-error', text: ui.slotError || '' }),
      h('div', { class: 'row', style: 'margin-top:10px' }, [
        h('button', { class: 'btn primary sm', type: 'submit', text: '保存时段' }),
        h('button', {
          class: 'btn sm', type: 'button', text: '重置',
          on: { click: function () { resetSlotDraft(); ctxRefresh(); } }
        }),
        h('span', { class: 'muted', style: 'font-size:12px', text: '示例：20:00 → 19:30 会被拦截；跨零点请勾选' })
      ])
    ]);

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['新增时段', h('span', { class: 'sub', text: '内联校验，非法输入不落库' })])
      ]),
      h('div', { class: 'card-b' }, [form])
    ]);
  }

  function enterSlot(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitSlot();
    }
  }

  function clearSlotError() {
    ui.slotError = '';
    var err = global.DOM.qs('#slot-error');
    if (err) err.textContent = '';
    ['slot-start', 'slot-end', 'slot-date'].forEach(function (id) {
      var el = global.DOM.qs('#' + id);
      if (el) el.classList.remove('invalid');
    });
  }

  function showSlotError(message, badFields) {
    ui.slotError = message;
    var err = global.DOM.qs('#slot-error');
    if (err) err.textContent = message;
    (badFields || []).forEach(function (id) {
      var el = global.DOM.qs('#' + id);
      if (el) el.classList.add('invalid');
    });
  }

  function submitSlot() {
    var d = ui.slot;
    var slot = {
      id: Api.uid('s'),
      date: String(d.date || '').trim(),
      start: String(d.start || '').trim(),
      end: String(d.end || '').trim(),
      crossMidnight: !!d.crossMidnight
    };

    var issues = (Api.validateSlot(slot) || []).filter(function (i) { return i.severity === 'error'; });
    if (issues.length) {
      var bad = [];
      issues.forEach(function (i) {
        if (i.code === 'TIME_FORMAT') bad.push(/结束/.test(i.message) ? 'slot-end' : 'slot-start');
        if (i.code === 'TIME_END_NOT_AFTER_START' || i.code === 'SLOT_ZERO_LENGTH' || i.code === 'CROSS_MIDNIGHT_FLAG_MISMATCH') bad.push('slot-start', 'slot-end');
      });
      showSlotError(issues[0].message + (issues[0].fix ? '。' + issues[0].fix : ''), bad);
      return;
    }

    var store = ctxStore();
    var next = JSON.parse(JSON.stringify(store));
    next.slots = next.slots || [];
    next.slots.push(slot);

    // 时段重叠：Core.Validate.store 给出 SLOT_OVERLAP（error），排程前必须修正
    var overlap = (Api.validateStore(next).errors || []).filter(function (i) {
      return i.code === 'SLOT_OVERLAP';
    });
    if (overlap.length) {
      showSlotError(overlap[0].message + '。请调整时间，避免同一段时间被重复占用。', ['slot-start', 'slot-end']);
      return;
    }

    resetSlotDraft();
    ctxSave(next, '已新增时段：' + App.fmt.dateWeek(slot.date) + ' ' + slot.start + '–' + (slot.crossMidnight ? '次日 ' : '') + slot.end);
  }

  function askRemoveSlot(slot) {
    var store = ctxStore();
    var plans = (store.plans || []).filter(function (p) { return p.slotId === slot.id; });
    var taskIds = {};
    plans.forEach(function (p) { taskIds[p.taskId] = 1; });
    var released = Object.keys(taskIds).length;

    ctxConfirm({
      title: '删除时段 ' + App.fmt.dateWeek(slot.date) + ' ' + slot.start + '–' + (slot.crossMidnight ? '次日 ' : '') + slot.end + '？',
      danger: true,
      okText: '删除时段',
      body: [
        h('div', { text: released ? '该时段上已排 ' + plans.length + ' 条计划，删除后这些任务会回到未排状态：' : '该时段上还没有排程。' }),
        released ? h('ul', {}, Object.keys(taskIds).slice(0, 6).map(function (id) {
          var t = (store.tasks || []).filter(function (x) { return x.id === id; })[0];
          return h('li', { text: t ? t.subject + ' · ' + t.name : id });
        })) : null,
        h('div', { class: 'muted', style: 'margin-top:6px', text: '对应执行记录也会一并清除，不可恢复。' })
      ]
    }).then(function (ok) {
      if (!ok) return;
      var res = Api.removeSlot(ctxStore(), slot.id);
      var n = (res && res.releasedTaskIds ? res.releasedTaskIds.length : 0);
      ctxSave(res.store, n ? '已删除时段，释放 ' + n + ' 个任务' : '已删除时段');
    });
  }

  /* ---------------- 小工具 ---------------- */
  function emptyBlock(text, withDemo) {
    var node = h('div', { class: 'empty' }, [h('div', { text: text })]);
    if (withDemo) {
      node.appendChild(h('div', { style: 'margin-top:10px' }, [
        h('button', {
          class: 'btn sm primary', type: 'button',
          on: { click: loadDemo }
        }, '载入示例数据（6 任务 / 4 时段）')
      ]));
    }
    return node;
  }

  function loadDemo() {
    ctxConfirm({
      title: '载入示例数据？',
      okText: '覆盖并载入',
      danger: true,
      body: [
        h('div', { text: '将用一份完整示例（6 个任务、4 个时段、6 条排程、4 条执行记录）覆盖当前数据。' }),
        h('div', { class: 'muted', style: 'margin-top:6px', text: '演示或首次体验推荐；当前数据会被替换。' })
      ]
    }).then(function (ok) {
      if (!ok) return;
      ctxSave(Api.demoStore(), '已载入示例数据');
    });
  }

  function focusSoon(id) {
    setTimeout(function () {
      var el = global.DOM.qs('#' + id);
      if (el && el.focus) el.focus();
    }, 30);
  }

  global.Views = global.Views || {};
  global.Views.tasks = { render: render };
})(window);
