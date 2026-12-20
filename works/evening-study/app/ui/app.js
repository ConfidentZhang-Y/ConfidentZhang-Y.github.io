/* ==========================================================================
 * src/ui/app.js —— 应用外壳（Dev-B 独占）
 * 状态、页签路由、渲染循环、toast、确认框、视图注册协议。
 *
 * 对外接口（供视图使用）：
 *   window.App.store()            当前 store
 *   window.App.save(store?, msg?) 保存到 localStorage 并重渲染
 *   window.App.render()           重渲染状态条 + 当前页签
 *   window.App.toast(msg, kind?)  轻提示（ok|warn|err）
 *   window.App.showConfirm(opts)  Promise<boolean> 二次确认
 * 视图协议：
 *   window.Views[name] = { render(root, ctx) }
 *   ctx = { store, stats, save, toast, confirm, refresh, api, ui, fmt }
 * ========================================================================== */
(function (global) {
  'use strict';

  var DOM = global.DOM;
  if (!DOM) throw new Error('ui/dom.js 必须先于 ui/app.js 加载');
  var h = DOM.h, clear = DOM.clear, qs = DOM.qs, qsa = DOM.qsa;

  /* ---------------- 展示格式化（只做展示，不含业务规则） ---------------- */
  var FALLBACK_COLORS = ['#2B5F8E', '#7A4E8C', '#1D5C4D', '#B45309', '#8C3B4A', '#4A6B2A', '#6B4E2A', '#2A6B6B'];

  function subjectColor(name) {
    var direct = (typeof Api.colorOf === 'function') ? Api.colorOf(name) : null;
    if (direct) return direct;
    var sum = 0;
    String(name || '').split('').forEach(function (ch) { sum += ch.charCodeAt(0); });
    return FALLBACK_COLORS[sum % FALLBACK_COLORS.length];
  }

  function hm(min) {
    min = Math.max(0, Math.round(min || 0));
    var hh = Math.floor(min / 60), mm = min % 60;
    return hh + ':' + (mm < 10 ? '0' : '') + mm;
  }
  function pct(ratio) {
    var v = Math.round((ratio || 0) * 100);
    return Math.max(0, Math.min(100, v)) + '%';
  }
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  function dateShort(dateStr) { return String(dateStr || '').slice(5); }
  function dateWeek(dateStr) {
    var p = String(dateStr || '').split('-');
    if (p.length < 3) return String(dateStr || '');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return dateShort(dateStr) + ' ' + WEEK[d.getDay()];
  }
  function deadlineText(dl) {
    if (!dl) return '—';
    return String(dl).slice(5).replace('T', ' ');
  }
  function shortTime(min) {
    var m = ((min % 1440) + 1440) % 1440;
    return Api.time.fmtHHMM(m);
  }
  function planTimeShort(p) {
    return {
      text: shortTime(p.startMin) + '–' + shortTime(p.endMin),
      nextDay: p.endMin >= 1440
    };
  }
  var PRIORITY = {
    3: { label: '高', cls: 'p-high' },
    2: { label: '中', cls: 'p-mid' },
    1: { label: '低', cls: 'p-low' }
  };

  function fmtSavedAt(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return (d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  var FMT = {
    hm: hm,
    pct: pct,
    dateShort: dateShort,
    dateWeek: dateWeek,
    deadline: deadlineText,
    shortTime: shortTime,
    planTime: function (p) { return planTimeShort(p).text; },
    planTimeShort: planTimeShort,
    savedAt: fmtSavedAt,
    subjectColor: subjectColor,
    priority: function (p) { return PRIORITY[p] || PRIORITY[1]; }
  };

  /* ---------------- 状态 ---------------- */
  var state = {
    tab: 'tasks',
    store: null,
    runResult: null,
    runDirty: true,
    strategy: 'deadline'
  };

  function store() { return state.store; }
  function invalidate() { state.runDirty = true; }

  /** 当前排程依据（截止优先 / 优先级优先 / 先长后短 / 先短后长） */
  function strategy() { return state.strategy; }
  function setStrategy(id) {
    state.strategy = id;
    invalidate();
  }

  function runResult() {
    if (state.runDirty || !state.runResult) {
      state.runResult = Api.run(state.store, state.strategy);
      state.runDirty = false;
    }
    return state.runResult;
  }

  /* ---------------- toast ---------------- */
  function toast(message, kind) {
    var wrap = qs('#toast-wrap');
    if (!wrap) return;
    var icon = kind === 'err' ? '✕' : kind === 'warn' ? '!' : '✓';
    var el = h('div', { class: 'toast ' + (kind || ''), role: 'status' }, [
      h('i', { text: icon }), document.createTextNode(String(message))
    ]);
    wrap.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, kind === 'err' ? 4200 : 2600);
    while (wrap.children.length > 3) wrap.removeChild(wrap.firstChild);
  }

  /* ---------------- 确认弹窗 ---------------- */
  function showConfirm(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var root = qs('#modal');
      var okBtn = qs('#modal-ok');
      var cancelBtn = qs('#modal-cancel');
      qs('#modal-title').textContent = opts.title || '请确认';
      var body = qs('#modal-body');
      clear(body);
      DOM.append(body, opts.body || (opts.message ? [h('div', { text: opts.message })] : []));
      okBtn.textContent = opts.okText || '确定';
      cancelBtn.textContent = opts.cancelText || '取消';
      okBtn.className = 'btn primary' + (opts.danger ? ' dangerous' : '');
      root.hidden = false;
      setTimeout(function () { okBtn.focus(); }, 20);

      function done(value) {
        root.hidden = true;
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        root.removeEventListener('keydown', onKey);
        resolve(value);
      }
      function onOk() { done(true); }
      function onCancel() { done(false); }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); done(false); } }
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      root.addEventListener('keydown', onKey);
    });
  }

  /* ---------------- 保存 ---------------- */
  function save(nextOrMsg, maybeMsg) {
    var next = state.store;
    var msg = nextOrMsg;
    if (nextOrMsg && typeof nextOrMsg === 'object') {
      next = nextOrMsg;
      msg = maybeMsg;
    }
    try {
      Api.save(next);
    } catch (err) {
      toast('保存失败：浏览器本地存储可能已满，请先导出 JSON 并清理空间', 'err');
      return false;
    }
    state.store = next;
    invalidate();
    render();
    if (msg && typeof msg === 'string') toast(msg);
    return true;
  }

  /* ---------------- 顶部状态条 ---------------- */
  function chip(label, value, unit, opts) {
    opts = opts || {};
    var v = h('span', { class: 'v', title: opts.title || '' }, [String(value)]);
    if (unit) v.appendChild(h('small', { text: unit }));
    return h('div', { class: 'chip' + (opts.hot ? ' hot' : '') }, [
      h('span', { class: 'k', text: label }), v
    ]);
  }

  function renderStatus() {
    var bar = qs('#statusbar');
    if (!bar) return;
    clear(bar);
    var s = store() || {};
    var rr = runResult();
    var stats = Api.stats(s);
    var today = Api.time.todayStr();
    var seen = {};
    var todayAvail = 0;
    var todayPlaced = 0;
    (s.slots || []).forEach(function (slot) {
      if (slot.date !== today) return;
      var r = Api.time.slotRange(slot);
      if (r && r.ok) todayAvail += (r.endMin - r.startMin);
    });
    (s.plans || []).forEach(function (p) {
      if (p.date !== today) return;
      seen[p.taskId] = 1;
      todayPlaced += Math.max(0, p.endMin - p.startMin);
    });

    bar.appendChild(chip('今日任务', Object.keys(seen).length, ' 项', {
      title: '今日已排程的任务数（全部任务 ' + (s.tasks || []).length + ' 项）'
    }));
    // 与"今日任务"口径保持一致：这里显示今天的可用/已排，全周合计放到 title 里
    bar.appendChild(chip('今日可用', hm(todayAvail), '', {
      title: '今天可用 ' + hm(todayAvail) + '，全周合计 ' + hm(rr.summary.availableMin)
    }));
    bar.appendChild(chip('今日已排', hm(todayPlaced), '', {
      title: '今天已排 ' + hm(todayPlaced) + '，全周已排 ' + hm(rr.summary.placedMin) +
        '（' + rr.summary.placedCount + ' 项，利用率 ' + pct(rr.summary.utilization) + '）'
    }));
    bar.appendChild(chip('完成率', pct(stats.taskRate), '', {
      hot: true,
      title: '任务数完成率 ' + stats.doneCount + '/' + stats.plannedCount +
        '，时长完成率 ' + pct(stats.minuteRate)
    }));
  }

  /* ---------------- 视图上下文 ---------------- */
  function buildContext() {
    var liveStore = state.store;
    return {
      store: liveStore,
      stats: Api.stats(liveStore),
      save: save,
      toast: toast,
      confirm: showConfirm,
      refresh: render,
      api: Api,
      ui: DOM,
      fmt: FMT
    };
  }

  var TAB_LABEL = {
    tasks: '① 任务与时段',
    schedule: '② 自动排程',
    review: '③ 执行与复盘',
    data: '④ 数据'
  };
  var TAB_FILE = {
    tasks: 'src/ui/views/tasks.js',
    schedule: 'src/ui/views/schedule.js',
    review: 'src/ui/views/review.js',
    data: 'src/ui/views/data.js'
  };

  function placeholderFor(tab) {
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [h('h2', {}, [TAB_LABEL[tab] || tab, h('span', { class: 'sub', text: '模块开发中' })])]),
      h('div', { class: 'card-b' }, [
        h('div', { class: 'empty' }, [
          h('div', { style: 'font-weight:700;color:var(--ink-2);margin-bottom:6px', text: '该模块开发中' }),
          h('div', { text: '实现文件：' + (TAB_FILE[tab] || '') }),
          h('div', { style: 'margin-top:8px;font-family:var(--mono);font-size:12px' },
            'window.Views.' + tab + ' = { render: function (root, ctx) { /* … */ } }')
        ])
      ])
    ]);
  }

  function renderPanel(tab) {
    var panel = qs('#panel-' + tab);
    if (!panel) return;
    clear(panel);
    var view = global.Views && global.Views[tab];
    if (!view || typeof view.render !== 'function') {
      panel.appendChild(placeholderFor(tab));
      return;
    }
    try {
      view.render(panel, buildContext());
    } catch (err) {
      if (global.console && console.error) console.error('[ui] 渲染失败：' + tab, err);
      panel.appendChild(h('div', { class: 'note err' }, [
        h('span', { class: 'ico', text: '✕' }),
        h('div', { class: 'body' }, ['页面渲染出错：' + (err && err.message ? err.message : String(err))])
      ]));
    }
  }

  /* ---------------- 页签 ---------------- */
  var TABS = ['home', 'tasks', 'schedule', 'review', 'data'];

  function activate(tab, opts) {
    if (TABS.indexOf(tab) < 0) tab = 'tasks';
    state.tab = tab;
    qsa('.tab').forEach(function (btn) {
      var on = btn.dataset.tab === tab;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    qsa('.panel').forEach(function (p) {
      var on = p.dataset.panel === tab;
      p.hidden = !on;
      p.classList.toggle('on', on);
    });
    if (!opts || opts.hash !== false) {
      if (global.history && history.replaceState) {
        try { history.replaceState(null, '', '#' + tab); } catch (e) { /* file:// 忽略 */ }
      }
    }
    renderPanel(tab);
  }

  function render() {
    renderStatus();
    renderPanel(state.tab);
  }

  function go(tab) { activate(tab); }

  /* ---------------- Core 就绪提示 ---------------- */
  function renderCoreBanner() {
    var banner = qs('#core-banner');
    if (!banner) return;
    banner.hidden = true;
    if (Api.coreReady) return;
    banner.hidden = false;
    clear(banner);
    banner.appendChild(h('span', { class: 'ico', text: '!' }));
    banner.appendChild(h('div', { class: 'body' }, [
      h('b', { text: '逻辑层未就绪：' }),
      'src/core/** 未加载成功，页面只能展示空数据。请确认 core 脚本已随 index.html 一起部署。'
    ]));
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    var loaded = Api.load();
    // 允许用 ?strategy=priority 直接指定排程依据，便于演示与截图
    var strategyParam = /[?&]strategy=([a-z]+)/.exec(global.location.search);
    if (strategyParam && Api.strategies().some(function (s) { return s.id === strategyParam[1]; })) {
      state.strategy = strategyParam[1];
    }
    if (/[?&]demo=1\b/.test(global.location.search)) {
      try {
        loaded = Api.demoStore();
        Api.save(loaded);
        setTimeout(function () { toast('已载入示例数据'); }, 150);
      } catch (e) { /* 展示优先 */ }
    }
    state.store = loaded || Api.emptyStore();

    qsa('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { activate(btn.dataset.tab); });
      btn.addEventListener('keydown', function (e) {
        var idx = TABS.indexOf(btn.dataset.tab);
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          var next = TABS[(idx + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
          activate(next);
          var target = qs('#tab-btn-' + next);
          if (target) target.focus();
        }
      });
    });

    renderCoreBanner();
    var hash = String(global.location.hash || '').replace('#', '');
    activate(TABS.indexOf(hash) >= 0 ? hash : 'home', { hash: false });
    renderStatus();
  }

  /* ---------------- 对外接口 ---------------- */
  global.App = {
    store: store,
    save: save,
    commit: save,        // 兼容旧写法的别名（= save）
    render: render,
    refresh: render,      // 兼容别名
    toast: toast,
    showConfirm: showConfirm,
    confirm: showConfirm,  // 兼容别名
    go: go,
    invalidate: invalidate,
    runResult: runResult,
    strategy: strategy,
    setStrategy: setStrategy,
    buildContext: buildContext,
    fmt: FMT,
    api: Api,
    state: state
  };

  var bootTries = 0;
  function safeBoot() {
    // 视图脚本排在 app.js 之后，等全部加载完再首屏渲染
    if ((!global.Views || !global.Views.tasks) && bootTries < 40) {
      bootTries += 1;
      setTimeout(safeBoot, 25);
      return;
    }
    boot();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', safeBoot);
  } else {
    safeBoot();
  }
})(window);
