/**
 * Partner Portal (v4.2): fill HS_Content_Log column I (Watch Time, minutes) from the Import_HS_Content_Log tab.
 *
 * Add this as a new script file (e.g. WatchTimeFill.gs) in the same Apps Script project as Code.gs
 * and AdminTools.gs, then add these TWO lines to the onOpen() menu in AdminTools.gs:
 *     .addItem('8. Fill watch time from Import_HS_Content_Log', 'adminFillWatchTime')
 *     .addItem('9. Load watch time from a Collection Analytics CSV…', 'adminLoadWatchTimeCsv')
 *
 * What it does
 *  • Writes watch-time minutes into column I of HS_Content_Log for rows where column I is empty.
 *  • Changes NOTHING else: no earnings, no views, no rows added or removed.
 *  • Matches each log row to an import row by quarter + collection title + payout,
 *    falling back to quarter + instructor ID(s) + payout + views (used only when that combination is unique).
 *  • Backs up HS_Content_Log first and leaves the Import tab in place.
 */
function adminFillWatchTime() {
  var ui = requireSheetUser_();
  ui.alert('Fill watch time', fillWatchTime_(true), ui.ButtonSet.OK);
}

function fillWatchTime_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var src = ss.getSheetByName('Import_HS_Content_Log');
  var target = ss.getSheetByName('HS_Content_Log');
  if (!src) return 'No Import_HS_Content_Log tab found. Import the processor\'s HS file first (File > Import > Insert new sheet(s)).';
  if (!target) return 'No HS_Content_Log tab.';

  var v = src.getDataRange().getValues();
  var head = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var wIdx = head.findIndex(function (h) { return h.indexOf('watch time') === 0; });
  if (wIdx === -1) return 'Import_HS_Content_Log has no "Watch Time (minutes)" column.';

  var idList = function (cell) {
    return String(cell == null ? '' : cell).split(',').map(function (x) { return x.trim().toUpperCase(); })
      .filter(String).sort().join(',');
  };
  var q = function (cell) { return normaliseQuarter_(String(cell).trim()); };
  var titleKey = function (r) { return q(r[1]) + '|' + key_(fixText_(String(r[2]))) + '|' + num_(r[5]).toFixed(2); };
  var idKey = function (r) { return q(r[1]) + '|' + idList(r[4]) + '|' + num_(r[5]).toFixed(2) + '|' + num_(r[7]).toFixed(1); };

  var byTitle = {}, byId = {}, idCount = {}, importQuarters = {};
  for (var i = 1; i < v.length; i++) {
    var r = v[i];
    if (String(r[1]).trim()) importQuarters[q(r[1])] = true;
    if (!String(r[1]).trim() || r[wIdx] === '' || r[wIdx] == null) continue;
    byTitle[titleKey(r)] = num_(r[wIdx]);
    var ik = idKey(r);
    idCount[ik] = (idCount[ik] || 0) + 1;
    byId[ik] = num_(r[wIdx]);
  }

  var last = target.getLastRow();
  if (last < 2) return 'HS_Content_Log is empty.';
  ensureCols_(target, 9);
  var data = target.getRange(2, 1, last - 1, 9).getValues();
  var col = [], filled = 0, missing = [];
  data.forEach(function (r) {
    var cur = r[8];
    if (cur !== '' && cur != null) { col.push([cur]); return; }   // never overwrite existing values
    var w = byTitle[titleKey(r)];
    if (w === undefined) { var ik = idKey(r); if (idCount[ik] === 1) w = byId[ik]; }
    if (w === undefined) {
      if (String(r[1]).trim() && importQuarters[q(r[1])]) missing.push(q(r[1]) + ': ' + r[2]);
      col.push(['']);
    } else { col.push([w]); filled++; }
  });

  if (!filled) return 'No rows needed watch time (or none matched).' + (missing.length ? '\n\nNot matched:\n' + missing.slice(0, 20).join('\n') : '');
  if (withBackup) backupTab_(ss, 'HS_Content_Log');
  target.getRange(1, 9).setValue('Watch Time (minutes)');
  target.getRange(2, 9, col.length, 1).setValues(safeRows_(col));
  logSecurity_('ADMIN_FILL_WATCH_TIME', '', filled + ' rows');
  return filled + ' row(s) in HS_Content_Log now have watch time (column I). Earnings were not changed.' +
    (missing.length ? '\n\n' + missing.length + ' row(s) in the same quarter had no watch-time match:\n' + missing.slice(0, 20).join('\n') : '');
}


