/**
 * Core.Scheduler —— 排程与冲突检测
 *
 * 算法：全量重排（幂等）。
 *   1. 把有效时段转成绝对分钟轴上的空闲区间，区间重叠时先合并（避免同一段时间被排两次）
 *   2. 任务按规则排序：截止早 → 优先级高 → 先长后短 → 创建早
 *   3. 依次放入"最早能容纳它的连续空闲区间"，任务不拆分
 *   4. 放不下的进入 unplaced 并给可执行建议
 *
 * 幂等性带来的好处：重复点"生成排程"不会产生重复安排，计划 id 由 taskId 派生，
 * 所以已填的执行记录不会因为重排而丢失。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Scheduler = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Time = isNode ? require('./time.js') : root.Core.Time;
  const Validate = isNode ? require('./validate.js') : root.Core.Validate;

  /**
   * 可选的排程依据。任务书要求"按自己在界面上写明的规则排"，
   * 所以规则不是写死一条，而是由用户选，界面必须把当前规则的原文展示出来。
   */
  function deadlineMs(task) {
    const date = task && task.deadline ? Time.parseLocalISO(task.deadline) : null;
    return date ? date.getTime() : Number.MAX_SAFE_INTEGER;
  }

  function byCreatedAt(a, b) {
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  }

  const STRATEGIES = [
    {
      id: 'deadline',
      label: '截止优先',
      hint: '先保住截止日期近的',
      rules: ['截止日期早的优先', '同截止看优先级（高 → 低）', '优先级相同则先长后短', '任务不拆分，放入最早能容纳的空档'],
      compare: function (a, b) {
        const d = deadlineMs(a) - deadlineMs(b);
        if (d) return d;
        if (a.priority !== b.priority) return b.priority - a.priority;
        if (a.estMin !== b.estMin) return b.estMin - a.estMin;
        return byCreatedAt(a, b);
      }
    },
    {
      id: 'priority',
      label: '优先级优先',
      hint: '先把最重要的做掉',
      rules: ['优先级高（3）的优先', '同优先级看截止日期', '再按预计用时长者优先', '任务不拆分，放入最早能容纳的空档'],
      compare: function (a, b) {
        if (a.priority !== b.priority) return b.priority - a.priority;
        const d = deadlineMs(a) - deadlineMs(b);
        if (d) return d;
        if (a.estMin !== b.estMin) return b.estMin - a.estMin;
        return byCreatedAt(a, b);
      }
    },
    {
      id: 'longest',
      label: '先长后短',
      hint: '先把最难啃的做掉',
      rules: ['预计用时长的优先', '再按优先级（高 → 低）', '再按截止日期', '任务不拆分，放入最早能容纳的空档'],
      compare: function (a, b) {
        if (a.estMin !== b.estMin) return b.estMin - a.estMin;
        if (a.priority !== b.priority) return b.priority - a.priority;
        const d = deadlineMs(a) - deadlineMs(b);
        if (d) return d;
        return byCreatedAt(a, b);
      }
    },
    {
      id: 'shortest',
      label: '先短后长',
      hint: '先快速清掉小任务',
      rules: ['预计用时短的优先', '再按优先级（高 → 低）', '再按截止日期', '任务不拆分，放入最早能容纳的空档'],
      compare: function (a, b) {
        if (a.estMin !== b.estMin) return a.estMin - b.estMin;
        if (a.priority !== b.priority) return b.priority - a.priority;
        const d = deadlineMs(a) - deadlineMs(b);
        if (d) return d;
        return byCreatedAt(a, b);
      }
    }
  ];

  const DEFAULT_STRATEGY = 'deadline';

  function findStrategy(id) {
    for (let i = 0; i < STRATEGIES.length; i += 1) {
      if (STRATEGIES[i].id === id) return STRATEGIES[i];
    }
    return STRATEGIES[0];
  }

  /** 默认策略的规则原文（兼容只读 RULES 的调用方） */
  const RULES = STRATEGIES[0].rules;

  /** 排序：strategyId 缺省为截止优先 */
  function order(tasks, strategyId) {
    const strategy = findStrategy(strategyId);
    return (tasks || []).slice().sort(strategy.compare);
  }


  /** 每个有效时段 -> {slotId,date,startMin,endMin,duration}，按时间升序 */
  function freeIntervals(slots) {
    return (slots || [])
      .map((slot) => {
        const range = Time.slotRange(slot);
        if (!range.ok || !Time.parseDateStr(slot.date)) return null;
        return { slotId: slot.id, date: slot.date, startMin: range.startMin, endMin: range.endMin, duration: range.duration };
      })
      .filter(Boolean)
      .sort((a, b) => Time.absMinute(a.date, a.startMin) - Time.absMinute(b.date, b.startMin));
  }

  /** 合并重叠时段，得到互不重叠、可连续使用的空闲区间 */
  function mergeIntervals(intervals) {
    const merged = [];
    intervals.forEach((iv) => {
      const absStart = Time.absMinute(iv.date, iv.startMin);
      const absEnd = Time.absMinute(iv.date, iv.endMin);
      const last = merged[merged.length - 1];
      if (last && absStart < last.absEnd) {
        last.absEnd = Math.max(last.absEnd, absEnd);
        last.members.push(Object.assign({}, iv, { absStart, absEnd }));
        last.overlapped = true;
      } else {
        merged.push({
          absStart,
          absEnd,
          overlapped: false,
          cursor: absStart,
          members: [Object.assign({}, iv, { absStart, absEnd })]
        });
      }
    });
    return merged;
  }

  function planFromPlacement(task, merged, start) {
    const member = merged.members.find((m) => m.absStart <= start && start < m.absEnd) || merged.members[0];
    const startMin = member.startMin + (start - member.absStart);
    return {
      id: 'p_' + task.id,
      taskId: task.id,
      slotId: member.slotId,
      date: member.date,
      startMin,
      endMin: startMin + Math.round(Number(task.estMin))
    };
  }

  /** 纯函数：不修改入参 store；opts.strategy 选择排程依据 */
  function run(store, opts) {
    const data = store || {};
    const strategy = findStrategy(opts && opts.strategy);
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const slots = Array.isArray(data.slots) ? data.slots : [];

    const merged = mergeIntervals(freeIntervals(slots));
    const availableMin = merged.reduce((sum, iv) => sum + (iv.absEnd - iv.absStart), 0);
    const maxInterval = merged.reduce((max, iv) => Math.max(max, iv.absEnd - iv.absStart), 0);

    const plans = [];
    const unplaced = [];
    const ordered = order(tasks, strategy.id);
    let totalEstMin = 0;
    let placedMin = 0;

    ordered.forEach((task) => {
      const est = Math.round(Number(task.estMin));
      const validEst = isFinite(est) && est > 0;
      if (validEst) totalEstMin += est;

      if (!validEst) {
        unplaced.push({
          taskId: task.id,
          reason: 'INVALID_DURATION',
          needMin: 0,
          suggestion: '预计用时必须是大于 0 的整数分钟，修正后重新排程'
        });
        return;
      }

      let target = null;
      for (let i = 0; i < merged.length; i += 1) {
        const iv = merged[i];
        const start = Math.max(iv.cursor, iv.absStart);
        if (start + est <= iv.absEnd) {
          target = { iv, start };
          break;
        }
      }

      if (!target) {
        const remaining = merged.reduce((sum, iv) => sum + Math.max(0, iv.absEnd - Math.max(iv.cursor, iv.absStart)), 0);
        let reason = 'OVER_CAPACITY';
        let suggestion = '可用时间还差约 ' + Math.max(0, est - remaining) + ' 分钟：减少任务，或增加一段自习时段';
        if (merged.length === 0) {
          reason = 'NO_SLOTS';
          suggestion = '还没有可用的自习时段，先在「任务与时段」添加至少一段';
        } else if (est > maxInterval) {
          reason = 'DURATION_OVER_SLOT';
          suggestion = '该任务 ' + est + ' 分钟超过最长连续时段 ' + maxInterval + ' 分钟，建议拆成两段或缩短预计用时';
        }
        unplaced.push({ taskId: task.id, reason, needMin: est, suggestion });
        return;
      }

      target.iv.cursor = target.start + est;
      plans.push(planFromPlacement(task, target.iv, target.start));
      placedMin += est;
    });

    // 冲突：结构性冲突交给 Validate 统一口径，容量类冲突在这里补充
    const conflicts = [];
    const report = Validate.store(data);
    const structural = ['SLOT_OVERLAP', 'DUPLICATE_TASK', 'PLAN_DUPLICATE', 'ORPHAN_PLAN', 'ORPHAN_RECORD'];
    report.errors.concat(report.warnings).forEach((item) => {
      if (structural.indexOf(item.code) >= 0) conflicts.push(item);
    });

    if (totalEstMin > availableMin && availableMin >= 0) {
      conflicts.push(Validate.issue(
        'TOTAL_OVER_CAPACITY', 'warning',
        '总用时 ' + totalEstMin + ' 分钟，超出可用时长 ' + (totalEstMin - availableMin) + ' 分钟',
        '至少减少 ' + (totalEstMin - availableMin) + ' 分钟任务，或补一段自习时段'
      ));
    }

    tasks.forEach((task) => {
      const est = Math.round(Number(task.estMin));
      if (isFinite(est) && est > 0 && maxInterval > 0 && est > maxInterval) {
        conflicts.push(Validate.issue(
          'DURATION_OVER_SLOT', 'warning',
          '「' + task.subject + '·' + task.name + '」预计 ' + est + ' 分钟，超过最长连续时段 ' + maxInterval + ' 分钟',
          '拆成两段安排，或把时段延长',
          task.id
        ));
      }
    });

    if (tasks.length > 0 && merged.length === 0 && !conflicts.some((c) => c.code === 'NO_SLOTS')) {
      conflicts.push(Validate.issue('NO_SLOTS', 'warning', '没有可用的自习时段，无法排程', '先添加至少一段可用时段'));
    }

    return {
      plans,
      unplaced,
      conflicts,
      strategy: strategy.id,
      summary: {
        taskCount: tasks.length,
        placedCount: plans.length,
        totalEstMin,
        availableMin,
        placedMin,
        utilization: availableMin > 0 ? placedMin / availableMin : 0
      }
    };
  }

  /** 用排程结果替换 store.plans，保留仍然有效的执行记录 */
  function apply(store, result) {
    const next = Object.assign({}, store || {});
    const plans = (result && result.plans ? result.plans : []).map((plan) => Object.assign({}, plan));
    const alive = new Set(plans.map((plan) => plan.id));
    next.plans = plans;
    next.records = (next.records || []).filter((record) => alive.has(record.planId));
    return next;
  }

  /** 删除时段：连带释放该时段上的计划与记录，返回受影响信息供界面提示 */
  function removeSlot(store, slotId) {
    const next = Object.assign({}, store || {});
    const dropped = (next.plans || []).filter((plan) => plan.slotId === slotId);
    const droppedIds = new Set(dropped.map((plan) => plan.id));
    next.slots = (next.slots || []).filter((slot) => slot.id !== slotId);
    next.plans = (next.plans || []).filter((plan) => plan.slotId !== slotId);
    next.records = (next.records || []).filter((record) => !droppedIds.has(record.planId));
    return {
      store: next,
      removedPlanCount: dropped.length,
      releasedTaskIds: dropped.map((plan) => plan.taskId)
    };
  }

  /** 删除任务：连带删除它的计划与记录 */
  function removeTask(store, taskId) {
    const next = Object.assign({}, store || {});
    const dropped = (next.plans || []).filter((plan) => plan.taskId === taskId);
    const droppedIds = new Set(dropped.map((plan) => plan.id));
    next.tasks = (next.tasks || []).filter((task) => task.id !== taskId);
    next.plans = (next.plans || []).filter((plan) => plan.taskId !== taskId);
    next.records = (next.records || []).filter((record) => !droppedIds.has(record.planId));
    return { store: next, removedPlanCount: dropped.length };
  }

  return { RULES, STRATEGIES, DEFAULT_STRATEGY, findStrategy, order, freeIntervals, run, apply, removeSlot, removeTask };
});
