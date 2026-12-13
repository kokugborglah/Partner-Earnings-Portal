/**
 * Partner Portal — Admin Tools (v4.6)
 * v4.6 CHANGE: new menu item "11. Merge duplicate partner rows" (adminMergeDuplicatePartners).
 *       Finds people listed on more than one Affiliates_Master row (same official name, ignoring
 *       case, spaces, accents and titles), keeps the ID used most in the logs, and moves the other
 *       ID into it with the existing "Retire an ID" logic. One backup of each tab is taken first.
 * v4.5 CHANGE: new menu item "10. Fill instructor IDs in Import_HS_Content_Log" (adminFillImportHsIds).
 *       It reads the names in column D, finds each person in Affiliates_Master (official name in
 *       column B, any affiliate name in column D, any alias in column E; several per cell allowed)
 *       and writes their HT ID(s) into column E. Uses resolveList_ in Code.gs, so it needs
 *       Code v4.4 or later (that is the version that splits column D at the commas).
 * v4.2: every write back to the Sheet neutralises text that would run as a formula (CWE-1236);
 *       the tripwire can run hourly and email the admin; the watch-time CSV tab name is checked.
 * v4.1: menu items 8 and 9 load watch time into HS_Content_Log column I (code in WatchTimeFill.gs).
 * Adds a "Portal Admin" menu to the earnings Sheet.
 *
 * SAFETY
 *  • Every tool refuses to run unless it is started from the Sheet's menu by a signed-in user.
 *    The portal web page is anonymous and has no Sheet UI, so a browser cannot trigger these.
 *  • Nothing is deleted outright. Before any change the affected tab is copied to a
 *    "Backup <tab> <date>" tab, and removed rows go to an "Archive ..." tab.
 *  • Quarter imports only ever ADD rows. They refuse a quarter that is already in the log
 *    unless you explicitly choose the "replace (archive old rows)" option.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Portal Admin')
    .addItem('Run all one-time fixes (recommended first)', 'adminRunAllFixes')
    .addSeparator()
    .addItem('1. Remove duplicate HS_Content_Log rows', 'adminDedupeHsLog')
    .addItem('2. Convert log formulas to values', 'adminFormulasToValues')
    .addItem('3. Convert Program_Mapping names to HT IDs', 'adminMappingNamesToIds')
    .addItem('4. Fill Sales_Log Affiliate ID column', 'adminBackfillAffiliateIds')
    .addItem('5. List programs missing from Program_Mapping', 'adminMappingReview')
    .addItem('6. Delete old v3.2 login codes', 'adminPurgeLegacyPins')
    .addItem('7. Repair garbled accents (JosÃ© → José)', 'adminRepairAccents')
    .addItem('8. Fill watch time from Import_HS_Content_Log', 'adminFillWatchTime')
    .addItem('9. Load watch time from a Collection Analytics CSV…', 'adminLoadWatchTimeCsv')
    .addItem('10. Fill instructor IDs in Import_HS_Content_Log', 'adminFillImportHsIds')
    .addItem('11. Merge duplicate partner rows (same person on two IDs)…', 'adminMergeDuplicatePartners')
    .addSeparator()
    .addItem('Retire an ID (move it to another ID)…', 'adminRetireId')
    .addSeparator()
    .addItem('Turn on hourly security check (emails admin on login-email changes)', 'adminInstallSecurityTrigger')
    .addSeparator()
    .addItem('Import quarter from Import_ tabs (add only)', 'adminImportQuarter')
    .addItem('Replace a quarter of HS_Content_Log (archive old rows)', 'adminReplaceHsQuarter')
    .addToUi();
}

// ──────────────────────────────────────────────────────────────────────────
// GUARD
// ──────────────────────────────────────────────────────────────────────────
// getUi() throws when called from the anonymous web app (no Sheet UI there), so browser calls stop here.
// This does NOT protect against Sheet editors: they can edit this script. Limit who can edit the Sheet.
function requireSheetUser_() {
  var ui;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {
    throw new Error('Admin tools can only be run from the Portal Admin menu inside the Sheet.');
  }
  return ui;
}

// v4.2: installs one hourly trigger for securityCheckHourly (Code.gs). Needs the script.scriptapp scope.
function adminInstallSecurityTrigger() {
  var ui = requireSheetUser_();
  var have = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'securityCheckHourly'; });
  if (!have) ScriptApp.newTrigger('securityCheckHourly').timeBased().everyHours(1).create();
  ui.alert('Hourly security check', have ? 'Already on.' : 'On. The admin email(s) in CONFIG.ADMIN_EMAILS will be told when login emails change in Affiliates_Master.', ui.ButtonSet.OK);
}

// v4.2: text that starts with = + - @ (or a tab / carriage return) is stored as text, never as a
// formula. Plain numbers written as text ("-12.5") are left alone. Used by EVERY write in this file,
// because getValues() returns '=X' for a cell that holds the text '=X, and writing it back would run it.
function safeCell_(c) {
  if (typeof c !== 'string' || !c) return c;
  if (/^[-+]?\d+(\.\d+)?$/.test(c.trim())) return c;
  return /^[=+\-@\t\r]/.test(c) ? "'" + c : c;
}
function safeRows_(rows) { return rows.map(function (r) { return r.map(safeCell_); }); }

function backupTab_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) return null;
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
  var copy = sh.copyTo(ss).setName(('Backup ' + name + ' ' + stamp).slice(0, 99));
  copy.hideSheet();
  return copy.getName();
}

function archiveRows_(ss, archiveName, header, rows) {
  if (!rows.length) return;
  var sh = ss.getSheetByName(archiveName);
  if (!sh) { sh = ss.insertSheet(archiveName); sh.appendRow(header.concat(['Archived on'])); sh.hideSheet(); }
  var now = new Date();
  var out = rows.map(function (r) { return r.map(safeCell_).concat([now]); });
  sh.getRange(sh.getLastRow() + 1, 1, out.length, out[0].length).setValues(out);
}

// ──────────────────────────────────────────────────────────────────────────
// 1. DUPLICATES
// ──────────────────────────────────────────────────────────────────────────
function adminDedupeHsLog() { var ui = requireSheetUser_(); ui.alert('Remove duplicates', dedupeHsLog_(true), ui.ButtonSet.OK); }

function dedupeHsLog_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('HS_Content_Log');
  if (!sh) return 'No HS_Content_Log tab.';
  var data = sh.getDataRange().getValues();
  var header = data[0], keep = [header], removed = [], seen = {}, perQ = {};
  for (var i = 1; i < data.length; i++) {
    var r = data[i];
    if (r.join('') === '') continue;
    var k = [String(r[1]).trim(), key_(r[2]), num_(r[5]).toFixed(4), num_(r[7])].join('|');
    if (seen[k]) { removed.push(r); perQ[r[1]] = (perQ[r[1]] || 0) + 1; }
    else { seen[k] = true; keep.push(r); }
  }
  if (!removed.length) return 'No duplicate rows found.';
  if (withBackup) backupTab_(ss, 'HS_Content_Log');
  archiveRows_(ss, 'Archive HS_Content_Log duplicates', header, removed);
  writeAll_(sh, keep);
  return 'Removed ' + removed.length + ' duplicate row(s): ' +
    Object.keys(perQ).sort().map(function (q) { return q + ' ' + perQ[q]; }).join(', ') +
    '. They were moved to the hidden "Archive HS_Content_Log duplicates" tab.';
}

// Rewrites a tab as plain values (this also turns any formulas into their current results).
function ensureCols_(sh, n) {
  var have = sh.getMaxColumns();
  if (have < n) sh.insertColumnsAfter(have, n - have);
}

function writeAll_(sh, rows) {
  var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
  ensureCols_(sh, width);
  var norm = rows.map(function (r) { var x = r.map(safeCell_); while (x.length < width) x.push(''); return x; });
  sh.clearContents();
  sh.getRange(1, 1, norm.length, width).setValues(norm);
}

// ──────────────────────────────────────────────────────────────────────────
// 2. FORMULAS → VALUES  (the old per-row lookup formulas are what made logins slow)
// ──────────────────────────────────────────────────────────────────────────
function adminFormulasToValues() { var ui = requireSheetUser_(); ui.alert('Formulas to values', formulasToValues_(true), ui.ButtonSet.OK); }

function formulasToValues_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var msg = [];
  ['Sales_Log', 'HS_Content_Log'].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    var rng = sh.getDataRange();
    var formulas = rng.getFormulas();
    var count = 0;
    formulas.forEach(function (row) { row.forEach(function (f) { if (f) count++; }); });
    if (!count) { msg.push(name + ': no formulas.'); return; }
    if (withBackup) backupTab_(ss, name);
    rng.setValues(safeRows_(rng.getValues()));   // v4.2: computed text like "=x" stays text
    msg.push(name + ': ' + count + ' formula cell(s) converted to values.');
  });
  return msg.join('\n');
}

// ──────────────────────────────────────────────────────────────────────────
// 3. PROGRAM_MAPPING NAMES → IDs
// Column B becomes HT IDs. The original text moves to column C for reference.
// A name that matches nobody stays in column B, so the portal still counts that person
// when dividing the pool, and the admin banner lists it until it is fixed.
// ──────────────────────────────────────────────────────────────────────────
function adminMappingNamesToIds() { var ui = requireSheetUser_(); ui.alert('Program_Mapping', mappingNamesToIds_(true), ui.ButtonSet.OK); }

function mappingNamesToIds_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = sheet_(ss, CONFIG.SHEETS.mapping);
  if (!sh) return 'No Program_Mapping tab.';
  var ctx = loadMaster_();
  var data = sh.getDataRange().getValues();
  var changed = 0, unresolved = [];
  for (var i = 1; i < data.length; i++) {
    var prog = String(data[i][0]).trim(), cell = String(data[i][1]).trim();
    if (!prog || !cell) continue;
    var res = resolveList_(ctx, cell);
    var newB = res.ids.concat(res.unresolved).join(', ');
    if (newB !== cell) {
      data[i][1] = newB;
      if (!String(data[i][2] || '').trim()) data[i][2] = cell;
      changed++;
    }
    res.unresolved.forEach(function (n) { unresolved.push(prog + ': ' + n); });
  }
  if (!changed) return 'Program_Mapping already uses IDs. ' + (unresolved.length ? unresolved.length + ' unresolved name(s) remain.' : '');
  if (withBackup) backupTab_(ss, sh.getName());
  if (String(data[0][2] || '').trim() === '') data[0][2] = 'Instructor Names (reference only)';
  writeAll_(sh, data);
  return changed + ' program row(s) converted to HT IDs (original names kept in column C).' +
    (unresolved.length ? '\n\n' + unresolved.length + ' name(s) matched nobody in Affiliates_Master and were left as text:\n' + unresolved.slice(0, 40).join('\n') : '');
}

// ──────────────────────────────────────────────────────────────────────────
// 4. SALES_LOG AFFILIATE ID (column I)
// ──────────────────────────────────────────────────────────────────────────
function adminBackfillAffiliateIds() { var ui = requireSheetUser_(); ui.alert('Affiliate IDs', backfillAffiliateIds_(true), ui.ButtonSet.OK); }

function backfillAffiliateIds_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('Sales_Log');
  if (!sh) return 'No Sales_Log tab.';
  var ctx = loadMaster_();
  var last = sh.getLastRow();
  if (last < 2) return 'Sales_Log is empty.';
  ensureCols_(sh, 9);
  var de = sh.getRange(2, 4, last - 1, 2).getValues();      // D, E
  var iCol = sh.getRange(2, 9, last - 1, 1).getValues();     // I
  var filled = 0, missing = {};
  for (var r = 0; r < de.length; r++) {
    if (String(iCol[r][0]).trim()) continue;
    var id = resolveName_(ctx, de[r][1]) || resolveName_(ctx, de[r][0]);
    if (id) { iCol[r][0] = id; filled++; }
    else if (String(de[r][0]).trim()) missing[String(de[r][0]).trim()] = (missing[String(de[r][0]).trim()] || 0) + 1;
  }
  if (withBackup && filled) backupTab_(ss, 'Sales_Log');
  sh.getRange(1, 9).setValue('Affiliate ID');
  sh.getRange(2, 9, iCol.length, 1).setValues(safeRows_(iCol));
  var miss = Object.keys(missing).sort(function (a, b) { return missing[b] - missing[a]; });
  return filled + ' row(s) given an Affiliate ID.' +
    (miss.length ? '\n\nNames that match nobody (' + miss.length + '), these rows still match by name:\n' +
      miss.slice(0, 30).map(function (n) { return n + ' (' + missing[n] + ' rows)'; }).join('\n') : '');
}

// ──────────────────────────────────────────────────────────────────────────
// 5. MAPPING REVIEW — programs in Sales_Log with no Program_Mapping row
// ──────────────────────────────────────────────────────────────────────────
function adminMappingReview() { var ui = requireSheetUser_(); ui.alert('Mapping review', mappingReview_(), ui.ButtonSet.OK); }

function mappingReview_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ctx = loadContext_();
  var agg = {};
  for (var j = 1; j < ctx.sales.length; j++) {
    var row = ctx.sales[j], prog = String(row[2]).trim();
    if (!prog || prog.toLowerCase().indexOf('donation') !== -1 || ctx.mapping[key_(prog)]) continue;
    var a = agg[prog] || (agg[prog] = { rows: 0, instr: 0, quarters: {} });
    a.rows++; a.instr += num_(row[6]); a.quarters[String(row[1]).trim()] = true;
  }
  var names = Object.keys(agg).sort(function (x, y) { return agg[y].instr - agg[x].instr; });
  var sh = ss.getSheetByName('Mapping_Review') || ss.insertSheet('Mapping_Review');
  sh.clearContents();
  var out = [['Program name in Sales_Log', 'Rows', 'Instructor $ in pool', 'Quarters', 'Instructor ID(s) to add (fill in, then copy this row to Program_Mapping)']];
  names.forEach(function (n) { out.push([n, agg[n].rows, Math.round(agg[n].instr * 100) / 100, Object.keys(agg[n].quarters).sort().join(', '), '']); });
  sh.getRange(1, 1, out.length, out[0].length).setValues(safeRows_(out));
  sh.setFrozenRows(1);
  return names.length ? names.length + ' program name(s) listed on the Mapping_Review tab. Fill in column E and add each as a row in Program_Mapping.' : 'Every program in Sales_Log is mapped.';
}

// ──────────────────────────────────────────────────────────────────────────
// 6. LEGACY LOGIN CODES
// v3.2 stored codes in plain text in Script Properties with no expiry. v4.0 never reads them,
// but they should not be left lying around.
// ──────────────────────────────────────────────────────────────────────────
function adminPurgeLegacyPins() { var ui = requireSheetUser_(); ui.alert('Old login codes', purgeLegacyPins_(), ui.ButtonSet.OK); }

function purgeLegacyPins_() {
  var sp = PropertiesService.getScriptProperties();
  var n = 0;
  Object.keys(sp.getProperties()).forEach(function (k) { if (/^PIN_/.test(k) && k !== 'PIN_PEPPER') { sp.deleteProperty(k); n++; } });
  return n + ' old login code(s) deleted.';
}

function adminRunAllFixes() {
  var ui = requireSheetUser_();
  var ok = ui.alert('Run all one-time fixes',
    'This will back up each tab it changes (hidden "Backup ..." tabs), then:\n' +
    '1. move duplicate HS_Content_Log rows to an archive tab\n2. convert log formulas to values\n' +
    '3. convert Program_Mapping names to HT IDs\n4. fill the Sales_Log Affiliate ID column\n' +
    '5. list unmapped programs on Mapping_Review\n6. delete old v3.2 login codes\n7. repair garbled accented titles and names\n\nContinue?', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var report = [
    '1. ' + dedupeHsLog_(true),
    '2. ' + formulasToValues_(true),
    '3. ' + mappingNamesToIds_(true),
    '4. ' + backfillAffiliateIds_(true),
    '5. ' + mappingReview_(),
    '6. ' + purgeLegacyPins_(),
    '7. ' + repairAccents_(true)
  ].join('\n\n');
  ui.alert('Done', report.slice(0, 3500), ui.ButtonSet.OK);
}

// ──────────────────────────────────────────────────────────────────────────
// QUARTER IMPORT (replaces copy-paste)
// In the Sheet: File > Import > Upload the "... Affiliate Earnings Upload.xlsx" > "Insert new sheet(s)".
// That adds the tabs Import_Sales_Log and Import_HS_Content_Log. Then run this menu item.
// ──────────────────────────────────────────────────────────────────────────
var IMPORT_TABS_ = { sales: 'Import_Sales_Log', hs: 'Import_HS_Content_Log', check: 'Import_Check_First', mapping: 'Import_Program_Mapping' };

function adminImportQuarter() {
  var ui = requireSheetUser_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var plan = [];
  var jobs = [['sales', 'Sales_Log', 8, 9], ['hs', 'HS_Content_Log', 8, 9]]; // min / max columns
  var staged = [];
  for (var j = 0; j < jobs.length; j++) {
    var src = ss.getSheetByName(IMPORT_TABS_[jobs[j][0]]);
    if (!src) continue;
    var v = src.getDataRange().getValues();
    var rows = v.slice(1).filter(function (r) { return r.join('') !== ''; });
    if (!rows.length) continue;
    var quarters = {};
    rows.forEach(function (r) { quarters[String(r[1]).trim()] = true; });
    var qs = Object.keys(quarters);
    if (qs.length !== 1 || !/^\d{4} Q[1-4]$/.test(qs[0])) { ui.alert('Import stopped', IMPORT_TABS_[jobs[j][0]] + ' must contain exactly one quarter written like "2026 Q4". Found: ' + qs.join(', '), ui.ButtonSet.OK); return; }
    var target = ss.getSheetByName(jobs[j][1]);
    var existing = target.getRange(1, 2, target.getLastRow(), 1).getValues().filter(function (r) { return String(r[0]).trim() === qs[0]; }).length;
    if (existing) { ui.alert('Import stopped', jobs[j][1] + ' already has ' + existing + ' row(s) for ' + qs[0] + '. Nothing was imported, so nothing can be double counted.\n\nIf this quarter really needs correcting, use "Replace a quarter of HS_Content_Log" (HS only) or contact support.', ui.ButtonSet.OK); return; }
    var width = Math.min(Math.max(v[0].length, jobs[j][2]), jobs[j][3]);
    var amount = rows.reduce(function (t, r) { return t + num_(r[5]) + (jobs[j][0] === 'sales' ? num_(r[6]) : 0); }, 0);
    staged.push({ src: src, target: target, rows: rows.map(function (r) { return sanitizeRow_(r.slice(0, width), width); }), width: width, quarter: qs[0] });
    plan.push(jobs[j][1] + ': add ' + rows.length + ' rows for ' + qs[0] + ' (total $' + amount.toFixed(2) + ')');
  }
  if (!staged.length) { ui.alert('Nothing to import', 'Add the Import_Sales_Log / Import_HS_Content_Log tabs first (File > Import > Insert new sheet(s)).', ui.ButtonSet.OK); return; }
  if (ui.alert('Confirm import', plan.join('\n') + '\n\nCompare these totals with the Check First tab. Import now?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) { ui.alert('Busy', 'Another import is running. Try again in a minute.', ui.ButtonSet.OK); return; }
  try {
    staged.forEach(function (s) {
      ensureCols_(s.target, s.width);
      s.target.getRange(s.target.getLastRow() + 1, 1, s.rows.length, s.width).setValues(s.rows);
      ss.deleteSheet(s.src);
    });
    [IMPORT_TABS_.check].forEach(function (n) { var t = ss.getSheetByName(n); if (t) ss.deleteSheet(t); });
  } finally { lock.releaseLock(); }
  ui.alert('Imported', plan.join('\n') + '\n\nIf an Import_Program_Mapping tab is present, apply its rows to Program_Mapping by hand.', ui.ButtonSet.OK);
}

// For correcting a quarter (e.g. 2026 Q3 restated by watch time): old rows are archived, not lost.
function adminReplaceHsQuarter() {
  var ui = requireSheetUser_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var src = ss.getSheetByName(IMPORT_TABS_.hs);
  if (!src) { ui.alert('Missing tab', 'Add an Import_HS_Content_Log tab holding the corrected rows first.', ui.ButtonSet.OK); return; }
  var v = src.getDataRange().getValues();
  var rows = v.slice(1).filter(function (r) { return r.join('') !== ''; });
  var qs = {}; rows.forEach(function (r) { qs[String(r[1]).trim()] = true; });
  var q = Object.keys(qs);
  if (q.length !== 1 || !/^\d{4} Q[1-4]$/.test(q[0])) { ui.alert('Stopped', 'Import_HS_Content_Log must contain exactly one quarter.', ui.ButtonSet.OK); return; }
  var target = ss.getSheetByName('HS_Content_Log');
  var data = target.getDataRange().getValues();
  var oldRows = data.slice(1).filter(function (r) { return String(r[1]).trim() === q[0]; });
  var oldTotal = oldRows.reduce(function (t, r) { return t + num_(r[5]); }, 0);
  var newTotal = rows.reduce(function (t, r) { return t + num_(r[5]); }, 0);
  var answer = ui.alert('Replace ' + q[0],
    'HS_Content_Log currently has ' + oldRows.length + ' rows for ' + q[0] + ' totalling $' + oldTotal.toFixed(2) + '.\n' +
    'They will be moved to the hidden "Archive HS_Content_Log replaced" tab and replaced by ' + rows.length + ' rows totalling $' + newTotal.toFixed(2) + '.\n\n' +
    'Only do this if finance is paying (or has paid) the corrected figures. Continue?', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) { ui.alert('Busy', 'Try again in a minute.', ui.ButtonSet.OK); return; }
  try {
    backupTab_(ss, 'HS_Content_Log');
    archiveRows_(ss, 'Archive HS_Content_Log replaced', data[0], oldRows);
    var width = Math.max(data[0].length, 9);
    var keep = [data[0]].concat(data.slice(1).filter(function (r) { return String(r[1]).trim() !== q[0]; }))
      .concat(rows.map(function (r) { return sanitizeRow_(r.slice(0, width), width); }));
    if (String(keep[0][8] || '').trim() === '') keep[0][8] = 'Watch Time (minutes)';
    writeAll_(target, keep);
    ss.deleteSheet(src);
  } finally { lock.releaseLock(); }
  ui.alert('Replaced', q[0] + ' replaced. Old rows are in "Archive HS_Content_Log replaced".', ui.ButtonSet.OK);
}

// Text that starts with = + - @ is stored as text, never as a formula (spreadsheet formula injection).
// v4.2: uses safeCell_, which no longer lets "-1+..." through.
function sanitizeRow_(r, width) {
  var out = r.map(safeCell_);
  while (out.length < width) out.push('');
  return out;
}

// ──────────────────────────────────────────────────────────────────────────
// 7. GARBLED ACCENTS
// Before processor 2.20, accented letters in the video platform CSV were misread, so the logs hold text like
// "JosÃ© Mensah" or "Heroâ€™s". This turns them back into "José Mensah" / "Hero’s" in HS_Content_Log
// (titles and names) and Sales_Log (program and names). Only cells that decode cleanly are changed.
// ──────────────────────────────────────────────────────────────────────────
var CP1252_HIGH_ = "\u20ac\ufffd\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\ufffd\u017d\ufffd\ufffd\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\ufffd\u017e\u0178";

function fixText_(s) {
  if (typeof s !== 'string' || !/[\u00C2\u00C3\u00E2]/.test(s)) return s;
  var bytes = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80 || (c >= 0xA0 && c <= 0xFF)) bytes.push(c);
    else {
      var k = CP1252_HIGH_.indexOf(s.charAt(i));
      if (k === -1) return s;
      bytes.push(0x80 + k);
    }
  }
  var t = Utilities.newBlob(bytes.map(function (b) { return b > 127 ? b - 256 : b; })).getDataAsString('UTF-8');
  return (t.indexOf('\uFFFD') !== -1 || t === s) ? s : t;
}

function adminRepairAccents() { var ui = requireSheetUser_(); ui.alert('Repair accents', repairAccents_(true), ui.ButtonSet.OK); }

function repairAccents_(withBackup) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var jobs = [['HS_Content_Log', [3, 4]], ['Sales_Log', [3, 4, 5]]];  // 1-based columns
  var msg = [];
  jobs.forEach(function (job) {
    var sh = ss.getSheetByName(job[0]);
    if (!sh || sh.getLastRow() < 2) return;
    var first = Math.min.apply(null, job[1]), last = Math.max.apply(null, job[1]);
    var rng = sh.getRange(2, first, sh.getLastRow() - 1, last - first + 1);
    var v = rng.getValues(), n = 0;
    v.forEach(function (row) {
      for (var j = 0; j < row.length; j++) { var f = fixText_(row[j]); if (f !== row[j]) { row[j] = f; n++; } }
    });
    if (n) { if (withBackup) backupTab_(ss, job[0]); rng.setValues(safeRows_(v)); }
    msg.push(job[0] + ': ' + n + ' cell(s) repaired.');
  });
  return msg.join(' ');
}

// ──────────────────────────────────────────────────────────────────────────
// RETIRE AN ID
// For a person or organisation with two IDs (e.g. one organisation registered as PT-491 and PT-492). Every use of the
// old ID becomes the new ID: HS_Content_Log column E, Sales_Log column I, Program_Mapping column B.
// The old Affiliates_Master row is moved to a hidden "Archive Affiliates_Master retired" tab, and any
// emails or aliases it had are added to the kept row so nobody loses access. Tabs are backed up first.
// ──────────────────────────────────────────────────────────────────────────
function adminRetireId() {
  var ui = requireSheetUser_();
  var a = ui.prompt('Retire an ID', 'ID to retire (e.g. PT-492):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var b = ui.prompt('Retire an ID', 'Move everything to which ID? (e.g. PT-491):', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  var oldId = String(a.getResponseText()).trim().toUpperCase(), newId = String(b.getResponseText()).trim().toUpperCase();
  if (!/^PT-\d+$/.test(oldId) || !/^PT-\d+$/.test(newId) || oldId === newId) { ui.alert('Stopped', 'Enter two different IDs written like PT-492.', ui.ButtonSet.OK); return; }
  var plan = retireIdPlan_(oldId, newId);
  if (plan.error) { ui.alert('Stopped', plan.error, ui.ButtonSet.OK); return; }
  var msg = 'Retire ' + oldId + ' (' + plan.oldName + ') into ' + newId + ' (' + plan.newName + ')?\n\n' +
    'HS_Content_Log rows: ' + plan.counts.hs + '\nSales_Log rows: ' + plan.counts.sales + '\nProgram_Mapping rows: ' + plan.counts.mapping +
    '\n\nThe ' + oldId + ' row moves to a hidden archive tab. Every changed tab is backed up first.';
  if (ui.alert('Confirm', msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ui.alert('Done', retireId_(oldId, newId), ui.ButtonSet.OK);
}

function swapIdInList_(cell, oldId, newId) {
  var ids = String(cell == null ? '' : cell).split(',').map(function (x) { return x.trim(); }).filter(String);
  if (!ids.some(function (x) { return x.toUpperCase() === oldId; })) return null;
  var out = [];
  ids.forEach(function (x) { var v = x.toUpperCase() === oldId ? newId : x; if (out.map(function (y) { return y.toUpperCase(); }).indexOf(v.toUpperCase()) === -1) out.push(v); });
  return out.join(', ');
}

function retireIdPlan_(oldId, newId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var m = ss.getSheetByName('Affiliates_Master').getDataRange().getValues();
  var oldRow = -1, newRow = -1;
  for (var i = 1; i < m.length; i++) {
    var id = String(m[i][0]).trim().toUpperCase();
    if (id === oldId) oldRow = i; else if (id === newId) newRow = i;
  }
  if (oldRow === -1) return { error: oldId + ' is not in Affiliates_Master.' };
  if (newRow === -1) return { error: newId + ' is not in Affiliates_Master.' };
  var count = function (tab, col) {
    var sh = ss.getSheetByName(tab); if (!sh || sh.getLastRow() < 2 || sh.getLastColumn() < col) return 0;
    return sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues().filter(function (r) { return swapIdInList_(r[0], oldId, newId) !== null; }).length;
  };
  return { oldRow: oldRow, newRow: newRow, oldName: m[oldRow][1], newName: m[newRow][1],
    counts: { hs: count('HS_Content_Log', 5), sales: count('Sales_Log', 9), mapping: count(sheet_(ss, CONFIG.SHEETS.mapping) ? sheet_(ss, CONFIG.SHEETS.mapping).getName() : 'Program_Mapping', 2) } };
}

function retireId_(oldId, newId, skipBackups) {   // v4.6: skipBackups when the caller already backed up
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var plan = retireIdPlan_(oldId, newId);
  if (plan.error) return plan.error;
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) return 'Another change is running. Try again in a minute.';
  var report = [];
  try {
    var mapName = sheet_(ss, CONFIG.SHEETS.mapping) ? sheet_(ss, CONFIG.SHEETS.mapping).getName() : 'Program_Mapping';
    [['HS_Content_Log', 5], ['Sales_Log', 9], [mapName, 2]].forEach(function (job) {
      var sh = ss.getSheetByName(job[0]);
      if (!sh || sh.getLastRow() < 2 || sh.getLastColumn() < job[1]) return;
      var rng = sh.getRange(2, job[1], sh.getLastRow() - 1, 1), v = rng.getValues(), n = 0;
      v.forEach(function (r) { var s2 = swapIdInList_(r[0], oldId, newId); if (s2 !== null) { r[0] = s2; n++; } });
      if (n) { if (!skipBackups) backupTab_(ss, job[0]); rng.setValues(safeRows_(v)); }
      report.push(job[0] + ': ' + n + ' row(s) moved to ' + newId + '.');
    });
    // Merge the old row's emails and aliases into the kept row, then archive the old row.
    var msh = ss.getSheetByName('Affiliates_Master');
    if (!skipBackups) backupTab_(ss, 'Affiliates_Master');
    var m = msh.getDataRange().getValues();
    var oldR = m[plan.oldRow], keep = m[plan.newRow];
    var merge = function (a, b) {
      var out = String(a || '').split(',').map(function (x) { return x.trim(); }).filter(String);
      String(b || '').split(',').map(function (x) { return x.trim(); }).filter(String).forEach(function (x) {
        if (out.map(function (y) { return y.toLowerCase(); }).indexOf(x.toLowerCase()) === -1) out.push(x);
      });
      return out.join(', ');
    };
    msh.getRange(plan.newRow + 1, 3).setValue(safeCell_(merge(keep[2], oldR[2])));
    msh.getRange(plan.newRow + 1, 5).setValue(safeCell_(merge(keep[4], oldR[4])));
    archiveRows_(ss, 'Archive Affiliates_Master retired', m[0], [oldR]);
    msh.deleteRow(plan.oldRow + 1);
    report.push('Affiliates_Master: ' + oldId + ' archived; its emails/aliases were added to ' + newId + '.');
    logSecurity_('ADMIN_RETIRE_ID', '', oldId + ' -> ' + newId);
  } finally { lock.releaseLock(); }
  return report.join('\n') + '\n\nThe portal banner will list ' + oldId + ' as "removed" under login-email changes; approve it there.';
}

// ──────────────────────────────────────────────────────────────────────────
// 10. FILL INSTRUCTOR IDs IN Import_HS_Content_Log  (v4.5 CHANGE)
// Run after File > Import adds the Import_HS_Content_Log tab, before "Import quarter".
//   Reads   column D  instructor names, e.g. "Jane Doe, Dr. Ama Mensah" or "John Roe and Kofi Boateng"
//   Writes  column E  HT IDs, e.g. "PT-101, PT-205"
// Each name is looked up in Affiliates_Master: column B (official name), every name in column D
// (affiliate names) and every name in column E (aliases). Case, accents, spaces and titles such as
// "Dr." are ignored. Rows are filled ONLY when every name on the row is found, so a half-filled row
// can never shrink the number of contributors a payout is split between. Rows that already have
// IDs in column E are never changed. Unmatched names are listed so you can add them as aliases.
// ──────────────────────────────────────────────────────────────────────────
function adminFillImportHsIds() {
  var ui = requireSheetUser_();
  ui.alert('Fill instructor IDs', fillImportHsIds_(), ui.ButtonSet.OK);
}

function fillImportHsIds_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(IMPORT_TABS_.hs);
  if (!sh || sh.getLastRow() < 2) return 'No Import_HS_Content_Log tab with data. Import the processor\'s HS file first (File > Import > Insert new sheet(s)).';
  ensureCols_(sh, 5);
  var ctx = loadMaster_();
  var rng = sh.getRange(2, 4, sh.getLastRow() - 1, 2);   // columns D (names) and E (IDs)
  var v = rng.getValues();
  var filled = 0, kept = 0, partial = [], missing = {};
  v.forEach(function (row, i) {
    var names = String(row[0]).trim(), ids = String(row[1]).trim();
    if (ids) { kept++; return; }               // never overwrite IDs that are already there
    if (!names) return;
    var res = resolveList_(ctx, names);
    if (res.unresolved.length) {
      res.unresolved.forEach(function (n) { missing[n] = (missing[n] || 0) + 1; });
      partial.push('Row ' + (i + 2) + ': ' + names);
      return;
    }
    row[1] = res.ids.join(', ');
    filled++;
  });
  if (filled) { backupTab_(ss, IMPORT_TABS_.hs); rng.setValues(safeRows_(v)); }
  var miss = Object.keys(missing).sort();
  return filled + ' row(s) filled with HT IDs in column E. ' + kept + ' row(s) already had IDs and were left alone.' +
    (miss.length ? '\n\n' + partial.length + ' row(s) left blank because these names match nobody in Affiliates_Master ' +
      '(add each as an alias in column E of the right person, then run this again):\n' +
      miss.slice(0, 30).map(function (n) { return n + ' (' + missing[n] + ' row(s))'; }).join('\n') : '');
}

// ──────────────────────────────────────────────────────────────────────────
// 11. MERGE DUPLICATE PARTNER ROWS  (v4.6 CHANGE)
// The same person on two Affiliates_Master rows splits their earnings across two IDs: a login
// sees only the rows that share its email, and name look-ups always pick the first row.
// This finds every official name used by more than one ID, keeps the ID used most in
// HS_Content_Log (E), Sales_Log (I) and Program_Mapping (B) (ties: the lower number), and
// retires the others into it: their log entries move to the kept ID, their emails and aliases
// are added to the kept row, and the old row goes to the hidden "Archive Affiliates_Master retired".
// You see the full plan and confirm before anything changes.
// ──────────────────────────────────────────────────────────────────────────
function adminMergeDuplicatePartners() {
  var ui = requireSheetUser_();
  var plan = duplicatePartnerPlan_();
  if (!plan.length) { ui.alert('Merge duplicates', 'No person is listed on more than one Affiliates_Master row.', ui.ButtonSet.OK); return; }
  var text = plan.map(function (g) {
    return g.name + ': keep ' + g.keep + ' (' + g.uses[g.keep] + ' uses), merge in ' +
      g.retire.map(function (id) { return id + ' (' + g.uses[id] + ' uses)'; }).join(', ');
  }).join('\n');
  var skip = ui.prompt('Merge duplicate partner rows',
      plan.length + ' person(s) are on more than one row:\n\n' + text.slice(0, 2300) +
      '\n\nTwo different people can share a name. Type the IDs of any rows to LEAVE ALONE, separated by commas ' +
      '(or leave blank to merge all). One backup of each tab is taken first.', ui.ButtonSet.OK_CANCEL);
  if (skip.getSelectedButton() !== ui.Button.OK) return;
  var skipIds = {};
  String(skip.getResponseText()).split(/[,\s]+/).forEach(function (x) { x = x.trim().toUpperCase(); if (x) skipIds[x] = true; });
  plan = plan.filter(function (g) { return !skipIds[g.keep]; }).map(function (g) {
    g.retire = g.retire.filter(function (id) { return !skipIds[id]; }); return g;
  }).filter(function (g) { return g.retire.length; });
  if (!plan.length) { ui.alert('Merge duplicates', 'Nothing left to merge.', ui.ButtonSet.OK); return; }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ['HS_Content_Log', 'Sales_Log', sheet_(ss, CONFIG.SHEETS.mapping) ? sheet_(ss, CONFIG.SHEETS.mapping).getName() : 'Program_Mapping', 'Affiliates_Master']
    .forEach(function (t) { backupTab_(ss, t); });
  var report = [];
  plan.forEach(function (g) {
    g.retire.forEach(function (oldId) { report.push(g.name + ': ' + oldId + ' -> ' + g.keep + '. ' + retireId_(oldId, g.keep, true).split('\n')[0]); });
  });
  ui.alert('Done', report.join('\n').slice(0, 3000) + '\n\nThe portal banner will list the retired IDs as "removed" under login-email changes; approve them there.', ui.ButtonSet.OK);
}

function duplicatePartnerPlan_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ctx = loadMaster_();
  var uses = {};
  var count = function (tab, col) {
    var sh = ss.getSheetByName(tab);
    if (!sh || sh.getLastRow() < 2 || sh.getLastColumn() < col) return;
    sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues().forEach(function (r) {
      String(r[0]).split(/[,;]/).forEach(function (x) { x = x.trim().toUpperCase(); if (x) uses[x] = (uses[x] || 0) + 1; });
    });
  };
  count('HS_Content_Log', 5); count('Sales_Log', 9);
  count(sheet_(ss, CONFIG.SHEETS.mapping) ? sheet_(ss, CONFIG.SHEETS.mapping).getName() : 'Program_Mapping', 2);
  var groups = {};
  ctx.rows.forEach(function (r) { var k = key2_(r.official); if (k) (groups[k] = groups[k] || []).push(r); });
  var num = function (id) { return Number(String(id).replace(/\D/g, '')) || 0; };
  return Object.keys(groups).filter(function (k) { return groups[k].length > 1; }).map(function (k) {
    var ids = groups[k].map(function (r) { return r.id; });
    var u = {}; ids.forEach(function (id) { u[id] = uses[id] || 0; });
    var keep = ids.slice().sort(function (a, b) { return (u[b] - u[a]) || (num(a) - num(b)); })[0];
    return { name: groups[k][0].official.replace(/\s+/g, ' '), keep: keep, retire: ids.filter(function (id) { return id !== keep; }), uses: u };
  });
}