/* ═════════════════════════════════════════════════════════════════════════
 * LOAD WATCH TIME FROM A VIDEO PLATFORM "COLLECTION ANALYTICS" CSV (one quarter per file)
 *
 * Menu line to add in onOpen():
 *     .addItem('9. Load watch time from a Collection Analytics CSV…', 'adminLoadWatchTimeCsv')
 *
 * Steps:
 *  1. Export Collection Analytics from video platform for ONE quarter (columns: Title, Watch Time (minutes), Views).
 *  2. In the Sheet: File > Import > Upload the CSV > "Insert new sheet(s)".
 *  3. Portal Admin > 9. Load watch time… and type the quarter, e.g. 2026 Q2.
 *
 * It writes column I (watch time) for that quarter's HS_Content_Log rows only. Earnings, views and
 * rows are never changed. Rows are matched by collection title; titles with garbled accents fall back
 * to an exact match on the Views number. Before writing, it checks that the CSV's Views agree with
 * column H for that quarter, so a CSV from the wrong quarter is caught.
 * ═════════════════════════════════════════════════════════════════════════ */
function adminLoadWatchTimeCsv() {
  var ui = requireSheetUser_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // Find the uploaded CSV tab: header has "Title" and "Watch Time (minutes)".
  var tabs = ss.getSheets().filter(function (sh) {
    if (sh.getLastRow() < 2) return false;
    var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim().toLowerCase(); });
    return h.indexOf('title') !== -1 && h.some(function (x) { return x.indexOf('watch time') === 0; }) && sh.getName() !== 'HS_Content_Log';
  });
  if (!tabs.length) { ui.alert('No CSV tab', 'Upload the Collection Analytics CSV first: File > Import > Upload > "Insert new sheet(s)".', ui.ButtonSet.OK); return; }
  var src = tabs[0];
  if (tabs.length > 1) {
    var t = ui.prompt('Which tab?', 'Several tabs look like Collection Analytics exports:\n' + tabs.map(function (s) { return s.getName(); }).join('\n') + '\n\nType the tab name to use:', ui.ButtonSet.OK_CANCEL);
    if (t.getSelectedButton() !== ui.Button.OK) return;
    var chosen = t.getResponseText().trim();
    // v4.2: only a tab from the list above may be used (and later deleted), never e.g. Sales_Log.
    src = tabs.filter(function (s2) { return s2.getName() === chosen; })[0];
    if (!src) { ui.alert('Stopped', 'That is not one of the listed tabs.', ui.ButtonSet.OK); return; }
  }

  var a = ui.prompt('Load watch time', 'Which quarter is the CSV on tab "' + src.getName() + '" for? (e.g. 2026 Q2)', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var raw = a.getResponseText().trim();
  if (!/^\d{4}\s*-?\s*Q[1-4]$/i.test(raw)) { ui.alert('Stopped', 'Write the quarter like 2026 Q2.', ui.ButtonSet.OK); return; }
  var quarter = normaliseQuarter_(raw.replace(/\s*-\s*/, ' ').toUpperCase());

  var plan = watchTimeCsvPlan_(src, quarter);
  if (plan.error) { ui.alert('Stopped', plan.error, ui.ButtonSet.OK); return; }

  var msg = 'Quarter ' + quarter + ': ' + plan.logRows + ' rows in HS_Content_Log.\n' +
    'Watch time found for ' + plan.matched + ' of them (' + plan.byViews + ' matched on views because the title differs).\n' +
    'Views check: ' + plan.viewsAgree + ' of ' + plan.matched + ' matched rows have the same Views as column H.\n' +
    (plan.notInLog.length ? '\nIn the CSV but not in the log (ignored): ' + plan.notInLog.length + '\n' + plan.notInLog.slice(0, 10).join('\n') + '\n' : '') +
    (plan.unmatched.length ? '\nLog rows with no watch time in the CSV: ' + plan.unmatched.length + '\n' + plan.unmatched.slice(0, 10).join('\n') + '\n' : '');
  if (plan.matched && plan.viewsAgree / plan.matched < 0.8) {
    msg = '⚠ Most Views in this CSV do NOT match column H for ' + quarter + '. The CSV is probably for a different quarter.\n\n' + msg;
  }
  if (ui.alert('Confirm', msg + '\nWrite watch time to column I for ' + quarter + '? (Earnings are not changed.)', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) { ui.alert('Busy', 'Try again in a minute.', ui.ButtonSet.OK); return; }
  try {
    var target = ss.getSheetByName('HS_Content_Log');
    backupTab_(ss, 'HS_Content_Log');
    ensureCols_(target, 9);
    target.getRange(1, 9).setValue('Watch Time (minutes)');
    var colRange = target.getRange(2, 9, plan.column.length, 1);
    colRange.setValues(safeRows_(plan.column));
    logSecurity_('ADMIN_LOAD_WATCH_TIME', '', quarter + ': ' + plan.matched + ' rows');
  } finally { lock.releaseLock(); }

  var del = ui.alert('Done', plan.matched + ' row(s) for ' + quarter + ' now show watch time in the portal.\n\nDelete the "' + src.getName() + '" tab?', ui.ButtonSet.YES_NO);
  if (del === ui.Button.YES) ss.deleteSheet(src);
}

function watchTimeCsvPlan_(src, quarter) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var target = ss.getSheetByName('HS_Content_Log');
  if (!target || target.getLastRow() < 2) return { error: 'HS_Content_Log is empty.' };

  var v = src.getDataRange().getValues();
  var h = v[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var tI = h.indexOf('title');
  var wI = h.findIndex(function (x) { return x.indexOf('watch time') === 0; });
  var vI = h.indexOf('views');
  if (tI === -1 || wI === -1) return { error: 'The CSV tab needs "Title" and "Watch Time (minutes)" columns.' };

  var csv = [], byTitle = {};
  for (var i = 1; i < v.length; i++) {
    var title = String(v[i][tI]).trim();
    if (!title) continue;
    var row = { title: title, watch: Math.round(num_(v[i][wI]) * 10) / 10, views: vI === -1 ? null : num_(v[i][vI]), used: false };
    csv.push(row);
    byTitle[key_(title)] = row;
  }

  var data = target.getRange(2, 1, target.getLastRow() - 1, Math.max(9, target.getLastColumn())).getValues();
  var column = data.map(function (r) { return [r[8] === undefined ? '' : r[8]]; });
  var logRows = 0, matched = 0, byViews = 0, viewsAgree = 0, pending = [];

  data.forEach(function (r, idx) {
    if (normaliseQuarter_(String(r[1]).trim()) !== quarter) return;
    logRows++;
    var hit = byTitle[key_(r[2])] || byTitle[key_(fixText_(String(r[2])))];
    if (hit) { hit.used = true; apply(idx, r, hit); } else pending.push(idx);
  });

  // Fallback for titles that no longer match (e.g. garbled accents): exact Views match, only if unique.
  var unmatched = [];
  pending.forEach(function (idx) {
    var r = data[idx];
    var cands = csv.filter(function (c) { return !c.used && c.views !== null && c.views === num_(r[7]); });
    if (cands.length === 1) { cands[0].used = true; byViews++; apply(idx, r, cands[0]); }
    else unmatched.push(String(r[2]));
  });

  function apply(idx, r, c) {
    column[idx] = [c.watch];
    matched++;
    if (c.views !== null && c.views === num_(r[7])) viewsAgree++;
  }

  if (!logRows) return { error: 'HS_Content_Log has no rows for ' + quarter + '. Import that quarter\'s earnings first.' };
  return {
    column: column, logRows: logRows, matched: matched, byViews: byViews, viewsAgree: viewsAgree,
    unmatched: unmatched, notInLog: csv.filter(function (c) { return !c.used; }).map(function (c) { return c.title; })
  };
}