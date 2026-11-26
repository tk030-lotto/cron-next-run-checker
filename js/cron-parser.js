(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CronChecker = root.CronChecker || {};
    Object.assign(root.CronChecker, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_INPUT_LENGTH = 2000;

  const FIELD_SPECS = Object.freeze([
    Object.freeze({ key: 'minute', label: '分', min: 0, max: 59, totalDistinctCount: 60 }),
    Object.freeze({ key: 'hour', label: '時', min: 0, max: 23, totalDistinctCount: 24 }),
    Object.freeze({ key: 'dayOfMonth', label: '日', min: 1, max: 31, totalDistinctCount: 31 }),
    Object.freeze({ key: 'month', label: '月', min: 1, max: 12, totalDistinctCount: 12 }),
    Object.freeze({ key: 'dayOfWeek', label: '曜日', min: 0, max: 7, totalDistinctCount: 7 }),
  ]);

  const FULLWIDTH_CHAR_RE = /[\uFF01-\uFF5E、。ー−‐―]/;

  const NAME_ALIAS_RE =
    /\b(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|SUN|MON|TUE|WED|THU|FRI|SAT)\b|[A-Za-z]{2,}/i;
  const DIGITS_RE = /^\d+$/;

  function makeError(field, code, message) {
    return { field, code, message };
  }

  function fail(field, code, message) {
    return { ok: false, error: makeError(field, code, message) };
  }

  function sortUniqueNumbers(numbers) {
    return Array.from(new Set(numbers)).sort((a, b) => a - b);
  }

  function expandRange(start, end, step) {
    const list = [];
    for (let v = start; v <= end; v += step) {
      list.push(v);
    }
    return list;
  }

  function parseIntegerToken(token, spec, itemContext) {
    if (!DIGITS_RE.test(token)) {
      return fail(spec.key, 'INVALID_NUMBER', `${spec.label}フィールドの「${itemContext}」を数値として解釈できません。`);
    }
    const value = Number(token);
    if (!Number.isSafeInteger(value) || value < spec.min || value > spec.max) {
      return fail(
        spec.key,
        'OUT_OF_RANGE',
        `${spec.label}フィールドの値「${token}」が範囲外です（${spec.min}〜${spec.max} を指定してください）。`
      );
    }
    return { ok: true, value };
  }

  function parseRange(rangeStr, spec, itemContext) {
    const parts = rangeStr.split('-');
    if (parts.length !== 2 || parts[0] === '' || parts[1] === '') {
      return fail(
        spec.key,
        'INVALID_RANGE_SYNTAX',
        `${spec.label}フィールドの範囲指定「${itemContext}」の形式が正しくありません（「開始-終了」の形式で指定してください）。`
      );
    }

    const startRes = parseIntegerToken(parts[0], spec, itemContext);
    if (!startRes.ok) {
      return startRes;
    }
    const endRes = parseIntegerToken(parts[1], spec, itemContext);
    if (!endRes.ok) {
      return endRes;
    }
    if (startRes.value > endRes.value) {
      return fail(
        spec.key,
        'REVERSED_RANGE',
        `${spec.label}フィールドの範囲「${rangeStr}」の開始値が終了値より大きくなっています。`
      );
    }

    return { ok: true, start: startRes.value, end: endRes.value };
  }

  function parseStepItem(item, spec) {
    const slashParts = item.split('/');
    if (slashParts.length > 2) {
      return fail(spec.key, 'MULTIPLE_SLASHES', `${spec.label}フィールドの「${item}」に / が複数含まれています。`);
    }

    const [baseStr, stepStr] = slashParts;
    if (!DIGITS_RE.test(stepStr)) {
      return fail(
        spec.key,
        'INVALID_STEP',
        `${spec.label}フィールドの間隔「${item}」の指定が正しくありません。/ の後ろには 1〜${spec.max} の整数を指定してください。`
      );
    }

    const step = Number(stepStr);
    if (!Number.isSafeInteger(step) || step < 1 || step > spec.max) {
      return fail(
        spec.key,
        'STEP_OUT_OF_RANGE',
        `${spec.label}フィールドの間隔「${stepStr}」が範囲外です（1〜${spec.max} を指定してください）。`
      );
    }

    if (baseStr === '*') {
      return {
        ok: true,
        values: expandRange(spec.min, spec.max, step),
        token: { type: 'step', baseType: 'wildcard', start: spec.min, end: spec.max, step },
      };
    }

    if (baseStr.includes('-')) {
      const rangeRes = parseRange(baseStr, spec, item);
      if (!rangeRes.ok) {
        return rangeRes;
      }
      return {
        ok: true,
        values: expandRange(rangeRes.start, rangeRes.end, step),
        token: { type: 'step', baseType: 'range', start: rangeRes.start, end: rangeRes.end, step },
      };
    }

    return fail(
      spec.key,
      'INVALID_STEP_BASE',
      `${spec.label}フィールドの「${item}」の形式が正しくありません。/ の左側は * または「開始-終了」の形式で指定してください。`
    );
  }

  function parseListItem(item, spec) {
    if (item.includes('/')) {
      return parseStepItem(item, spec);
    }
    if (item === '*') {
      return { ok: true, values: expandRange(spec.min, spec.max, 1), token: { type: 'wildcard' } };
    }
    if (item.includes('-')) {
      const rangeRes = parseRange(item, spec, item);
      if (!rangeRes.ok) {
        return rangeRes;
      }
      return {
        ok: true,
        values: expandRange(rangeRes.start, rangeRes.end, 1),
        token: { type: 'range', start: rangeRes.start, end: rangeRes.end },
      };
    }

    const intRes = parseIntegerToken(item, spec, item);
    if (!intRes.ok) {
      return intRes;
    }
    return { ok: true, values: [intRes.value], token: { type: 'value', value: intRes.value } };
  }

  function validateFieldCharacters(raw, spec) {
    if (FULLWIDTH_CHAR_RE.test(raw)) {
      return makeError(
        spec.key,
        'FULLWIDTH_CHAR',
        `${spec.label}フィールドに全角文字が含まれています。半角で入力してください。`
      );
    }

    if (/[A-Za-z]/.test(raw)) {
      if ((spec.key === 'month' || spec.key === 'dayOfWeek') && NAME_ALIAS_RE.test(raw)) {
        return makeError(
          spec.key,
          'NAMED_VALUE_UNSUPPORTED',
          `月・曜日の英字名（JAN、MON など）には対応していません。数字（${spec.min}〜${spec.max}）で指定してください。`
        );
      }
      if (NAME_ALIAS_RE.test(raw)) {
        return makeError(
          spec.key,
          'NAMED_VALUE_UNSUPPORTED',
          `${spec.label}フィールドで英字名や文字表記は使用できません。数字（${spec.min}〜${spec.max}）で指定してください。`
        );
      }
      return makeError(
        spec.key,
        'UNSUPPORTED_SYMBOL',
        `${spec.label}フィールドに非対応の記号（L、W など）または英字が含まれています。使用できるのは数字（${spec.min}〜${spec.max}）と * , - / です。`
      );
    }

    if (/[^0-9*,\-/]/.test(raw)) {
      return makeError(
        spec.key,
        'UNSUPPORTED_CHAR',
        `${spec.label}フィールドに使用できない文字（?、# など）が含まれています。使用できるのは数字（${spec.min}〜${spec.max}）と * , - / です。`
      );
    }

    return null;
  }

  function parseField(raw, spec) {
    const charError = validateFieldCharacters(raw, spec);
    if (charError) {
      return { ok: false, errors: [charError] };
    }

    const items = raw.split(',');
    if (items.some((part) => part === '')) {
      return {
        ok: false,
        errors: [makeError(spec.key, 'EMPTY_LIST_ITEM', `${spec.label}フィールドのカンマ区切りに空の要素があります。`)],
      };
    }

    const collectedValues = [];
    const tokens = [];
    const errors = [];

    for (let i = 0; i < items.length; i += 1) {
      const parsedItem = parseListItem(items[i], spec);
      if (!parsedItem.ok) {
        errors.push(parsedItem.error);
      } else {
        collectedValues.push(...parsedItem.values);
        tokens.push(parsedItem.token);
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    const rawValues = sortUniqueNumbers(collectedValues);
    const values =
      spec.key === 'dayOfWeek' ? sortUniqueNumbers(rawValues.map((v) => (v === 7 ? 0 : v))) : rawValues.slice();

    return {
      ok: true,
      field: {
        raw,
        values,
        rawValues,
        isWildcard: raw.startsWith('*'),
        coversAllValues: values.length === spec.totalDistinctCount,
        tokens,
      },
    };
  }

  function checkPreprocessErrors(input) {
    if (input.length > MAX_INPUT_LENGTH) {
      return [makeError(null, 'INPUT_TOO_LONG', `入力が長すぎます（${MAX_INPUT_LENGTH}文字以内で入力してください）。`)];
    }

    const errors = [];
    if (/[\r\n]/.test(input)) {
      errors.push(makeError(null, 'NEWLINE', 'cron式に改行が含まれています。1行で入力してください。'));
    }
    if (input.includes('\u3000')) {
      errors.push(
        makeError(null, 'FULLWIDTH_SPACE', '全角スペースが含まれています。フィールドの区切りには半角スペースを使用してください。')
      );
    }
    if (input.includes('\t')) {
      errors.push(makeError(null, 'TAB', 'タブ文字が含まれています。フィールドの区切りには半角スペースを使用してください。'));
    }
    return errors;
  }

  function failResult(errors) {
    return { ok: false, empty: false, error: errors[0], errors };
  }

  function parseCron(input) {
    if (typeof input !== 'string' || input.trim() === '') {
      return { ok: false, empty: true, error: null, errors: [] };
    }

    const preErrors = checkPreprocessErrors(input);
    if (preErrors.length > 0) {
      return failResult(preErrors);
    }

    const trimmed = input.trim();
    if (trimmed.startsWith('@')) {
      return failResult([
        makeError(null, 'ALIAS_UNSUPPORTED', '別名表記には対応していません。5フィールドの数値形式で入力してください。'),
      ]);
    }

    const parts = trimmed.split(/ +/);
    if (parts.length === 6) {
      return failResult([
        makeError(
          null,
          'SIX_FIELDS_UNSUPPORTED',
          '6フィールド形式（秒フィールド付き）には対応していません。分・時・日・月・曜日の5フィールドで入力してください。'
        ),
      ]);
    }
    if (parts.length !== 5) {
      return failResult([
        makeError(
          null,
          'INVALID_FIELD_COUNT',
          `フィールドは半角スペース区切りで5つ（分・時・日・月・曜日）指定してください（現在は ${parts.length} 個です）。`
        ),
      ]);
    }

    const fields = {};
    const fieldErrors = [];

    for (let i = 0; i < FIELD_SPECS.length; i += 1) {
      const spec = FIELD_SPECS[i];
      const fieldRes = parseField(parts[i], spec);
      if (!fieldRes.ok) {
        fieldErrors.push(...fieldRes.errors);
      } else {
        fields[spec.key] = fieldRes.field;
      }
    }

    if (fieldErrors.length > 0) {
      return failResult(fieldErrors);
    }

    return { ok: true, empty: false, raw: trimmed, fields };
  }

  return { FIELD_SPECS, parseCron };
});
