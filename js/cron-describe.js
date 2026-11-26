(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CronChecker = root.CronChecker || {};
    Object.assign(root.CronChecker, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // インデックス7の'日曜日'は、範囲指定 5-7 の終端（7）を日曜日として扱うために必要
  const WEEKDAY_NAMES = Object.freeze([
    '日曜日',
    '月曜日',
    '火曜日',
    '水曜日',
    '木曜日',
    '金曜日',
    '土曜日',
    '日曜日',
  ]);

  // カレンダー上で存在し得る最大日数（2月はうるう年を含めて29とし、2月29日判定にも用いる）
  const MONTH_MAX_DAYS = Object.freeze([0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);

  const UNIT_STEP_LABELS = Object.freeze({
    分: '分ごと',
    時: '時間ごと',
    日: '日ごと',
    月: 'か月ごと',
  });

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function expandStepTokenValues(token) {
    const list = [];
    for (let v = token.start; v <= token.end; v += token.step) {
      list.push(v);
    }
    return list;
  }

  function shouldExpandStepAsValues(token, unit) {
    const expanded = expandStepTokenValues(token);
    if (expanded.length > 2) {
      return false;
    }
    if (token.baseType === 'wildcard') {
      if (unit === '分' && 60 % token.step === 0) {
        return false;
      }
      if (unit === '時' && 24 % token.step === 0) {
        return false;
      }
    }
    return true;
  }

  function isAllValueTokens(field) {
    return field.tokens.length >= 1 && field.tokens.every((t) => t.type === 'value');
  }

  function formatStepSuffix(step, unit) {
    return step + (UNIT_STEP_LABELS[unit] || unit + 'ごと');
  }

  function isNumberInTokenRangeOrStep(num, other) {
    if (other.type === 'range') {
      return num >= other.start && num <= other.end;
    }
    if (other.type === 'step') {
      return num >= other.start && num <= other.end && (num - other.start) % other.step === 0;
    }
    return false;
  }

  function isValueCoveredByOtherToken(token, tokens, isDow) {
    if (token.type !== 'value') {
      return false;
    }
    const candidates = isDow && (token.value === 0 || token.value === 7) ? [0, 7] : [token.value];
    return tokens.some((other) => other !== token && candidates.some((n) => isNumberInTokenRangeOrStep(n, other)));
  }

  function getEffectiveTokens(field, isDow) {
    return field.tokens.filter((t) => !isValueCoveredByOtherToken(t, field.tokens, isDow));
  }

  function isSingleWildcardStepInterval(field, unit, isDow) {
    const effective = getEffectiveTokens(field, isDow);
    return (
      effective.length === 1 &&
      effective[0].type === 'step' &&
      effective[0].baseType === 'wildcard' &&
      !shouldExpandStepAsValues(effective[0], unit)
    );
  }

  function formatStandardTokenParts(token, unit) {
    if (token.type === 'wildcard') {
      return ['毎' + unit];
    }
    if (token.type === 'value') {
      return [token.value + unit];
    }
    if (token.type === 'range') {
      return [token.start + unit + 'から' + token.end + unit];
    }
    if (token.type === 'step') {
      if (shouldExpandStepAsValues(token, unit)) {
        return expandStepTokenValues(token).map((v) => v + unit);
      }
      const stepLabel = formatStepSuffix(token.step, unit);
      if (token.baseType === 'wildcard') {
        return [stepLabel];
      }
      return [token.start + unit + 'から' + token.end + unit + 'の' + stepLabel];
    }
    return [];
  }

  function formatDowTokenParts(token) {
    if (token.type === 'wildcard') {
      return ['毎日'];
    }
    if (token.type === 'value') {
      return [WEEKDAY_NAMES[token.value]];
    }
    if (token.type === 'range') {
      return [WEEKDAY_NAMES[token.start] + 'から' + WEEKDAY_NAMES[token.end]];
    }
    if (token.type === 'step') {
      const expanded = [];
      for (let v = token.start; v <= token.end; v += token.step) {
        const norm = v === 7 ? 0 : v;
        if (!expanded.includes(norm)) {
          expanded.push(norm);
        }
      }
      expanded.sort((a, b) => a - b);
      return [expanded.map((d) => WEEKDAY_NAMES[d]).join('・')];
    }
    return [];
  }

  function formatFieldList(field, isDow, formatValueFn, formatTokenPartsFn) {
    if (isAllValueTokens(field)) {
      return field.values.map(formatValueFn).join('・');
    }

    const effective = getEffectiveTokens(field, isDow);
    const seen = new Set();
    const parts = [];
    for (let i = 0; i < effective.length; i += 1) {
      const pieces = formatTokenPartsFn(effective[i]);
      for (let j = 0; j < pieces.length; j += 1) {
        if (!seen.has(pieces[j])) {
          seen.add(pieces[j]);
          parts.push(pieces[j]);
        }
      }
    }
    return parts.join('・');
  }

  function formatTokenList(field, unit) {
    return formatFieldList(field, false, (v) => v + unit, (t) => formatStandardTokenParts(t, unit));
  }

  function describeDowPhrase(dowField) {
    if (dowField.values.length === 1) {
      return '毎週' + WEEKDAY_NAMES[dowField.values[0]];
    }
    if (
      dowField.values.length === 5 &&
      dowField.values[0] === 1 &&
      dowField.values[1] === 2 &&
      dowField.values[2] === 3 &&
      dowField.values[3] === 4 &&
      dowField.values[4] === 5
    ) {
      return '平日（月曜日から金曜日）';
    }
    if (dowField.coversAllValues) {
      return '毎日';
    }
    return '毎週' + formatFieldList(dowField, true, (d) => WEEKDAY_NAMES[d], formatDowTokenParts);
  }

  function describeDomPhrase(domField, includeEveryMonthPrefix) {
    const usePrefix = includeEveryMonthPrefix && !isSingleWildcardStepInterval(domField, '日', false);
    const prefix = usePrefix ? '毎月' : '';
    if (domField.values.length === 1) {
      return prefix + domField.values[0] + '日';
    }
    return prefix + formatTokenList(domField, '日');
  }

  function formatValidDaysForMonth(month, validDays, domField) {
    if (month === 2 && validDays.includes(29)) {
      if (validDays.length === 1) {
        return '29日（うるう年のみ）';
      }
      const normalDays = validDays.filter((d) => d !== 29).map((d) => d + '日');
      return normalDays.join('・') + '・29日（29日はうるう年のみ）';
    }
    if (validDays.length === domField.values.length) {
      return describeDomPhrase(domField, false);
    }
    return validDays.map((d) => d + '日').join('・');
  }

  function analyzeMonthDomPairs(monthField, domField) {
    return monthField.values.map((m) => {
      const maxDays = MONTH_MAX_DAYS[m];
      const validDays = domField.values.filter((d) => d <= maxDays);
      return {
        month: m,
        validDays,
        hasMissingDays: validDays.length < domField.values.length,
        hasLeapOnly: m === 2 && validDays.includes(29),
      };
    });
  }

  function describeMonthPrefix(monthField) {
    if (isSingleWildcardStepInterval(monthField, '月', false)) {
      return formatStepSuffix(getEffectiveTokens(monthField, false)[0].step, '月');
    }
    if (monthField.values.length === 1) {
      return '毎年' + monthField.values[0] + '月';
    }
    return '毎年' + formatTokenList(monthField, '月');
  }

  function describeMonthWithDomOnly(monthField, domField, monthPrefix) {
    const entries = analyzeMonthDomPairs(monthField, domField);
    const validEntries = entries.filter((e) => e.validDays.length > 0);

    if (validEntries.length === 0) {
      return monthPrefix + describeDomPhrase(domField, false) + '（存在しない日付のため実行されません）';
    }

    if (validEntries.every((e) => !e.hasMissingDays && !e.hasLeapOnly)) {
      if (validEntries.length === entries.length) {
        return monthPrefix + describeDomPhrase(domField, false);
      }
      const validMonthsText = validEntries.map((e) => e.month + '月').join('・');
      return '毎年' + validMonthsText + describeDomPhrase(domField, false);
    }

    if (validEntries.length === 1) {
      const only = validEntries[0];
      return '毎年' + only.month + '月' + formatValidDaysForMonth(only.month, only.validDays, domField);
    }

    return (
      '毎年' +
      validEntries.map((e) => e.month + '月' + formatValidDaysForMonth(e.month, e.validDays, domField)).join('・')
    );
  }

  function describeMonthWithCombinedCondition(monthField, domField, dowField, monthPrefix, isAnd) {
    const entries = analyzeMonthDomPairs(monthField, domField);
    const dowText = describeDowPhrase(dowField);
    const connector = isAnd ? ' かつ ' : ' または ';

    if (entries.every((e) => !e.hasMissingDays && !e.hasLeapOnly)) {
      return monthPrefix + '（' + describeDomPhrase(domField, false) + connector + dowText + '）';
    }

    const validEntries = entries.filter((e) => e.validDays.length > 0);
    if (validEntries.length === 0) {
      if (isAnd) {
        return monthPrefix + describeDomPhrase(domField, false) + '（存在しない日付のため実行されません）';
      }
      return monthPrefix + ' ' + dowText;
    }

    const targetEntries = isAnd ? validEntries : entries;
    if (targetEntries.length === 1) {
      const only = targetEntries[0];
      const prefix = isAnd && validEntries.length < entries.length ? '毎年' + only.month + '月' : monthPrefix;
      return prefix + '（' + formatValidDaysForMonth(only.month, only.validDays, domField) + connector + dowText + '）';
    }

    return (
      '毎年' +
      targetEntries
        .map((e) => {
          if (e.validDays.length === 0) {
            return e.month + '月（' + dowText + '）';
          }
          return e.month + '月（' + formatValidDaysForMonth(e.month, e.validDays, domField) + connector + dowText + '）';
        })
        .join('・')
    );
  }

  function formatMinuteClause(minuteField) {
    if (minuteField.coversAllValues) {
      return '毎分';
    }
    if (isSingleWildcardStepInterval(minuteField, '分', false)) {
      return getEffectiveTokens(minuteField, false)[0].step + '分ごと';
    }
    return formatTokenList(minuteField, '分');
  }

  function describeTimePart(minuteField, hourField) {
    if (hourField.coversAllValues && minuteField.coversAllValues) {
      return { text: '毎分', hasImplicitSchedule: true };
    }
    if (hourField.coversAllValues && isSingleWildcardStepInterval(minuteField, '分', false)) {
      return { text: getEffectiveTokens(minuteField, false)[0].step + '分ごと', hasImplicitSchedule: true };
    }
    if (hourField.coversAllValues) {
      return { text: '毎時 ' + formatTokenList(minuteField, '分'), hasImplicitSchedule: true };
    }
    if (!hourField.coversAllValues && isSingleWildcardStepInterval(hourField, '時', false)) {
      return {
        text: getEffectiveTokens(hourField, false)[0].step + '時間ごと（' + formatMinuteClause(minuteField) + '）',
        hasImplicitSchedule: true,
      };
    }
    if (hourField.values.length === 1 && minuteField.values.length === 1) {
      return { text: hourField.values[0] + ':' + pad2(minuteField.values[0]), hasImplicitSchedule: false };
    }
    if (isAllValueTokens(hourField) && hourField.values.length <= 4 && isAllValueTokens(minuteField) && minuteField.values.length <= 4) {
      const times = [];
      for (let h = 0; h < hourField.values.length; h += 1) {
        for (let m = 0; m < minuteField.values.length; m += 1) {
          times.push(hourField.values[h] + ':' + pad2(minuteField.values[m]));
        }
      }
      if (times.length <= 6) {
        return { text: times.join('・'), hasImplicitSchedule: false };
      }
    }

    return {
      text: formatTokenList(hourField, '時') + ' ' + formatMinuteClause(minuteField),
      hasImplicitSchedule: false,
    };
  }

  function describeDatePart(domField, monthField, dowField, hasImplicitSchedule) {
    // スケジュール側（cron-schedule.js）と同じく isWildcard（* 始まり）で AND/OR を判定する
    const isAnd = domField.isWildcard || dowField.isWildcard;
    const monthAll = monthField.coversAllValues;
    const domAll = domField.coversAllValues;
    const dowAll = dowField.coversAllValues;

    if (monthAll) {
      if (isAnd) {
        if (domAll && dowAll) {
          return hasImplicitSchedule ? '' : '毎日';
        }
        if (!domAll && dowAll) {
          return describeDomPhrase(domField, true);
        }
        if (domAll && !dowAll) {
          return describeDowPhrase(dowField);
        }
        return describeDomPhrase(domField, true) + ' かつ ' + describeDowPhrase(dowField);
      }

      if (domAll || dowAll) {
        return hasImplicitSchedule ? '' : '毎日';
      }
      return describeDomPhrase(domField, true) + ' または ' + describeDowPhrase(dowField);
    }

    const monthPrefix = describeMonthPrefix(monthField);

    if (isAnd) {
      if (domAll && dowAll) {
        return hasImplicitSchedule ? monthPrefix : monthPrefix + ' 毎日';
      }
      if (!domAll && dowAll) {
        return describeMonthWithDomOnly(monthField, domField, monthPrefix);
      }
      if (domAll && !dowAll) {
        return monthPrefix + ' ' + describeDowPhrase(dowField);
      }
      return describeMonthWithCombinedCondition(monthField, domField, dowField, monthPrefix, true);
    }

    if (domAll || dowAll) {
      return hasImplicitSchedule ? monthPrefix : monthPrefix + ' 毎日';
    }
    return describeMonthWithCombinedCondition(monthField, domField, dowField, monthPrefix, false);
  }

  function describeCron(parsed) {
    if (!parsed || !parsed.ok || !parsed.fields) {
      return '';
    }
    const fields = parsed.fields;
    const timeInfo = describeTimePart(fields.minute, fields.hour);
    const dateText = describeDatePart(
      fields.dayOfMonth,
      fields.month,
      fields.dayOfWeek,
      timeInfo.hasImplicitSchedule
    );
    return dateText ? dateText + ' ' + timeInfo.text : timeInfo.text;
  }

  return { describeCron };
});
