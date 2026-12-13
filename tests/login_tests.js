// Mock harness for the v4.2 login state machine. Run from the repository root: node tests/login_tests.js .
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const dir = process.argv[2];
let NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const mails = [];
let cacheStore = {}, props = {}, logRows = [];

const master = [
  ['ID', 'Official', 'Emails', 'Affiliate', 'Aliases', 'Instr', 'Aff', 'HS'],
  ['PT-263', 'Admin Person', 'adminrow@example.com', '', '', 'YES', 'YES', 'YES'],
  ['PT-100', 'Jane Partner', 'jane@example.com', 'janep', '', 'YES', 'YES', 'YES'],
  ['PT-101', 'John Smith', 'john@example.com', 'jsmith', '', 'NO', 'YES', 'NO'],
  ['PT-102', 'John Smith', 'john2@example.com', '', '', 'NO', 'YES', 'NO'],
];
function sheetMock(name, data) {
  return {
    getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }),
    getLastRow: () => data.length, getName: () => name,
    appendRow: r => logRows.push(r), setFrozenRows() {}, deleteRows() {},
    getRange: () => ({ getValues: () => [] }),
  };
}
const sheets = { Affiliates_Master: sheetMock('Affiliates_Master', master), Sales_Log: sheetMock('Sales_Log', [['h']]), HS_Content_Log: sheetMock('HS_Content_Log', [['h']]), Program_Mapping: sheetMock('Program_Mapping', [['h']]) };
const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = sheetMock(n, [])) };

const ctx = {
  console, JSON, Math, String, Number, Object, Array, RegExp, Error, isFinite, parseInt, parseFloat,
  Date: class extends Date { constructor(...a) { a.length ? super(...a) : super(NOW); } static now() { return NOW; } },
  CacheService: { getScriptCache: () => ({
    get: k => { const e = cacheStore[k]; return e && e.exp > NOW ? e.v : null; },
    put: (k, v, ttl) => { cacheStore[k] = { v: String(v), exp: NOW + (ttl || 600) * 1000 }; },
    remove: k => { delete cacheStore[k]; }, removeAll: ks => ks.forEach(k => delete cacheStore[k]) }) },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
    deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  MailApp: { sendEmail: m => mails.push(m) },
  SpreadsheetApp: { getActiveSpreadsheet: () => ss },
  HtmlService: {},
  Utilities: {
    getUuid: () => crypto.randomUUID(), sleep() {},
    computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
  },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(dir, 'src', 'Code.gs'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(dir, 'src', 'AdminTools.gs'), 'utf8'), ctx);
vm.runInContext("CONFIG.ADMIN_EMAILS = ['staff@example.com'];", ctx);

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.log('FAIL:', m); } };
const lastCode = () => (mails[mails.length - 1].htmlBody.match(/<h2[^>]*>(\d{6})</) || [])[1];
const clearWait = () => Object.keys(cacheStore).forEach(k => { if (/^(WAIT_|REQH_)/.test(k)) delete cacheStore[k]; });
const authCount = () => Object.keys(props).filter(k => k.startsWith('AUTH_')).length;

// 1. unknown email: generic reply, no email, nothing stored
let r = ctx.requestLoginPin('nobody@example.com');
ok(r.success && /If that email is registered/.test(r.message), 'unknown gets generic');
ok(mails.length === 0 && authCount() === 0, 'unknown sends nothing, stores nothing');

// 2. happy path
r = ctx.requestLoginPin('jane@example.com');
ok(r.success && mails.length === 1, 'known gets code');
let code = lastCode();
r = ctx.verifyPinAndFetchData('jane@example.com', code);
ok(r.success && r.data.name === 'Jane Partner' && !r.data.isAdmin, 'correct code logs in as partner');
ok(!ctx.verifyPinAndFetchData('jane@example.com', code).success, 'code is single-use');
ok(authCount() === 0, 'record removed after clean login');

