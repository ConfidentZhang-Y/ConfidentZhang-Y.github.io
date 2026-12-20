/**
 * Core.Seed —— 演示数据
 *
 * 场景贴近真实高中晚自习：
 *   - 周一到周五共 5 天，每晚 4 节课
 *   - 每节课 45 分钟，课间 15 分钟：18:00-18:45 / 19:00-19:45 / 20:00-20:45 / 21:00-21:45
 *   - 每晚 4 个学科任务，一节一个，正好排满
 *   - 执行记录覆盖「已完成 / 未完成 / 未记录」三种状态，复盘页能看出差异
 *
 * 日期按"本周"生成（周一为第 1 天），任何时候打开 `index.html?demo=1`
 * 看到的都是本周的晚自习，现场演示不会出现"日期是几个月前"的尴尬。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Seed = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Time = isNode ? require('./time.js') : root.Core.Time;

  // 每晚 4 节课：45 分钟一节 + 15 分钟课间
  const PERIODS = [
    { start: '18:00', end: '18:45' },
    { start: '19:00', end: '19:45' },
    { start: '20:00', end: '20:45' },
    { start: '21:00', end: '21:45' }
  ];

  // 周一到周五，每晚 4 个学科任务（学科、任务名、优先级）
  const SUBJECTS = [
    [['数学', '函数与导数专题', 3], ['语文', '文言文实词', 2], ['英语', '完形填空 2 篇', 3], ['物理', '电磁感应错题', 3]],
    [['数学', '三角函数专项', 3], ['化学', '方程式默写', 2], ['英语', '语法填空', 2], ['生物', '遗传题 3 道', 3]],
    [['物理', '力学综合题', 3], ['数学', '数列求和', 3], ['语文', '古诗文默写', 2], ['历史', '必修二时间轴', 1]],
    [['数学', '立体几何', 3], ['英语', '阅读理解 2 篇', 2], ['化学', '实验题训练', 2], ['政治', '必修四框架', 1]],
    [['生物', '细胞代谢', 3], ['语文', '作文素材', 2], ['物理', '电路分析', 3], ['地理', '自然地理原理', 1]]
  ];

  // 每天的实际执行：'done' 已完成、'skipped' 未完成、null 未记录
  // 实际用时围绕 45 分钟上下浮动，能看到「超时任务」和「时长完成率 < 100%」两种表现
  const EXECUTION = [
    [[45, 48, 42, 50], ['done', 'done', 'done', 'done']],
    [[40, 45, 0, 45], ['done', 'done', 'skipped', 'done']],
    [[45, 45, 45, 45], ['done', 'done', 'done', 'done']],
    [[48, 50, null, null], ['done', 'done', null, null]],
    [[45, 0, null, null], ['done', 'skipped', null, null]]
  ];

  function thisMonday(today) {
    // getDay(): 0=周日 … 6=周六 → 换算成"距周一几天"
    const d = new Date(today + 'T00:00:00');
    const offset = (d.getDay() + 6) % 7;
    return Time.addDays(today, -offset);
  }

  function demo() {
    const today = Time.todayStr();
    const monday = thisMonday(today);
    const stamp = new Date().toISOString();

    const days = [];
    for (let i = 0; i < 5; i += 1) days.push(Time.addDays(monday, i));

    const tasks = [];
    const slots = [];
    const plans = [];
    const records = [];
    let n = 0;

    days.forEach((date, dayIndex) => {
      PERIODS.forEach((period, periodIndex) => {
        n += 1;
        const taskId = 't_' + n;
        const slotId = 's_' + n;
        // 计划 id 必须与 Core.Scheduler 的生成规则一致（'p_' + taskId），
        // 否则界面按 planId 关联执行记录时会全部落空，②页徽标会显示成"未记录"。
        const planId = 'p_' + taskId;
        const subject = SUBJECTS[dayIndex][periodIndex];
        const startMin = Time.parseHHMM(period.start);
        const endMin = Time.parseHHMM(period.end);

        tasks.push({
          id: taskId,
          subject: subject[0],
          name: subject[1],
          estMin: endMin - startMin,
          priority: subject[2],
          deadline: date + 'T22:00',
          createdAt: stamp
        });
        slots.push({ id: slotId, date: date, start: period.start, end: period.end, crossMidnight: false });
        plans.push({
          id: planId,
          taskId: taskId,
          slotId: slotId,
          date: date,
          startMin: startMin,
          endMin: endMin
        });

        const actuals = EXECUTION[dayIndex][0];
        const statuses = EXECUTION[dayIndex][1];
        if (statuses[periodIndex]) {
          records.push({
            planId: planId,
            taskId: taskId,
            status: statuses[periodIndex],
            actualMin: actuals[periodIndex] || 0,
            updatedAt: stamp
          });
        }
      });
    });

    // 额外补一段"跨零点"时段（周五晚 22:00–次日 01:30），
    // 用来演示边界场景：勾选跨零点后，结束时间必须早于开始时间，内部折算为 endMin > 1440。
    // 这段没有预排任务，用户点「生成排程」时会作为可用容量被考虑。
    const lastDay = days[days.length - 1];
    slots.push({ id: 's_x', date: lastDay, start: '22:00', end: '01:30', crossMidnight: true });

    return { version: 1, tasks, slots, plans, records, meta: { savedAt: stamp } };
  }

  return { demo, PERIODS, thisMonday };
});
