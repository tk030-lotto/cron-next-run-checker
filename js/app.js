(function () {
  'use strict';

  const MAX_DISPLAY_RUNS = 5;
  const DATETIME_LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

  const cronInput = document.getElementById('cron-input');
  const baseDatetimeInput = document.getElementById('base-datetime');
  const resetNowBtn = document.getElementById('reset-now-btn');

  const errorSection = document.getElementById('error-section');
  const errorPrimary = document.getElementById('cron-error');
  const errorList = document.getElementById('cron-error-list');
  const emptySection = document.getElementById('empty-section');
  const descriptionSection = document.getElementById('description-section');
  const descriptionText = document.getElementById('cron-description');
  const normalizedExpr = document.getElementById('cron-normalized');
  const scheduleSection = document.getElementById('schedule-section');
  const scheduleTbody = document.getElementById('schedule-tbody');
  const scheduleNote = document.getElementById('schedule-note');

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function formatLocalDateTimeInput(date) {
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = pad2(date.getMonth() + 1);
    const day = pad2(date.getDate());
    const hour = pad2(date.getHours());
    const minute = pad2(date.getMinutes());
    return year + '-' + month + '-' + day + 'T' + hour + ':' + minute;
  }

  function parseLocalDateTimeInput(value) {
    if (typeof value !== 'string' || value.trim() === '') {
      return { ok: false, message: '基準日時を入力してください。' };
    }
    const match = DATETIME_LOCAL_RE.exec(value.trim());
    if (!match) {
      return { ok: false, message: '基準日時が正しい形式ではありません。' };
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);

    const dt = new Date(year, month - 1, day, hour, minute, 0, 0);
    dt.setFullYear(year);

    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== year ||
      dt.getMonth() !== month - 1 ||
      dt.getDate() !== day ||
      dt.getHours() !== hour ||
      dt.getMinutes() !== minute
    ) {
      return { ok: false, message: '基準日時が正しい日付・時刻ではありません。' };
    }

    return { ok: true, date: dt };
  }

  function setInvalidStates(cronInvalid, baseInvalid) {
    if (cronInvalid) {
      cronInput.setAttribute('aria-invalid', 'true');
    } else {
      cronInput.removeAttribute('aria-invalid');
    }
    if (baseInvalid) {
      baseDatetimeInput.setAttribute('aria-invalid', 'true');
    } else {
      baseDatetimeInput.removeAttribute('aria-invalid');
    }
  }

  function showEmpty() {
    errorSection.hidden = true;
    descriptionSection.hidden = true;
    scheduleSection.hidden = true;
    emptySection.hidden = false;
    errorPrimary.textContent = '';
    errorList.replaceChildren();
    errorList.hidden = true;
    setInvalidStates(false, false);
  }

  function showError(primaryMessage, extraMessages, invalidFlags) {
    emptySection.hidden = true;
    descriptionSection.hidden = true;
    scheduleSection.hidden = true;
    errorSection.hidden = false;

    if (errorPrimary.textContent !== primaryMessage) {
      errorPrimary.textContent = primaryMessage;
    }

    const extras = Array.isArray(extraMessages) ? extraMessages : [];
    if (extras.length > 0) {
      const items = extras.map(function (msg) {
        const li = document.createElement('li');
        li.textContent = msg;
        return li;
      });
      errorList.replaceChildren.apply(errorList, items);
      errorList.hidden = false;
    } else {
      errorList.replaceChildren();
      errorList.hidden = true;
    }

    setInvalidStates(Boolean(invalidFlags && invalidFlags.cron), Boolean(invalidFlags && invalidFlags.base));
  }

  function showResults(description, rawExpr, runs, formatRunDateFn) {
    errorSection.hidden = true;
    emptySection.hidden = true;
    descriptionSection.hidden = false;
    scheduleSection.hidden = false;
    errorPrimary.textContent = '';
    errorList.replaceChildren();
    errorList.hidden = true;
    setInvalidStates(false, false);

    descriptionText.textContent = description;
    normalizedExpr.textContent = '式: ' + rawExpr;

    const rows = runs.map(function (runDate, idx) {
      const tr = document.createElement('tr');
      const indexCell = document.createElement('td');
      indexCell.className = 'col-index';
      indexCell.textContent = String(idx + 1);

      const dateCell = document.createElement('td');
      dateCell.textContent = formatRunDateFn(runDate);

      tr.appendChild(indexCell);
      tr.appendChild(dateCell);
      return tr;
    });
    scheduleTbody.replaceChildren.apply(scheduleTbody, rows);

    if (runs.length < MAX_DISPLAY_RUNS) {
      scheduleNote.textContent =
        '※ 探索上限（50年以内）で一致した ' + runs.length + ' 件を表示しています。';
      scheduleNote.hidden = false;
    } else {
      scheduleNote.textContent = '';
      scheduleNote.hidden = true;
    }
  }

  function update() {
    try {
      const checker = window.CronChecker;
      if (
        !checker ||
        typeof checker.parseCron !== 'function' ||
        typeof checker.getNextRuns !== 'function' ||
        typeof checker.formatRunDate !== 'function' ||
        typeof checker.describeCron !== 'function'
      ) {
        showError(
          '計算モジュールの読み込みに失敗しました。ページを再読み込みしてください。',
          [],
          { cron: false, base: false }
        );
        return;
      }

      const cronResult = checker.parseCron(cronInput.value);
      const baseResult = parseLocalDateTimeInput(baseDatetimeInput.value);

      if (cronResult.empty) {
        if (!baseResult.ok) {
          showError(baseResult.message, [], { cron: false, base: true });
          return;
        }
        showEmpty();
        return;
      }

      if (!cronResult.ok) {
        const errorMessages = cronResult.errors.map(function (err) {
          return err.message;
        });
        if (!baseResult.ok) {
          errorMessages.push(baseResult.message);
        }
        const primary = errorMessages[0] || 'cron 式の形式を確認してください。';
        const extras = errorMessages.slice(1);
        showError(primary, extras, { cron: true, base: !baseResult.ok });
        return;
      }

      if (!baseResult.ok) {
        showError(baseResult.message, [], { cron: false, base: true });
        return;
      }

      const scheduleResult = checker.getNextRuns(cronResult, baseResult.date, MAX_DISPLAY_RUNS);
      if (!scheduleResult.ok) {
        showError(
          scheduleResult.error || '次回の実行日時を算出できませんでした。',
          [],
          { cron: true, base: false }
        );
        return;
      }

      const description = checker.describeCron(cronResult);
      showResults(description, cronResult.raw, scheduleResult.runs, checker.formatRunDate);
    } catch (err) {
      console.error('cron式の評価中に予期しない例外が発生しました:', err);
      showError(
        '計算処理中に予期しない問題が発生しました。ページを再読み込みしてください。',
        [],
        { cron: false, base: false }
      );
    }
  }

  function init() {
    if (!cronInput || !baseDatetimeInput || !resetNowBtn) {
      return;
    }

    baseDatetimeInput.value = formatLocalDateTimeInput(new Date());

    cronInput.addEventListener('input', update);
    baseDatetimeInput.addEventListener('input', update);
    baseDatetimeInput.addEventListener('change', update);
    resetNowBtn.addEventListener('click', function () {
      baseDatetimeInput.value = formatLocalDateTimeInput(new Date());
      update();
    });

    update();
  }

  init();
})();
