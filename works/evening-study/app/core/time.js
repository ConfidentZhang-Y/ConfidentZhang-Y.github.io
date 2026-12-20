/**
 * Core.Time —— 时间解析与区间计算
 *
 * 统一约定：一天内部的时刻用"从当天 00:00 起的分钟数"表示（0..1439）。
 * 跨零点时段（如 22:00–01:00）结束时刻记作 > 1440 的分钟数（01:00 -> 1500），
 * 这样区间长度、重叠判断都退化成普通的一维比较，不需要特判。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Core = root.Core || {}; root.Core.Time = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HHMM_RE = /^\s*(\d{1,2})\s*[:：]\s*(\d{1,2})\s*$/;
  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  /** "9:5" / "09:05" / "9:05" -> 545；非法（25:00、abc、12:99）返回 null */
  function parseHHMM(text) {
    if (typeof text !== 'string') return null;
    const m = HHMM_RE.exec(text);
    if (!m) return null;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
  }

  function two(n) {
    return String(n).padStart(2, '0');
  }

  /** 545 -> "09:05"；1500 -> "次日 01:00" */
  function fmtHHMM(min) {
    if (!isFinite(min)) return '--:--';
    const dayOffset = Math.floor(min / 1440);
    const rest = ((min % 1440) + 1440) % 1440;
    const clock = two(Math.floor(rest / 60)) + ':' + two(rest % 60);
    return dayOffset > 0 ? '次日 ' + clock : clock;
  }

  /** 不带"次日"前缀的纯时钟 */
  function fmtClock(min) {
    const rest = ((min % 1440) + 1440) % 1440;
    return two(Math.floor(rest / 60)) + ':' + two(rest % 60);
  }

  /** 90 -> "1 小时 30 分"；45 -> "45 分"；0 -> "0 分" */
  function fmtDur(min) {
    const total = Math.max(0, Math.round(min || 0));
    const hour = Math.floor(total / 60);
    const rest = total % 60;
    if (hour && rest) return hour + ' 小时 ' + rest + ' 分';
    if (hour) return hour + ' 小时';
    return rest + ' 分';
  }

  /** 解析 "2026-11-26" -> 本地零点的 Date；非法或不存在（2026-02-31）返回 null */
  function parseDateStr(text) {
    if (typeof text !== 'string') return null;
    const m = DATE_RE.exec(text.trim());
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function toDateStr(date) {
    return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
  }

  function todayStr() {
    return toDateStr(new Date());
  }

  function addDays(dateStr, days) {
    const date = parseDateStr(dateStr);
    if (!date) return dateStr;
    date.setDate(date.getDate() + days);
    return toDateStr(date);
  }

  function diffDays(fromStr, toStr) {
    const a = parseDateStr(fromStr);
    const b = parseDateStr(toStr);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  /** 把 (日期, 当天分钟) 折成一个可比较的绝对分钟数，跨零点也正确 */
  function absMinute(dateStr, minute) {
    const date = parseDateStr(dateStr);
    if (!date) return NaN;
    return Math.floor(date.getTime() / 60000) + minute;
  }

  /** (日期, 分钟) -> 真实日期串，22:00 起点 + 200 分钟会滚到次日 */
  function dateOfMin(dateStr, minute) {
    const date = parseDateStr(dateStr);
    if (!date) return dateStr;
    const dayOffset = Math.floor(minute / 1440);
    date.setDate(date.getDate() + dayOffset);
    return toDateStr(date);
  }

  /** "2026-11-26" -> "11-26 周四" */
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  function fmtDateCN(dateStr) {
    const date = parseDateStr(dateStr);
    if (!date) return dateStr || '--';
    return two(date.getMonth() + 1) + '-' + two(date.getDate()) + ' ' + WEEKDAYS[date.getDay()];
  }

  /** 解析"本地时间"ISO 串（2026-11-26T22:00），无时区后缀，按本地时间理解 */
  function parseLocalISO(text) {
    if (typeof text !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
    if (!m) return null;
    const date = parseDateStr(m[1] + '-' + m[2] + '-' + m[3]);
    if (!date) return null;
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    if (hour > 23 || minute > 59) return null;
    date.setHours(hour, minute, Number(m[6] || 0), 0);
    return date;
  }

  /** Date -> "2026-11-26T22:00"（本地） */
  function toLocalISO(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';
    return toDateStr(date) + 'T' + two(date.getHours()) + ':' + two(date.getMinutes());
  }

  /**
   * 时段 -> 分钟区间。
   * 返回 { ok, startMin, endMin, duration, error }
   * 规则：未勾跨零点时要求 end > start；勾了跨零点则要求 end < start，end 记入次日。
   */
  function slotRange(slot) {
    const empty = { ok: false, startMin: NaN, endMin: NaN, duration: 0, error: null };
    if (!slot || typeof slot !== 'object') {
      return Object.assign({}, empty, { error: 'TIME_FORMAT' });
    }
    const startMin = parseHHMM(slot.start);
    const endMinRaw = parseHHMM(slot.end);
    if (startMin === null || endMinRaw === null) {
      return Object.assign({}, empty, { error: 'TIME_FORMAT' });
    }

    if (slot.crossMidnight) {
      if (endMinRaw > startMin) {
        return Object.assign({}, empty, { startMin, error: 'CROSS_MIDNIGHT_FLAG_MISMATCH' });
      }
      if (endMinRaw === startMin) {
        return Object.assign({}, empty, { startMin, endMin: endMinRaw, error: 'SLOT_ZERO_LENGTH' });
      }
      const endMin = endMinRaw + 1440;
      return { ok: true, startMin, endMin, duration: endMin - startMin, error: null };
    }

    if (endMinRaw === startMin) {
      return Object.assign({}, empty, { startMin, endMin: endMinRaw, error: 'SLOT_ZERO_LENGTH' });
    }
    if (endMinRaw < startMin) {
      return Object.assign({}, empty, { startMin, endMin: endMinRaw, error: 'TIME_END_NOT_AFTER_START' });
    }
    return { ok: true, startMin, endMin: endMinRaw, duration: endMinRaw - startMin, error: null };
  }

  /** 两个 {startMin,endMin} 区间是否重叠（半开区间 [start,end)） */
  function overlap(a, b) {
    if (!a || !b) return false;
    return a.startMin < b.endMin && b.startMin < a.endMin;
  }

  return {
    HHMM_RE,
    DATE_RE,
    parseHHMM,
    fmtHHMM,
    fmtClock,
    fmtDur,
    parseDateStr,
    toDateStr,
    todayStr,
    addDays,
    diffDays,
    absMinute,
    dateOfMin,
    fmtDateCN,
    parseLocalISO,
    toLocalISO,
    slotRange,
    overlap
  };
});