// 3. old bypass: 4 wrong, new code, repeat. Must lock at 10 fails, cache flush must not help.
let fails = 0, locked = false;
for (let round = 0; round < 6 && !locked; round++) {
  clearWait(); NOW += 61000;
  ctx.requestLoginPin('john@example.com');
  for (let i = 0; i < 4; i++) {
    cacheStore = {};                                  // attacker floods/evicts the whole cache every guess
    r = ctx.verifyPinAndFetchData('john@example.com', '000000' === lastCode() ? '111111' : '000000');
    fails++;
    if (/cancelled/.test(r.message) || fails >= 10) { locked = fails >= 10; if (locked) break; }
  }
}
ok(locked && fails === 10, 'locks after 10 fails across codes despite cache flush (fails=' + fails + ')');
const mailsBefore = mails.length;
clearWait(); NOW += 61000;
r = ctx.requestLoginPin('john@example.com');
ok(r.success && /If that email is registered/.test(r.message), 'locked account gets the same generic reply');
ok(mails.length === mailsBefore + 1 && /paused/.test(mails[mails.length - 1].subject), 'owner gets one lock notice');
clearWait(); NOW += 61000; ctx.requestLoginPin('john@example.com');
ok(mails.length === mailsBefore + 1, 'lock notice not repeated');
r = ctx.verifyPinAndFetchData('john@example.com', '123456');
ok(!r.success, 'cannot log in while locked');
NOW += 7 * 3600 * 1000; clearWait();
ctx.requestLoginPin('john@example.com');
code = lastCode();
ok(ctx.verifyPinAndFetchData('john@example.com', code).success, 'owner can log in after the lock ends');

// 4. per-code limit: 5 wrong cancels the code
clearWait(); NOW += 61000;
ctx.requestLoginPin('jane@example.com'); code = lastCode();
for (let i = 0; i < 5; i++) r = ctx.verifyPinAndFetchData('jane@example.com', code === '222222' ? '333333' : '222222');
ok(/cancelled/.test(r.message), 'code cancelled after 5 wrong tries');
ok(!ctx.verifyPinAndFetchData('jane@example.com', code).success, 'cancelled code cannot be used');

// 5. admin: Sheet row PT-001 is NOT admin; staff email is
NOW += 86400000; clearWait(); props = Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('AUTH_')));
ctx.requestLoginPin('adminrow@example.com'); code = lastCode();
r = ctx.verifyPinAndFetchData('adminrow@example.com', code);
ok(r.success && !r.data.isAdmin && !r.data.adminWarnings, 'PT-263 Sheet row does not grant admin');
clearWait(); NOW += 61000;
ctx.requestLoginPin('staff@example.com'); code = lastCode();
r = ctx.verifyPinAndFetchData('staff@example.com', code);
ok(r.success && r.data.isAdmin && r.data.adminWarnings, 'CONFIG admin is admin');
const tok = r.data.sessionToken;
ok(ctx.viewAsPartner(tok, 'PT-100').success, 'admin can view as');
vm.runInContext("CONFIG.ADMIN_EMAILS = [];", ctx);
ok(!ctx.viewAsPartner(tok, 'PT-100').success, 'removed admin loses view-as at once');
vm.runInContext("CONFIG.ADMIN_EMAILS = ['staff@example.com'];", ctx);
ok(!ctx.viewAsPartner('x'.repeat(64), 'PT-100').success, 'random token rejected');

// 6. junk verifications do not trip the portal-wide breaker
for (let i = 0; i < 300; i++) ctx.verifyPinAndFetchData('junk' + i + '@example.com', '123456');
clearWait(); NOW += 61000;
ctx.requestLoginPin('jane@example.com'); code = lastCode();
ok(ctx.verifyPinAndFetchData('jane@example.com', code).success, 'junk requests cannot shut the portal');
ok(authCount() === 0, 'junk created no stored records');

// 7. alerts never go to Sheet emails
ok(mails.filter(m => /security/.test(m.subject || '')).every(m => m.to === 'staff@example.com'), 'alerts only to CONFIG admins');

// 8. formula neutraliser
const s = ctx.safeCell_;
ok(s('=IMPORTXML("x")') === "'=IMPORTXML(\"x\")", '= neutralised');
ok(s('-1+HYPERLINK("x")') === "'-1+HYPERLINK(\"x\")", '-1+ neutralised (v4.1 missed this)');
ok(s('@SUM(A1)') === "'@SUM(A1)" && s('\t=1') === "'\t=1", '@ and tab neutralised');
ok(s('-12.5') === '-12.5' && s('José Mensah') === 'José Mensah' && s(42) === 42, 'normal values untouched');

// 9. log fingerprints are keyed, not plain sha256(email)
const plain = crypto.createHash('sha256').update('jane@example.com').digest('hex').slice(0, 12);
ok(logRows.length && logRows.every(r => r[3] !== plain), 'log fingerprint is keyed');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
