/**
 * Core.Execution —— 执行记录的写入
 *
 * 为什么单独成模块：界面（模块③）和 Dev-C 都要"标记完成/未完成 + 填实际用时"，
 * 如果各自在 UI 里拼记录对象，就会出现两份构造逻辑（字段缺 updatedAt、actualMin 为负等）。
 * 这里收口成一个纯函数：入参 store + patch，返回新 store，不改入参。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Execution = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STATUSES = ['done', 'skipped'];

  function normalizeMinutes(value) {
    const num = Number(value);
    if (!isFinite(num)) return 0;
    return Math.max(0, Math.round(num));
  }

  function findRecord(store, planId) {
    const records = (store && store.records) || [];
    for (let i = 0; i < records.length; i += 1) {
      if (records[i].planId === planId) return records[i];
    }
    return null;
  }

  /**
   * 新增或更新一条执行记录。
   * patch: { planId, status: 'done'|'skipped', actualMin, taskId?, updatedAt? }
   * 返回新 store（不修改入参）。
   */
  function upsertRecord(store, patch) {
    const data = store || {};
    const input = patch || {};
    if (!input.planId) throw new Error('PLAN_REQUIRED');
    if (STATUSES.indexOf(input.status) < 0) throw new Error('INVALID_STATUS');

    const plans = data.plans || [];
    const plan = plans.find((item) => item.id === input.planId);
    if (!plan) throw new Error('PLAN_NOT_FOUND');

    const record = {
      planId: input.planId,
      taskId: input.taskId || plan.taskId,
      status: input.status,
      actualMin: normalizeMinutes(input.actualMin),
      updatedAt: input.updatedAt || new Date().toISOString()
    };

    const records = (data.records || []).filter((item) => item.planId !== input.planId);
    records.push(record);

    return Object.assign({}, data, { records });
  }

  /** 删除一条执行记录（取消标记时用） */
  function removeRecord(store, planId) {
    const data = store || {};
    return Object.assign({}, data, {
      records: (data.records || []).filter((item) => item.planId !== planId)
    });
  }

  /** 清空某一天的全部记录（按 planId 归属的日期） */
  function clearByDate(store, date) {
    const data = store || {};
    const dateOfPlan = new Map();
    (data.plans || []).forEach((plan) => dateOfPlan.set(plan.id, plan.date));
    return Object.assign({}, data, {
      records: (data.records || []).filter((item) => dateOfPlan.get(item.planId) !== date)
    });
  }

  return { STATUSES, upsertRecord, removeRecord, clearByDate, findRecord };
});
