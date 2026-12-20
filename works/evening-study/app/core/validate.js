/**
 * Core.Validate —— 输入与整体数据的校验
 *
 * 设计原则：校验只"报告问题"，不修改数据；修不修由调用方决定。
 * 每条问题都带 fix 字段（可执行建议），界面直接展示，评审也看得到。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Validate = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Time = isNode ? require('./time.js') : root.Core.Time;

  function issue(code, severity, message, fix, refId) {
    return { code, severity, message, fix, refId: refId || null };
  }

  /** 任务字段校验 */
  function task(task) {
    const issues = [];
    const entity = task || {};
    const subject = String(entity.subject == null ? '' : entity.subject).trim();
    const name = String(entity.name == null ? '' : entity.name).trim();

    if (!subject) {
      issues.push(issue('EMPTY_SUBJECT', 'error', '请填写学科', '例如：数学、英语、物理', entity.id));
    }
    if (!name) {
      issues.push(issue('EMPTY_TASK_NAME', 'error', '请填写任务名称', '例如：函数与导数专题', entity.id));
    }

    const est = entity.estMin;
    if (typeof est !== 'number' || !isFinite(est) || Math.floor(est) !== est) {
      issues.push(issue('EST_NOT_INTEGER', 'error', '预计用时必须是整数分钟', '填 1 以上的整数，如 30', entity.id));
    } else if (est <= 0) {
      issues.push(issue('EST_NOT_POSITIVE', 'error', '预计用时必须大于 0 分钟', '改成正整数，如 30', entity.id));
    } else if (est > 600) {
      issues.push(issue('EST_TOO_LONG', 'warning', '单个任务预计用时超过 10 小时，可能填错了', '确认是否应为更小的分钟数', entity.id));
    }

    if ([1, 2, 3].indexOf(entity.priority) < 0) {
      issues.push(issue('PRIORITY_INVALID', 'error', '优先级只能是高 / 中 / 低', '重新选择优先级', entity.id));
    }

    if (entity.deadline) {
      if (!Time.parseLocalISO(entity.deadline)) {
        issues.push(issue('DEADLINE_INVALID', 'error', '截止时间格式不正确', '格式：2026-11-26T22:00', entity.id));
      }
    }

    return issues;
  }

  function slotLabel(slot) {
    const date = Time.fmtDateCN(slot.date || '');
    return date + ' ' + (slot.start || '--') + '–' + (slot.end || '--') + (slot.crossMidnight ? '（次日）' : '');
  }

  /** 时段字段校验（跨零点、倒置、零长度走 Time.slotRange 统一判定） */
  function slot(slot) {
    const issues = [];
    if (!slot || typeof slot !== 'object') {
      return [issue('TIME_FORMAT', 'error', '时段数据损坏', '删除后重新添加')];
    }
    if (!Time.parseDateStr(slot.date)) {
      issues.push(issue('DATE_INVALID', 'error', '日期格式不正确', '格式：2026-11-26', slot.id));
    }

    const range = Time.slotRange(slot);
    if (!range.ok) {
      const table = {
        TIME_FORMAT: ['时间格式不正确', '用 24 小时制填写，如 19:00'],
        TIME_END_NOT_AFTER_START: ['结束时间必须晚于开始时间', '若确实跨到次日，请勾选「跨零点」'],
        SLOT_ZERO_LENGTH: ['时段长度为 0，无法使用', '起止时间不能相同'],
        CROSS_MIDNIGHT_FLAG_MISMATCH: ['已勾选「跨零点」，但结束时间晚于开始时间', '取消勾选，或把结束时间改到次日（小于开始时间）']
      };
      const hit = table[range.error] || ['时段时间不合法', '检查起止时间'];
      issues.push(issue(range.error, 'error', hit[0], hit[1], slot.id));
    } else if (range.duration > 720) {
      issues.push(issue('SLOT_TOO_LONG', 'warning', '单个时段超过 12 小时', '确认日期与起止时间是否填错', slot.id));
    }

    return issues;
  }

  /** 整体数据校验：汇总字段错误 + 跨实体冲突（重复、重叠、孤儿） */
  function store(store) {
    const errors = [];
    const warnings = [];
    const data = store || {};
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const slots = Array.isArray(data.slots) ? data.slots : [];
    const plans = Array.isArray(data.plans) ? data.plans : [];
    const records = Array.isArray(data.records) ? data.records : [];

    const push = (list) => list.forEach((item) => (item.severity === 'error' ? errors : warnings).push(item));

    tasks.forEach((item) => push(task(item)));
    slots.forEach((item) => push(slot(item)));

    // 1. 重复任务：同学科同名视为疑似重复录入（只提醒，不阻断）
    const byName = new Map();
    tasks.forEach((item) => {
      const key = String(item.subject || '').trim() + '\u0000' + String(item.name || '').trim();
      if (key === '\u0000') return;
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(item);
    });
    byName.forEach((group) => {
      group.slice(1).forEach((item) => {
        warnings.push(issue(
          'DUPLICATE_TASK', 'warning',
          '「' + item.subject + '·' + item.name + '」与已有任务同名，可能是重复录入',
          '确认是否同一任务，重复请删掉多余的一条',
          item.id
        ));
      });
    });

    // 2. 时段重叠：换到绝对分钟轴上比较，跨零点也能正确判断
    const timed = [];
    slots.forEach((item) => {
      const range = Time.slotRange(item);
      if (!range.ok || !Time.parseDateStr(item.date)) return;
      timed.push({
        slot: item,
        start: Time.absMinute(item.date, range.startMin),
        end: Time.absMinute(item.date, range.endMin)
      });
    });
    timed.sort((a, b) => a.start - b.start);
    for (let i = 0; i < timed.length; i += 1) {
      for (let j = i + 1; j < timed.length; j += 1) {
        const a = timed[i];
        const b = timed[j];
        if (a.start < b.end && b.start < a.end) {
          const overlapMin = Math.min(a.end, b.end) - Math.max(a.start, b.start);
          errors.push(issue(
            'SLOT_OVERLAP', 'error',
            '时段重叠：' + slotLabel(a.slot) + ' 与 ' + slotLabel(b.slot) + ' 重叠 ' + overlapMin + ' 分钟',
            '同一段时间会被排两次，请调整起止时间或删除其中一个时段',
            a.slot.id
          ));
        }
      }
    }

    // 3. 计划：同一任务只能有一条计划；引用必须存在
    const taskIds = new Set(tasks.map((item) => item.id));
    const slotIds = new Set(slots.map((item) => item.id));
    const plannedTaskIds = new Set();
    plans.forEach((plan) => {
      if (!taskIds.has(plan.taskId) || !slotIds.has(plan.slotId)) {
        errors.push(issue('ORPHAN_PLAN', 'error', '有一条排程指向已删除的任务或时段', '重新生成排程即可清理', plan.id));
        return;
      }
      if (plannedTaskIds.has(plan.taskId)) {
        errors.push(issue('PLAN_DUPLICATE', 'error', '同一任务被重复安排', '重新生成排程会消除重复', plan.id));
      }
      plannedTaskIds.add(plan.taskId);
    });

    // 4. 记录：必须挂在存在的计划上
    const planIds = new Set(plans.map((item) => item.id));
    records.forEach((record) => {
      if (!planIds.has(record.planId)) {
        errors.push(issue('ORPHAN_RECORD', 'error', '有一条执行记录对应的排程已不存在', '重新生成排程或删除该记录', record.planId));
      }
    });

    if (tasks.length > 0 && slots.length === 0) {
      warnings.push(issue('NO_SLOTS', 'warning', '还没有可用时段，排程将无法进行', '先在右侧添加至少一段自习时段'));
    }

    return { ok: errors.length === 0, errors, warnings };
  }

  return { task, slot, store, slotLabel, issue };
});
