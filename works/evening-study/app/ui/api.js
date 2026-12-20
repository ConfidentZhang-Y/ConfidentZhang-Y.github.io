/* ==========================================================================
 * src/ui/api.js —— Core 适配层（界面访问逻辑层的唯一出口）
 *
 * - 界面只调用 Api.*，不直接写 Core 的方法名/字段顺序；
 * - 参数缺省与异常统一兜底，保证一个模块出错不白屏；
 * - 本文件不含排程/统计业务规则，全部转发 Core（同一份真相）。
 * ========================================================================== */
(function (global) {
  'use strict';

  var EMPTY_STATS = {
    plannedCount: 0, doneCount: 0, skippedCount: 0, unrecordedCount: 0,
    taskRate: 0, planMin: 0, actualMin: 0, minuteRate: 0,
    subjects: [], barText: '', weeklyReview: ''
  };
  var EMPTY_RUN = {
    plans: [], unplaced: [], conflicts: [],
    summary: { taskCount: 0, placedCount: 0, totalEstMin: 0, availableMin: 0, placedMin: 0, utilization: 0 }
  };
  var DEFAULT_RULES = [
    '截止日期早的优先',
    '同截止看优先级（高 → 低）',
    '优先级相同则先长后短',
    '任务不拆分，放入最早能容纳的空档'
  ];

  function ns(name) {
    return global.Core && global.Core[name] ? global.Core[name] : null;
  }

  function call(name, method, args, dflt) {
    var obj = ns(name);
    if (!obj || typeof obj[method] !== 'function') return dflt;
    try {
      return obj[method].apply(obj, args || []);
    } catch (err) {
      if (global.console && console.error) console.error('[Api] Core.' + name + '.' + method + ' 失败', err);
      return dflt;
    }
  }

  /* id 生成：优先用 Core.Util.id，缺失时本地兜底 */
  var seq = 0;
  function uid(prefix) {
    var viaCore = call('Util', 'id', [prefix], null);
    if (viaCore) return viaCore;
    seq += 1;
    return (prefix || 'x') + '_' + Date.now().toString(36) + seq.toString(36) +
      Math.floor(Math.random() * 1296).toString(36);
  }

  var Api = {
    coreReady: !!(ns('Scheduler') && ns('Storage') && ns('Stats')),
    uid: uid,

    /* ---------------- Time ---------------- */
    time: {
      parseHHMM: function (text) { return call('Time', 'parseHHMM', [text], null); },
      fmtHHMM: function (min) { return call('Time', 'fmtHHMM', [min], '--:--'); },
      fmtDur: function (min) { return call('Time', 'fmtDur', [min], '0 分'); },
      slotRange: function (slot) {
        return call('Time', 'slotRange', [slot], { ok: false, startMin: 0, endMin: 0, error: 'NO_TIME' });
      },
      overlap: function (a, b) { return !!call('Time', 'overlap', [a, b], false); },
      todayStr: function () {
        var t = call('Time', 'todayStr', [], '');
        if (t) return t;
        var d = new Date();
        function p2(n) { return (n < 10 ? '0' : '') + n; }
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      },
      dateOfMin: function (dateStr, min) { return call('Time', 'dateOfMin', [dateStr, min], dateStr); },
      minToDate: function (dateStr, min) { return call('Time', 'minToDate', [dateStr, min], dateStr); }
    },

    /* ---------------- Storage ---------------- */
    emptyStore: function () {
      return call('Storage', 'emptyStore', [], {
        version: 1, tasks: [], slots: [], plans: [], records: [], meta: { savedAt: '', note: '' }
      });
    },
    load: function () {
      var s = call('Storage', 'load', [], null);
      return s && typeof s === 'object' ? s : Api.emptyStore();
    },
    /* Core.Storage.save 回填 meta.savedAt 后可能返回 savedAt 字符串（见 core/storage.js）：
     * 这里统一归一化，保证界面拿到的始终是「已写入的 store」。 */
    save: function (store) {
      var r = call('Storage', 'save', [store], null);
      if (typeof r === 'string') {
        store.meta = store.meta || {};
        store.meta.savedAt = r;
        return store;
      }
      if (r && typeof r === 'object') return r;
      return store;
    },
    clearStorage: function () { call('Storage', 'clear', [], null); },
    storageAvailable: function () { return !!call('Storage', 'available', [], false); },

    /* ---------------- Seed ---------------- */
    demoStore: function () {
      var s = call('Seed', 'demo', [], null);
      return s && typeof s === 'object' ? s : Api.emptyStore();
    },

    /* ---------------- Validate ---------------- */
    validateTask: function (task) { return call('Validate', 'task', [task], []) || []; },
    validateSlot: function (slot) { return call('Validate', 'slot', [slot], []) || []; },
    validateStore: function (store) {
      return call('Validate', 'store', [store], { errors: [], warnings: [] }) || { errors: [], warnings: [] };
    },

    /* ---------------- Scheduler ---------------- */
    strategies: function () {
      var s = ns('Scheduler');
      if (s && Array.isArray(s.STRATEGIES) && s.STRATEGIES.length) {
        return s.STRATEGIES.map(function (item) {
          return { id: item.id, label: item.label, hint: item.hint, rules: (item.rules || []).slice() };
        });
      }
      return [{ id: 'deadline', label: '截止优先', hint: '', rules: DEFAULT_RULES.slice() }];
    },
    rules: function (strategyId) {
      var s = ns('Scheduler');
      if (s && typeof s.findStrategy === 'function') {
        var found = s.findStrategy(strategyId || s.DEFAULT_STRATEGY);
        if (found && Array.isArray(found.rules)) return found.rules.slice();
      }
      return DEFAULT_RULES.slice();
    },
    order: function (tasks, strategyId) { return call('Scheduler', 'order', [tasks, strategyId], tasks || []); },
    freeIntervals: function (slots) { return call('Scheduler', 'freeIntervals', [slots], []); },
    run: function (store, strategy) {
      var r = call('Scheduler', 'run', [store, { strategy: strategy }], null);
      return r && r.summary ? r : EMPTY_RUN;
    },
    apply: function (store, result) { return call('Scheduler', 'apply', [store, result], store); },
    removeSlot: function (store, slotId) {
      return call('Scheduler', 'removeSlot', [store, slotId], { store: store, removedPlanCount: 0, releasedTaskIds: [] });
    },
    removeTask: function (store, taskId) {
      return call('Scheduler', 'removeTask', [store, taskId], { store: store, removedPlanCount: 0 });
    },

    /* ---------------- Stats ---------------- */
    stats: function (store, opts) {
      var s = call('Stats', 'compute', [store, opts || {}], null);
      return s && typeof s === 'object' ? s : EMPTY_STATS;
    },
    weekReview: function (store) { return call('Stats', 'weekReview', [store], '') || ''; },
    colorOf: function (subject) {
      var c = call('Stats', 'colorOf', [subject], null);
      return c || '#5A6270';
    },

    /* ---------------- Execution（records 写入，Core.Execution） ----------------
     * UI 不再自己拼记录对象：taskId 由 Core 从 plan 反查，updatedAt 由 Core 生成。
     * 契约错误（PLAN_REQUIRED / INVALID_STATUS / PLAN_NOT_FOUND）直接向上抛，
     * 由调用方 toast，避免「静默不保存」。 */
    upsertRecord: function (store, patch) {
      var ex = ns('Execution');
      if (!ex || typeof ex.upsertRecord !== 'function') throw new Error('CORE_EXECUTION_MISSING');
      return ex.upsertRecord(store, patch);
    },
    execution: {
      findRecord: function (store, planId) { return call('Execution', 'findRecord', [store, planId], null); },
      removeRecord: function (store, planId) { return call('Execution', 'removeRecord', [store, planId], store); },
      clearByDate: function (store, date) { return call('Execution', 'clearByDate', [store, date], store); }
    },

    /* ---------------- IO ---------------- */
    // 导入失败是"预期内的用户输入错误"：异常照常抛给界面提示，
    // 但不打 console.error——否则坏文件导入会让控制台飘红，像程序崩了。
    io: {
      toJSON: function (store) { return call('IO', 'toJSON', [store], JSON.stringify(store, null, 2)); },
      fromJSON: function (text) {
        var io = ns('IO');
        if (!io || typeof io.fromJSON !== 'function') return null;
        return io.fromJSON(text);
      },
      toCSV: function (store) { return call('IO', 'toCSV', [store], ''); },
      fromCSV: function (text) {
        var io = ns('IO');
        if (!io || typeof io.fromCSV !== 'function') return null;
        return io.fromCSV(text);
      },
      fingerprint: function (store) { return call('IO', 'fingerprint', [store], ''); }
    }
  };

  global.Api = Api;
})(window);
