/**
 * Core.Stats —— 执行统计与一周复盘文字
 *
 * 口径说明（答辩必问）：
 *   计划完成率 = 已完成任务数 / 已排程任务数（"跳过"与"未记录"都算未完成）
 *   时长完成率 = 实际投入分钟 / 计划分钟
 * 两个口径并列，避免单一数字误导：做了 4/6 项但每项超时，两个数会不一致，这正是要暴露的信息。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Stats = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Time = isNode ? require('./time.js') : root.Core.Time;
  const Util = isNode ? require('./util.js') : root.Core.Util;

  const SUBJECT_COLORS = {
    数学: '#2B5F8E', 语文: '#8C3B4A', 英语: '#7A4E8C',
    物理: '#1D5C4D', 化学: '#B45309', 生物: '#4A6B2A',
    历史: '#6B4E2A', 地理: '#2A6B6B', 政治: '#8A3B6B'
  };

  function colorOf(subject) {
    if (SUBJECT_COLORS[subject]) return SUBJECT_COLORS[subject];
    let hash = 0;
    const text = String(subject || '');
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 360;
    return 'hsl(' + hash + ',42%,42%)';
  }

  function inRange(dateStr, from, to) {
    if (from && dateStr < from) return false;
    if (to && dateStr > to) return false;
    return true;
  }

  function compute(store, opts) {
    const data = store || {};
    const options = opts || {};
    const from = options.from || null;
    const to = options.to || null;

    const taskById = new Map();
    (data.tasks || []).forEach((task) => taskById.set(task.id, task));

    const plans = (data.plans || []).filter((plan) => taskById.has(plan.taskId) && inRange(plan.date, from, to));
    const recordByPlan = new Map();
    (data.records || []).forEach((record) => recordByPlan.set(record.planId, record));

    let doneCount = 0;
    let skippedCount = 0;
    let unrecordedCount = 0;
    let planMin = 0;
    let actualMin = 0;

    const subjects = new Map();
    // 超时任务：完成且实际用时超过计划时长。收口在这里，避免界面自己再算一遍。
    const overs = [];

    plans.forEach((plan) => {
      const task = taskById.get(plan.taskId);
      const record = recordByPlan.get(plan.id);
      const duration = Math.max(0, plan.endMin - plan.startMin);
      planMin += duration;

      const key = task.subject || '未分类';
      if (!subjects.has(key)) {
        subjects.set(key, { subject: key, taskCount: 0, plannedMin: 0, actualMin: 0, doneCount: 0, skippedCount: 0 });
      }
      const bucket = subjects.get(key);
      bucket.taskCount += 1;
      bucket.plannedMin += duration;

      if (!record) {
        unrecordedCount += 1;
        return;
      }
      const actual = Math.max(0, record.actualMin || 0);
      actualMin += actual;
      bucket.actualMin += actual;
      if (record.status === 'done') {
        doneCount += 1;
        bucket.doneCount += 1;
        if (actual > duration) {
          overs.push({
            planId: plan.id,
            taskId: task.id,
            subject: task.subject,
            name: task.name,
            planMin: duration,
            actualMin: actual,
            overMin: actual - duration
          });
        }
      } else {
        skippedCount += 1;
        bucket.skippedCount += 1;
      }
    });

    overs.sort((a, b) => b.overMin - a.overMin);

    const subjectList = Array.from(subjects.values())
      .map((item) => Object.assign({}, item, {
        rate: item.taskCount > 0 ? item.doneCount / item.taskCount : 0,
        color: colorOf(item.subject)
      }))
      .sort((a, b) => {
        if (b.actualMin !== a.actualMin) return b.actualMin - a.actualMin;
        if (b.plannedMin !== a.plannedMin) return b.plannedMin - a.plannedMin;
        return String(a.subject).localeCompare(String(b.subject));
      });

    const plannedCount = plans.length;
    const stats = {
      plannedCount,
      doneCount,
      skippedCount,
      unrecordedCount,
      taskRate: plannedCount > 0 ? doneCount / plannedCount : 0,
      planMin,
      actualMin,
      minuteRate: planMin > 0 ? actualMin / planMin : 0,
      subjects: subjectList,
      overs,
      overCount: overs.length,
      barText: '',
      weeklyReview: ''
    };

    stats.barText = buildBarText(subjectList);
    stats.weeklyReview = reviewText(stats, { from, to });
    return stats;
  }

  /** 等宽文本条形图：终端/`<pre>` 里都能对齐（CJK 按 2 列宽计算） */
  function buildBarText(subjects) {
    if (!subjects.length) return '（暂无数据）';
    const max = subjects.reduce((m, item) => Math.max(m, item.actualMin), 0);
    if (max <= 0) return '（暂无实际用时记录）';
    const width = 18;
    return subjects
      .map((item) => {
        const filled = Math.round((item.actualMin / max) * width);
        const bar = '█'.repeat(filled) + '·'.repeat(Math.max(0, width - filled));
        return Util.padEndWidth(item.subject, 6) + bar + ' ' + String(item.actualMin).padStart(3, ' ') + ' 分';
      })
      .join('\n');
  }

  function rangeLabel(from, to) {
    if (from && to) return from + ' 至 ' + to;
    if (from) return from + ' 起';
    if (to) return '截至 ' + to;
    return '本期';
  }

  function reviewText(stats, opts) {
    const options = opts || {};
    const label = rangeLabel(options.from, options.to);

    if (!stats.plannedCount) {
      return label + '还没有排程记录。先在「任务与时段」录入任务和可用时段，再到「自动排程」生成计划；'
        + '执行后回到本页勾选完成情况，这里会自动生成本周复盘。';
    }

    const parts = [];
    parts.push(
      label + '共安排 ' + stats.plannedCount + ' 项任务、合计 ' + Time.fmtDur(stats.planMin)
      + '，完成 ' + stats.doneCount + ' 项（' + Util.fmtPct(stats.taskRate) + '），实际投入 '
      + Time.fmtDur(stats.actualMin) + '。'
    );

    const top = stats.subjects.filter((item) => item.actualMin > 0)[0];
    if (top) {
      const gap = top.actualMin - top.plannedMin;
      const trend = gap > 0
        ? '比计划多 ' + gap + ' 分钟，说明这项的难度或状态被低估'
        : (gap < 0 ? '比计划少 ' + Math.abs(gap) + ' 分钟，执行比较顺利' : '与计划持平');
      parts.push('投入最多的是' + top.subject + '（' + top.actualMin + ' 分钟），' + trend + '。');
    }

    if (stats.skippedCount > 0) {
      parts.push('有 ' + stats.skippedCount + ' 项标记为未完成，');
      parts.push('建议下次把这类任务排在精力最好的时段，或把预计用时下调一档。');
    }

    if (stats.unrecordedCount > 0) {
      parts.push('另有 ' + stats.unrecordedCount + ' 项没有记录实际用时，复盘数据不完整，建议当天收尾时补记。');
    }

    if (stats.plannedCount > 0 && stats.minuteRate < 0.6) {
      parts.push('整体时长完成率偏低（' + Util.fmtPct(stats.minuteRate) + '），计划可能定得过满，建议下一轮减少 1 项任务。');
    } else if (stats.minuteRate > 1.2) {
      parts.push('整体耗时明显超出计划（' + Util.fmtPct(stats.minuteRate) + '），下次可以把预计用时上调约两成。');
    }

    // 收尾给一句可执行的"明天的建议"：复盘要落到行动，而不是只做描述
    let advice;
    if (stats.unrecordedCount > 0) {
      advice = '收尾时先把没记的实际用时补上，否则复盘数据会失真';
    } else if (stats.taskRate < 0.6) {
      advice = '把明天的任务数减掉 1 项，先把完成率拉回来';
    } else if (stats.minuteRate > 1.2) {
      advice = '把预计用时整体上调两成，别让计划总追不上实际';
    } else if (stats.skippedCount > 0) {
      advice = '把容易放弃的那项排到精力最好的时段';
    } else {
      advice = '节奏稳定，保持现在的排法，可以试着把最难的一项往前挪';
    }
    parts.push('明天的建议：' + advice + '。');

    return parts.join('');
  }

  function weekReview(store) {
    return compute(store).weeklyReview;
  }

  return { compute, weekReview, colorOf, SUBJECT_COLORS };
});
