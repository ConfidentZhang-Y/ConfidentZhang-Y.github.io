/**
 * Core.Storage —— localStorage 持久化 + 结构修补
 *
 * 原则：读的时候"宁可修，不要崩"。用户数据哪怕被手工改坏、被旧版本写入过，
 * 也要尽量救回来并把丢弃数量记在 store.meta.repaired 里，绝不抛异常白屏。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Storage = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Util = isNode ? require('./util.js') : root.Core.Util;

  const KEY = 'evening-study.v1';

  let backend = null;
  try {
    if (typeof localStorage !== 'undefined') backend = localStorage;
  } catch (err) {
    backend = null;
  }

  /** 测试用：替换底层存储（传 null 模拟不可用） */
  function useBackend(next) {
    backend = next;
  }

  function available() {
    if (!backend) return false;
    try {
      const probe = KEY + '.probe';
      backend.setItem(probe, '1');
      backend.removeItem(probe);
      return true;
    } catch (err) {
      return false;
    }
  }

  function emptyStore() {
    return { version: 1, tasks: [], slots: [], plans: [], records: [], meta: {} };
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  /**
   * 结构修补：补齐缺失字段、纠正类型、清理引用不上的孤儿数据。
   * 返回 { store, repaired }，repaired 为被丢弃/纠正的条目数。
   */
  function normalize(raw) {
    const store = emptyStore();
    let repaired = 0;

    if (!raw || typeof raw !== 'object') {
      return { store, repaired: 1 };
    }

    store.version = 1;
    const seenTaskIds = new Set();
    const seenSlotIds = new Set();

    asArray(raw.tasks).forEach((item) => {
      if (!item || typeof item !== 'object') { repaired += 1; return; }
      const task = {
        id: typeof item.id === 'string' && item.id ? item.id : Util.uid('t'),
        subject: String(item.subject == null ? '' : item.subject).trim(),
        name: String(item.name == null ? '' : item.name).trim(),
        estMin: isFiniteNumber(item.estMin) ? Math.round(item.estMin) : 0,
        priority: [1, 2, 3].indexOf(item.priority) >= 0 ? item.priority : 2,
        deadline: typeof item.deadline === 'string' ? item.deadline : null,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString()
      };
      if (seenTaskIds.has(task.id)) { repaired += 1; return; }
      seenTaskIds.add(task.id);
      store.tasks.push(task);
    });

    asArray(raw.slots).forEach((item) => {
      if (!item || typeof item !== 'object') { repaired += 1; return; }
      const slot = {
        id: typeof item.id === 'string' && item.id ? item.id : Util.uid('s'),
        date: typeof item.date === 'string' ? item.date : '',
        start: typeof item.start === 'string' ? item.start : '',
        end: typeof item.end === 'string' ? item.end : '',
        crossMidnight: item.crossMidnight === true
      };
      if (seenSlotIds.has(slot.id)) { repaired += 1; return; }
      seenSlotIds.add(slot.id);
      store.slots.push(slot);
    });

    asArray(raw.plans).forEach((item) => {
      if (!item || typeof item !== 'object') { repaired += 1; return; }
      // 引用不上的计划直接丢弃（例如时段被删但计划残留）
      if (!seenTaskIds.has(item.taskId) || !seenSlotIds.has(item.slotId)) { repaired += 1; return; }
      if (!isFiniteNumber(item.startMin) || !isFiniteNumber(item.endMin)) { repaired += 1; return; }
      store.plans.push({
        id: typeof item.id === 'string' && item.id ? item.id : 'p_' + item.taskId,
        taskId: item.taskId,
        slotId: item.slotId,
        date: typeof item.date === 'string' ? item.date : '',
        startMin: Math.round(item.startMin),
        endMin: Math.round(item.endMin)
      });
    });

    const planIds = new Set(store.plans.map((plan) => plan.id));
    const seenRecordPlans = new Set();
    asArray(raw.records).forEach((item) => {
      if (!item || typeof item !== 'object') { repaired += 1; return; }
      if (!planIds.has(item.planId) || seenRecordPlans.has(item.planId)) { repaired += 1; return; }
      if (item.status !== 'done' && item.status !== 'skipped') { repaired += 1; return; }
      const actualMin = isFiniteNumber(item.actualMin) ? Math.max(0, Math.round(item.actualMin)) : 0;
      seenRecordPlans.add(item.planId);
      store.records.push({
        planId: item.planId,
        taskId: typeof item.taskId === 'string' ? item.taskId : '',
        status: item.status,
        actualMin,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString()
      });
    });

    store.meta = {
      savedAt: raw.meta && typeof raw.meta.savedAt === 'string' ? raw.meta.savedAt : null,
      note: raw.meta && typeof raw.meta.note === 'string' ? raw.meta.note : '',
      repaired
    };

    return { store, repaired };
  }

  function load() {
    if (!backend) return emptyStore();
    let text = null;
    try {
      text = backend.getItem(KEY);
    } catch (err) {
      return emptyStore();
    }
    if (!text) return emptyStore();
    let raw = null;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      const broken = emptyStore();
      broken.meta.repaired = 1;
      return broken;
    }
    return normalize(raw).store;
  }

  function save(store) {
    if (!backend) throw new Error('STORAGE_UNAVAILABLE');
    const payload = Util.clone(store);
    payload.version = 1;
    payload.meta = Object.assign({}, payload.meta, { savedAt: new Date().toISOString() });
    try {
      backend.setItem(KEY, JSON.stringify(payload));
    } catch (err) {
      throw new Error('STORAGE_FULL');
    }
    return payload.meta.savedAt;
  }

  function clear() {
    if (!backend) return;
    try {
      backend.removeItem(KEY);
    } catch (err) {
      /* 忽略：清理失败不影响主流程 */
    }
  }

  return {
    KEY,
    useBackend,
    available,
    emptyStore,
    normalize,
    load,
    save,
    clear
  };
});
