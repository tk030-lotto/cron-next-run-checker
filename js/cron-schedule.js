(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CronChecker = root.CronChecker || {};
    Object.assign(root.CronChecker, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // カレンダー上で存在し得る最大日数（2月はうるう年を含めて29とし、各年の実日数は daysInMonth で判定する）
  const MONTH_MAX_DAYS = Object.freeze([0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
  const WEEKDAY_SHORT = Object.freeze(['日', '月', '火', '水', '木', '金', '土']);
  const DEFAULT_COUNT = 5;
  const DEFAULT_MAX_YEARS = 50;
  const DEFAULT_MAX_ITERATIONS = 100000;

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    if (month === 2) {
      return isLeapYear(year) ? 29 : 28;
    }
    return MONTH_MAX_DAYS[month];
  }

  function getWeekday(year, month, day) {
    const dt = new Date(year, month - 1, day);
    dt.setFullYear(year);
    return dt.getDay();
  }

  function findFirstGE(sortedValues, target) {
    for (let i = 0; i < sortedValues.length; i += 1) {
      if (sortedValues[i] >= target) {
        return sortedValues[i];
      }
    }
    return null;
  }

  function hasPossibleCalendarDate(parsed) {
    if (!parsed || !parsed.ok || !parsed.fields) {
      return false;
    }
    const dom = parsed.fields.dayOfMonth;
    const month = parsed.fields.month;
    const dow = parsed.fields.dayOfWeek;

    if (!dow.isWildcard || dom.isWildcard) {
      return true;
    }

    for (let i = 0; i < month.values.length; i += 1) {
      const maxDays = MONTH_MAX_DAYS[month.values[i]];
      for (let j = 0; j < dom.values.length; j += 1) {
        if (dom.values[j] <= maxDays) {
          return true;
        }
      }
    }
    return false;
  }

  function formatRunDate(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      return '';
    }
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const weekday = WEEKDAY_SHORT[date.getDay()];
    const hour = pad2(date.getHours());
    const minute = pad2(date.getMinutes());
    return year + '/' + month + '/' + day + '（' + weekday + '） ' + hour + ':' + minute;
  }

  function getNextRuns(parsed, baseDate, count, options) {
    if (!(baseDate instanceof Date) || Number.isNaN(baseDate.getTime())) {
      return { ok: false, runs: [], error: '基準日時が正しく入力されていません。' };
    }
    if (!parsed || !parsed.ok || !parsed.fields) {
      return { ok: false, runs: [], error: '有効なcron式が指定されていません。' };
    }

    const targetCount =
      typeof count === 'number' && Number.isInteger(count) && count > 0
        ? count
        : DEFAULT_COUNT;
    const opts = options || {};
    const maxYears =
      typeof opts.maxYears === 'number' && opts.maxYears > 0
        ? opts.maxYears
        : DEFAULT_MAX_YEARS;
    const maxIterations =
      typeof opts.maxIterations === 'number' && opts.maxIterations > 0
        ? opts.maxIterations
        : DEFAULT_MAX_ITERATIONS;

    if (!hasPossibleCalendarDate(parsed)) {
      return {
        ok: false,
        runs: [],
        error: '指定された月と日の組み合わせに一致する日付は存在しません。',
      };
    }

    const fields = parsed.fields;
    const monthValues = fields.month.values;
    const hourValues = fields.hour.values;
    const minuteValues = fields.minute.values;
    const domSet = new Set(fields.dayOfMonth.values);
    const dowSet = new Set(fields.dayOfWeek.values);
    const domWild = fields.dayOfMonth.isWildcard;
    const dowWild = fields.dayOfWeek.isWildcard;

    function isDayMatch(y, m, d) {
      if (domWild || dowWild) {
        return domSet.has(d) && dowSet.has(getWeekday(y, m, d));
      }
      return domSet.has(d) || dowSet.has(getWeekday(y, m, d));
    }

    const startCursor = new Date(baseDate.getTime());
    startCursor.setSeconds(0, 0);
    startCursor.setMinutes(startCursor.getMinutes() + 1);

    if (Number.isNaN(startCursor.getTime())) {
      return { ok: false, runs: [], error: '基準日時の計算範囲を超えています。' };
    }

    let year = startCursor.getFullYear();
    let month = startCursor.getMonth() + 1;
    let day = startCursor.getDate();
    let hour = startCursor.getHours();
    let minute = startCursor.getMinutes();

    const endYear = year + maxYears;
    const runs = [];
    let iterations = 0;

    function advanceToNextMonth() {
      month += 1;
      if (month > 12) {
        year += 1;
        month = 1;
      }
      day = 1;
      hour = 0;
      minute = 0;
    }

    function advanceToNextDay() {
      day += 1;
      hour = 0;
      minute = 0;
      if (day > daysInMonth(year, month)) {
        advanceToNextMonth();
      }
    }

    function advanceToNextHour() {
      hour += 1;
      minute = 0;
      if (hour > 23) {
        advanceToNextDay();
      }
    }

    while (runs.length < targetCount && year <= endYear && iterations < maxIterations) {
      iterations += 1;

      const nextMonth = findFirstGE(monthValues, month);
      if (nextMonth === null) {
        year += 1;
        month = monthValues[0];
        day = 1;
        hour = 0;
        minute = 0;
        continue;
      }
      if (nextMonth !== month) {
        month = nextMonth;
        day = 1;
        hour = 0;
        minute = 0;
        continue;
      }

      const maxDays = daysInMonth(year, month);
      if (day > maxDays) {
        advanceToNextMonth();
        continue;
      }
      if (!isDayMatch(year, month, day)) {
        advanceToNextDay();
        continue;
      }

      const nextHour = findFirstGE(hourValues, hour);
      if (nextHour === null) {
        advanceToNextDay();
        continue;
      }
      if (nextHour !== hour) {
        hour = nextHour;
        minute = 0;
        continue;
      }

      const nextMinute = findFirstGE(minuteValues, minute);
      if (nextMinute === null) {
        advanceToNextHour();
        continue;
      }

      const candidate = new Date(year, month - 1, day, nextHour, nextMinute, 0, 0);
      candidate.setFullYear(year);
      if (
        candidate.getFullYear() === year &&
        candidate.getMonth() === month - 1 &&
        candidate.getDate() === day &&
        candidate.getHours() === nextHour &&
        candidate.getMinutes() === nextMinute
      ) {
        runs.push(candidate);
      }

      if (nextMinute < 59) {
        minute = nextMinute + 1;
      } else {
        advanceToNextHour();
      }
    }

    if (runs.length === 0) {
      return {
        ok: false,
        runs: [],
        error: '探索上限内に一致する実行日時が見つかりませんでした。',
      };
    }

    return { ok: true, runs: runs, error: null };
  }

  return {
    getNextRuns: getNextRuns,
    formatRunDate: formatRunDate,
    hasPossibleCalendarDate: hasPossibleCalendarDate,
  };
});
