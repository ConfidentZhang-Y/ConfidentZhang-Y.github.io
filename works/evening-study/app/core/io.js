/**
 * Core.IO —— JSON / CSV 导入导出
 *
 * 一致性保证：导出再导入后，用 fingerprint() 比对应完全相同。
 * CSV 采用"一行一条实体、type 列区分"的单表结构，Excel 能直接打开（带 BOM），
 * 又不会因为多张表而丢引用关系。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.IO = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const isNode = typeof module === 'object' && !!module.exports;
  const Validate = isNode ? require('./validate.js') : root.Core.Validate;
  const Storage = isNode ? require('./storage.js') : root.Core.Storage;

  const HEADER = [
    'type', 'id', 'subject', 'name', 'estMin', 'priority', 'deadline',
    'date', 'start', 'end', 'crossMidnight',
    'startMin', 'endMin', 'taskId', 'slotId',
    'status', 'actualMin', 'updatedAt'
  ];

  const BOM = '\uFEFF';

  function toJSON(store) {
    const data = store || {};
    return JSON.stringify({
      version: 1,
      tasks: data.tasks || [],
      slots: data.slots || [],
      plans: data.plans || [],
      records: data.records || [],
      meta: { exportedAt: new Date().toISOString(), note: (data.meta && data.meta.note) || '' }
    }, null, 2);
  }

  function fromJSON(text) {
    let raw;
    try {
      raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error('JSON_PARSE');
    }
    if (!raw || typeof raw !== 'object' || (!Array.isArray(raw.tasks) && !Array.isArray(raw.slots))) {
      throw new Error('SCHEMA');
    }
    const normalized = Storage.normalize(raw);
    const store = normalized.store;
    const issues = [];
    if (normalized.repaired > 0) {
      issues.push(Validate.issue(
        'IMPORT_REPAIRED', 'warning',
        '导入时修正或丢弃了 ' + normalized.repaired + ' 条无法识别的数据',
        '检查导出文件是否被手工改过'
      ));
    }
    const report = Validate.store(store);
    return { store, issues: issues.concat(report.errors, report.warnings) };
  }

  function csvCell(value) {
    const text = value == null ? '' : String(value);
    if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function toCSV(store) {
    const data = store || {};
    const lines = [HEADER.join(',')];

    (data.tasks || []).forEach((task) => {
      lines.push([
        'task', task.id, task.subject, task.name, task.estMin, task.priority, task.deadline || ''
      ].map(csvCell).join(','));
    });

    (data.slots || []).forEach((slot) => {
      lines.push([
        'slot', slot.id, '', '', '', '', '',
        slot.date, slot.start, slot.end, slot.crossMidnight ? 'true' : 'false'
      ].map(csvCell).join(','));
    });

    (data.plans || []).forEach((plan) => {
      lines.push([
        'plan', plan.id, '', '', '', '', '',
        plan.date, '', '', '',
        plan.startMin, plan.endMin, plan.taskId, plan.slotId
      ].map(csvCell).join(','));
    });

    (data.records || []).forEach((record) => {
      lines.push([
        'record', record.planId, '', '', '', '', '',
        '', '', '', '',
        '', '', record.taskId, '',
        record.status, record.actualMin, record.updatedAt || ''
      ].map(csvCell).join(','));
    });

    return BOM + lines.join('\r\n') + '\r\n';
  }

  /** RFC4180 风格解析：支持引号包裹、转义双引号、CRLF */
  function parseCSV(text) {
    const src = String(text).replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 1; } else { inQuotes = false; }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field); field = '';
      } else if (ch === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
      } else if (ch !== '\r') {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ''));
  }

  function fromCSV(text) {
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error('SCHEMA');

    const header = rows[0].map((cell) => String(cell).trim());
    const index = {};
    header.forEach((name, i) => { index[name] = i; });
    if (index.type == null) throw new Error('SCHEMA');

    const store = { version: 1, tasks: [], slots: [], plans: [], records: [], meta: {} };
    const issues = [];

    const at = (row, name) => {
      const i = index[name];
      if (i == null) return '';
      return row[i] == null ? '' : String(row[i]).trim();
    };
    const num = (row, name) => {
      const value = Number(at(row, name));
      return isFinite(value) ? value : NaN;
    };

    for (let i = 1; i < rows.length; i += 1) {
      const row = rows[i];
      const type = at(row, 'type');
      const id = at(row, 'id');

      if (type === 'task') {
        if (!id) { issues.push(Validate.issue('IMPORT_ROW_INVALID', 'warning', '第 ' + (i + 1) + ' 行任务缺少 id，已跳过')); continue; }
        store.tasks.push({
          id,
          subject: at(row, 'subject'),
          name: at(row, 'name'),
          estMin: num(row, 'estMin'),
          priority: num(row, 'priority'),
          deadline: at(row, 'deadline') || null,
          createdAt: at(row, 'updatedAt') || new Date().toISOString()
        });
      } else if (type === 'slot') {
        if (!id) { issues.push(Validate.issue('IMPORT_ROW_INVALID', 'warning', '第 ' + (i + 1) + ' 行时段缺少 id，已跳过')); continue; }
        store.slots.push({
          id,
          date: at(row, 'date'),
          start: at(row, 'start'),
          end: at(row, 'end'),
          crossMidnight: at(row, 'crossMidnight') === 'true'
        });
      } else if (type === 'plan') {
        const planId = id || ('p_' + at(row, 'taskId'));
        const startMin = num(row, 'startMin');
        const endMin = num(row, 'endMin');
        if (!at(row, 'taskId') || !isFinite(startMin) || !isFinite(endMin)) {
          issues.push(Validate.issue('IMPORT_ROW_INVALID', 'warning', '第 ' + (i + 1) + ' 行排程数据不完整，已跳过'));
          continue;
        }
        store.plans.push({
          id: planId,
          taskId: at(row, 'taskId'),
          slotId: at(row, 'slotId'),
          date: at(row, 'date'),
          startMin,
          endMin
        });
      } else if (type === 'record') {
        const status = at(row, 'status');
        if (status !== 'done' && status !== 'skipped') {
          issues.push(Validate.issue('IMPORT_ROW_INVALID', 'warning', '第 ' + (i + 1) + ' 行执行记录状态非法，已跳过'));
          continue;
        }
        store.records.push({
          planId: id,
          taskId: at(row, 'taskId'),
          status,
          actualMin: Math.max(0, num(row, 'actualMin') || 0),
          updatedAt: at(row, 'updatedAt') || new Date().toISOString()
        });
      } else {
        issues.push(Validate.issue('IMPORT_ROW_INVALID', 'warning', '第 ' + (i + 1) + ' 行类型未知（' + type + '），已跳过'));
      }
    }

    const normalized = Storage.normalize(store);
    const report = Validate.store(normalized.store);
    return { store: normalized.store, issues: issues.concat(report.errors, report.warnings) };
  }

  /** 规范化指纹：只保留业务字段，按 id 排序，用于校验"导入前后统计一致" */
  function fingerprint(store) {
    const data = store || {};
    const pick = (list, keys) => (list || [])
      .map((item) => keys.map((key) => (item[key] == null ? '' : item[key])))
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    return JSON.stringify({
      tasks: pick(data.tasks, ['id', 'subject', 'name', 'estMin', 'priority', 'deadline']),
      slots: pick(data.slots, ['id', 'date', 'start', 'end', 'crossMidnight']),
      plans: pick(data.plans, ['id', 'taskId', 'slotId', 'date', 'startMin', 'endMin']),
      records: pick(data.records, ['planId', 'taskId', 'status', 'actualMin'])
    });
  }

  function download(filename, content, mime) {
    if (typeof document === 'undefined') throw new Error('NO_DOM');
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { HEADER, toJSON, fromJSON, toCSV, fromCSV, parseCSV, fingerprint, download };
});
