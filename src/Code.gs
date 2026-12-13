/**
 * Example Nonprofit Partner Portal — Backend
 * Production Build v4.6 (2026-12-13). Roll back = redeploy v4.4.1.
 * Search this file for "v4.6 CHANGE" (this release) or "v4.4 CHANGE" (name matching).
 *
 * ═════════════════════════════════════════════════════════════════════════
 * WHAT CHANGED IN v4.6 (from v4.4.1): duplicate Program_Mapping rows
 * ═════════════════════════════════════════════════════════════════════════
 * THE PROBLEM
 *   Program names are compared ignoring case, spaces and punctuation, so "Mindful
 *   Leadership" and "Mindful-Leadership" are the SAME program. When Program_Mapping
 *   listed it twice with different instructors, loadContext_() silently kept only the LAST row,
 *   and the instructors on the first row lost their share without any warning.
 * THE FIX
 *   loadContext_() now records every program that appears more than once. The admin banner lists
 *   them ("Programs listed more than once in Program_Mapping") with both instructor lists, so you
 *   can delete one row. Payout behaviour is unchanged until you do (the last row still applies),
 *   so no earnings move without a person deciding.
 *   Duplicate PEOPLE in Affiliates_Master are handled by the new menu tool in AdminTools v4.6
 *   ("11. Merge duplicate partner rows"); the banner already lists them under shared names.
 *
 * ═════════════════════════════════════════════════════════════════════════
 * WHAT CHANGED IN v4.4 (from v4.3): how Affiliates_Master names are read
 * ═════════════════════════════════════════════════════════════════════════
 * THE PROBLEM (v4.3)
 *   Affiliates_Master columns used for matching a person:
 *     B  Official Name                 one name
 *     D  Affiliate Name                often SEVERAL names, comma-separated
 *     E  Name Aliases / Variations     several names, comma-separated
 *   Example row:  D = "Ama Lux, Ama Mensah, AmaLux,"   E = "Ama Lux, AmaLux, Amalux, Lux Studio"
 *
 *   1. Column D was read as ONE name. "Ama Lux, Ama Mensah, AmaLux," became the single key
 *      "amaluxamamensahamalux", which never equals anything in Sales_Log, so none of the
 *      names in column D matched.
 *   2. Column E was used only to look up an HT ID from a name (Program_Mapping, "view as",
 *      Portal Admin > 4). It was NOT used to decide which Sales_Log rows belong to a partner.
 *      A sale recorded under "AmaLux" or "Lux Studio" with no Affiliate ID (Sales_Log column I)
 *      was missing from that partner's Affiliate Commissions.
 *
 * THE FIX (v4.4): one list of names per row, used everywhere
 *   A. loadMaster_()      Column D is split at the commas into r.affiliateNames (an array),
 *                         the same way column E already was. r.affiliateName (first name only)
 *                         is kept for older code that expects a single value.
 *   B. loadMaster_()      The name index (byKey / byKey2) and the shared-name warning use
 *                         B + every D name + every E alias.
 *   C. findProfile_()     profile.names (the names a logged-in partner "owns") now holds
 *                         B + every D name + every E alias, so Sales_Log rows with no Affiliate
 *                         ID match on any of them (Sales_Log column D or E).
 *   D. viewAsPartner()    The partial-name search checks B, every D name and every E alias.
 *
 * WHAT DID NOT CHANGE
 *   • A Sales_Log row WITH an Affiliate ID (column I) still matches on that ID only.
 *   • CONFIG.REQUIRE_AFFILIATE_ID = true still switches name matching off entirely.
 *   • Login (column C emails), instructor shares and streaming royalties are unchanged.
 *
 * WHAT TO CHECK AFTER DEPLOYING
 *   More names now match, so an alias that sits on TWO rows would show each partner the other's
 *   commissions. The admin banner lists every name or alias shared by more than one ID
 *   ("Names or aliases shared by more than one ID"). Make each alias unique to one row.
 *
 * ═════════════════════════════════════════════════════════════════════════
 * WHAT CHANGED IN v4.3 (from v4.2)
 *   • Restricted partners (CONFIG.RESTRICTED_PARTNERS): after a correct code they see a message
 *     to contact CONFIG.RESTRICTED_CONTACT instead of their earnings. Their figures never leave the
 *     server. Matched by name through Affiliates_Master, so every email on their row(s) is covered.
 *     Admin "view as" still works for them. Names that match nobody are listed in the admin banner.
 *
 * WHAT CHANGED IN v4.2 (from v4.1): security review, see SECURITY_REVIEW_v4.2.md
 * ──────────────────────────────────────────────────────────────────────
 *   • F1  Login attempt counters, code digests and lockouts moved from CacheService (max 1,000
 *         items, evictable, so an anonymous flood could wipe them) to PropertiesService (durable).
 *   • F2  Wrong guesses are counted per email over 24 hours. Asking for a new code no longer
 *         resets the count, which used to allow about 20 guesses an hour with no lockout.
 *   • F3  Admin is decided ONLY by CONFIG.ADMIN_EMAILS. A Sheet row (PT-263) can no longer grant
 *         admin, and security alerts go only to CONFIG.ADMIN_EMAILS, never to emails from the Sheet.
 *   • F4  Hourly tripwire check emails the admin when login emails change in Affiliates_Master
 *         (menu: Portal Admin > Turn on hourly security check).
 *   • F5  The portal-wide "busy" breaker counts only wrong guesses against a live code, so junk
 *         requests can no longer shut the portal for everyone.
 *   • F6  Registered and unregistered emails now take about the same time to answer, a locked
 *         account gets the same on-screen reply plus a notice email, and the breaker message is the
 *         same for every address (no partner-list harvesting by timing or by message).
 *   • F7  Security_Log email fingerprints are keyed hashes (HMAC-style with the pepper).
 *   • F8  Admin sessions are re-checked against CONFIG.ADMIN_EMAILS on every admin call.
 *   • F9  Optional strict affiliate matching (CONFIG.REQUIRE_AFFILIATE_ID) and wider name-collision
 *         warnings, so one partner cannot see another partner's commissions through a shared name.
 *   • F10 The known-email list is cached for 5 minutes, so anonymous floods do not re-read the Sheet.
 *
 * WHAT CHANGED FROM v3.2
 * ──────────────────────
 * Data fixes
 *   • Reads the "Program_Mapping" tab (v3.2 looked for "Program Mapping" and found nothing, so
 *     no instructor saw sales-based earnings). Column B may hold HT IDs, names, or both.
 *   • Affiliate commissions match on Sales_Log column I (Affiliate ID) when present, falling back
 *     to the official OR affiliate name, so name mismatches no longer hide commissions.
 *     (Extended in v4.4: every affiliate name and alias now counts too.)
 *   • A login whose email appears on several Affiliates_Master rows sees all of those rows' earnings.
 *   • HS_Content_Log column I (Watch Time, minutes) is shown alongside platform views.
 *   • Admin banner flags duplicated quarter rows, unresolved mapping names and shared emails.
 * Security
 *   • Login codes: crypto-random, stored only as a keyed hash, expire in 10 min, 5 guesses, single use.
 *   • Per-email resend/hourly limits, lockout after repeated failures, portal-wide circuit breakers
 *     that protect the daily email quota.
 *   • Same reply for registered and unregistered emails (no partner-list harvesting).
 *   • Admin decided by Instructor ID, admin-only data never sent to partners.
 *     (Replaced in v4.2: admin is now decided only by CONFIG.ADMIN_EMAILS.)
 *   • Security_Log tab (masked emails), admin alert emails, Master email-change tripwire.
 *   • Framing by other websites blocked unless CONFIG.ALLOW_FRAMING = true.
 *   • All internal functions end in "_" so the browser cannot call them.
 */

// ──────────────────────────────────────────────────────────────────────────
// CONFIGURATION — the only block you should normally need to edit
// ──────────────────────────────────────────────────────────────────────────
var CONFIG = {
  // v4.2: admin is decided ONLY by this list (lowercase). Sheet rows can no longer grant admin.
  // If an admin is also a partner, they still see their own earnings: their email must also be on
  // their Affiliates_Master row. Put each admin Google account behind 2-Step Verification.
  // IMPORTANT: this is a container-bound script, so every editor of the Sheet can also edit this
  // file. Keep the Sheet's editor list to the people you would trust with admin.
  ADMIN_EMAILS: ['admin@example.com'],   // replace with the real admin address(es) before deploying

  // true = commissions are matched ONLY on Sales_Log column I (Affiliate ID). Rows with no ID are
  // not shown to anyone until fixed. Turn on after running Portal Admin > 4 (fill Affiliate IDs).
  REQUIRE_AFFILIATE_ID: false,

  // v4.3: partners who must ask a staff member for their figures instead of seeing them in the portal.
  // Official names, affiliate names or aliases as in Affiliates_Master (case, accents and titles such
  // as "Dr." are ignored), or HT IDs. Every email on a matched row is covered. Kept in the script,
  // not the Sheet, so a Sheet-only change cannot lift a restriction.
  RESTRICTED_PARTNERS: [],   // e.g. ['Jane Doe', 'PT-123']
  RESTRICTED_CONTACT: { name: 'Partnerships team', email: 'partnerships@example.com' },

  // Set to true ONLY if the portal is embedded inside another website (e.g. the organisation's website).
  // false blocks other sites from framing the portal (clickjacking / fake-overlay protection).
  ALLOW_FRAMING: false,

  // Login codes
  PIN_TTL_SEC: 600,                      // a code expires after 10 minutes
  PIN_MAX_TRIES: 5,                      // wrong guesses allowed per code before it is destroyed
  PIN_RESEND_SEC: 60,                    // minimum gap between two code emails to one address
  PIN_MAX_PER_HOUR: 5,                   // code emails per address per hour
  FAILS_PER_DAY: 10,                     // v4.2: wrong guesses per address in any 24 hours before lockout
  LOCKOUT_SEC: 21600,                    // v4.2: lockout length (6 h); the 24 h count keeps guessing near 10/day
  MIN_REPLY_MS: 1800,                    // v4.2: every code request takes at least this long (hides who is registered)
  HIDE_UNKNOWN_EMAILS: true,             // same reply for registered and unregistered emails (stops list harvesting)

  // Whole-portal circuit breakers (protect the daily email quota and stop distributed guessing)
  GLOBAL_PIN_EMAILS_PER_HOUR: 60,
  GLOBAL_FAILS_PER_10MIN: 100,           // v4.2: counts only wrong guesses against a live code

  // Sessions (only used for admin "view as" and logout; partner data is sent once at login)
  SESSION_TTL_SEC: 3600,

  // Audit trail
  SECURITY_LOG_SHEET: 'Security_Log',
  SECURITY_LOG_MAX_ROWS: 5000,
  ALERT_ADMIN_BY_EMAIL: true,            // emails the admin (at most once an hour) on lockouts / circuit-breaker trips

  // Sheet names (first one found is used)
  SHEETS: {
    master:  ['Affiliates_Master'],
    sales:   ['Sales_Log'],
    hs:      ['HS_Content_Log'],
    mapping: ['Program_Mapping', 'Program Mapping']
  }
};

// ──────────────────────────────────────────────────────────────────────────
// WEB APP ENTRY POINT
// ──────────────────────────────────────────────────────────────────────────
function doGet() {
  var out = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle("Partner Earnings Portal")
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  out.setXFrameOptionsMode(CONFIG.ALLOW_FRAMING
    ? HtmlService.XFrameOptionsMode.ALLOWALL
    : HtmlService.XFrameOptionsMode.DEFAULT);
  return out;
}

/* ═════════════════════════════════════════════════════════════════════════
 * SECURITY MODEL (read before editing)
 * ─────────────────────────────────────────────────────────────────────────
 * The web app runs as the deploying account and anyone can open it, so EVERY
 * top-level function in this project whose name does not end in "_" can be
 * called from a browser with google.script.run. The ones meant for that are:
 *   requestLoginPin, verifyPinAndFetchData, viewAsPartner,
 *   acknowledgeMasterChanges, endSession   (plus doGet and getLogoAsBase64).
 * viewAsPartner and acknowledgeMasterChanges require an admin session token.
 * securityCheckHourly is public only so a time-driven trigger can run it; it is
 * rate-limited and only ever emails CONFIG.ADMIN_EMAILS, so a browser calling it gains nothing.
 * Admin tools in AdminTools.gs refuse to run unless started from the Sheet's menu.
 *
 * TRUST BOUNDARY (v4.2): this script is bound to the Sheet, so every Sheet editor can
 * also edit this code (Google: container-bound scripts share the container's editor
 * list). Treat Sheet editors as admins. Partners and anonymous visitors are untrusted.
 *
 * WHERE LOGIN STATE LIVES (v4.2)
 *   PropertiesService  AUTH_<key>  one small JSON record per REGISTERED email only:
 *                      { d: code digest, exp, t: tries on this code, f: [fail times], lk: locked until, ln: lock notice sent }
 *                      Durable: cannot be evicted by flooding the cache.
 *   CacheService       REQH_/WAIT_ rate-limit counters (same for registered and unregistered
 *                      emails so replies look identical), sessions, global fail counter.
 *                      Eviction here only loosens a courtesy limit or logs someone out.
 * ═════════════════════════════════════════════════════════════════════════ */

// ──────────────────────────────────────────────────────────────────────────
// STEP 1 — EMAIL LOOKUP & CODE DISPATCH
// ──────────────────────────────────────────────────────────────────────────
function requestLoginPin(emailAddress) {
  var started = Date.now();
  var email = cleanEmail_(emailAddress);
  if (!email) return { success: false, message: 'Please enter a valid email address.' };
  var generic = { success: true, message: 'If that email is registered, a 6-digit code is on its way. It expires in ' + Math.round(CONFIG.PIN_TTL_SEC / 60) + ' minutes. Check your spam folder too.' };
  var result = requestLoginPinInner_(email, generic);
  padReply_(started);   // registered and unregistered addresses take about the same time
  return result;
}

function requestLoginPinInner_(email, generic) {
  var cache = CacheService.getScriptCache();
  var h = hash_(email);

  // These checks run identically for every address, registered or not.
  if (cache.get('WAIT_' + h)) {
    return { success: false, message: 'A code was sent less than a minute ago. Please check your inbox and spam folder.' };
  }
  var perHour = incr_(cache, 'REQH_' + h, 3600);
  if (perHour > CONFIG.PIN_MAX_PER_HOUR) {
    logSecurity_('PIN_RATE_LIMITED', email, perHour + ' requests this hour');
    return { success: false, message: 'Too many code requests for this email. Please wait an hour and try again.' };
  }
  if (globalMailCount_(false) >= CONFIG.GLOBAL_PIN_EMAILS_PER_HOUR) {
    return { success: false, message: 'The portal is busy. Please try again in a little while.' };
  }
  cache.put('WAIT_' + h, '1', CONFIG.PIN_RESEND_SEC);

  if (!isKnownEmail_(email)) {
    logSecurity_('PIN_REQUEST_UNKNOWN', email, '');
    return CONFIG.HIDE_UNKNOWN_EMAILS ? generic : { success: false, message: 'Email not found.' };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return { success: false, message: 'The portal is busy. Please try again.' };
  var pin = null, lockedNotice = false;
  try {
    var now = Date.now();
    var rec = loadAuth_(email);
    if (rec.lk > now) {
      // Same reply on screen as everyone else; the real owner gets one email explaining the lock.
      if (!rec.ln) { rec.ln = 1; lockedNotice = true; saveAuth_(email, rec); }
      logSecurity_('PIN_REQUEST_LOCKED', email, '');
    } else {
      var sent = globalMailCount_(true);
      if (sent > CONFIG.GLOBAL_PIN_EMAILS_PER_HOUR) {
        logSecurity_('GLOBAL_EMAIL_BREAKER', email, sent + ' code emails this hour');
        alertAdmin_('Login code circuit breaker tripped', sent + ' login code emails were requested in the last hour. New requests are paused until the hour resets. Check the Security_Log tab.');
        return { success: false, message: 'The portal is busy. Please try again in a little while.' };
      }
      pin = securePin_();
      rec.d = pinDigest_(email, pin);
      rec.exp = now + CONFIG.PIN_TTL_SEC * 1000;
      rec.t = 0;                       // tries on THIS code; the 24-hour fail list (rec.f) is NOT reset
      saveAuth_(email, rec);
    }
  } finally {
    lock.releaseLock();
  }

  try {
    if (pin) {
      MailApp.sendEmail({
        to: email,
        subject: "Your Example Nonprofit portal login code",
        htmlBody:
          '<p>Your one-time access code is:</p>' +
          '<h2 style="letter-spacing:4px">' + pin + '</h2>' +
          '<p>It expires in ' + Math.round(CONFIG.PIN_TTL_SEC / 60) + ' minutes and can only be used once.</p>' +
          "<p>Example Nonprofit will never ask you for this code by phone, chat or email. " +
          "If you did not request it, you can ignore this message.</p>",
        name: "Example Nonprofit Partner Portal"
      });
      logSecurity_('PIN_SENT', email, '');
    } else if (lockedNotice) {
      MailApp.sendEmail({
        to: email,
        subject: "Your Example Nonprofit portal login is paused",
        body: "Someone, possibly you, entered too many wrong login codes for this email. " +
          "Logins are paused for a few hours to protect your earnings information. " +
          "If this was not you, no action is needed: nobody has accessed your account. " +
          "If the pause continues, contact support.",
        name: "Example Nonprofit Partner Portal"
      });
    }
  } catch (err) {
    if (pin) clearCode_(email);
    logSecurity_('PIN_SEND_FAILED', email, String(err.message || err).slice(0, 200));
    return { success: false, message: 'We could not send the code right now. Please try again later.' };
  }
  return generic;
}

// ──────────────────────────────────────────────────────────────────────────
// STEP 2 — CODE VERIFICATION & FULL DATA FETCH
// ──────────────────────────────────────────────────────────────────────────
function verifyPinAndFetchData(emailAddress, inputPin) {
  var email = cleanEmail_(emailAddress);
  var pin = String(inputPin == null ? '' : inputPin).replace(/\s+/g, '').slice(0, 20);
  var bad = { success: false, message: 'Invalid or expired code. Request a new one if needed.' };
  if (!email || !/^\d{6}$/.test(pin)) return bad;

  var cache = CacheService.getScriptCache();
  var globalFails = Number(cache.get('G_FAIL_' + tenMinBucket_()) || 0);
  if (globalFails > CONFIG.GLOBAL_FAILS_PER_10MIN) {
    logSecurity_('GLOBAL_FAIL_BREAKER', email, globalFails + ' wrong codes in 10 minutes');
    alertAdmin_('Wrong-code circuit breaker tripped', globalFails + ' wrong login codes were entered against live codes in 10 minutes. Check the Security_Log tab.');
    return { success: false, message: 'The portal is busy. Please try again in a few minutes.' };
  }

  // Serialise checks so parallel guesses cannot race past the counters.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return { success: false, message: 'The portal is busy. Please try again.' };
  var ok = false, lockedNow = false;
  try {
    var now = Date.now();
    var rec = peekAuth_(email);                       // null for unregistered emails: nothing is stored for them
    if (!rec || rec.lk > now || !rec.d || rec.exp < now) {
      logSecurity_('LOGIN_FAIL', email, !rec ? 'no record' : rec.lk > now ? 'locked' : 'no active code');
      return bad;
    }
    if (!safeEquals_(rec.d, pinDigest_(email, pin))) {
      incr_(cache, 'G_FAIL_' + tenMinBucket_(), 600);   // only guesses against a LIVE code count globally
      rec.t = (rec.t || 0) + 1;
      rec.f = (rec.f || []).filter(function (t) { return t > now - 86400000; });
      rec.f.push(now);
      if (rec.t >= CONFIG.PIN_MAX_TRIES) { rec.d = null; rec.exp = 0; }
      if (rec.f.length >= CONFIG.FAILS_PER_DAY) {
        rec.lk = now + CONFIG.LOCKOUT_SEC * 1000; rec.ln = 0; rec.d = null; rec.exp = 0;
        lockedNow = true;
      }
      if (rec.f.length > CONFIG.FAILS_PER_DAY) rec.f = rec.f.slice(-CONFIG.FAILS_PER_DAY);
      saveAuth_(email, rec);
      logSecurity_('LOGIN_FAIL', email, 'wrong code (' + rec.t + '/' + CONFIG.PIN_MAX_TRIES + ', ' + rec.f.length + ' in 24h)');
      if (lockedNow) logSecurity_('LOCKOUT', email, 'locked for ' + Math.round(CONFIG.LOCKOUT_SEC / 3600) + ' h');
      return rec.d ? bad : { success: false, message: 'That code has been cancelled after too many wrong tries. Request a new one.' };
    }
    rec.d = null; rec.exp = 0; rec.t = 0; rec.f = [];
    saveAuth_(email, rec);
    ok = true;
  } finally {
    lock.releaseLock();
  }
  if (lockedNow) alertAdmin_('Partner account locked', maskEmail_(email) + ' was locked after repeated wrong login codes. See the Security_Log tab.');
  if (!ok) return bad;

  var ctx = loadContext_();
  var profile = findProfile_(ctx, { email: email });
  if (isStaffAdmin_(email)) {
    // Admin: may also be a partner (then they see their own earnings too), or have no profile at all.
    profile = profile || { ids: [], names: {}, officialName: 'Portal Admin', instructor: false, affiliate: false, hsProvider: false };
    profile.isAdmin = true;
    profile.staff = true;
  }
  if (!profile) { logSecurity_('LOGIN_NO_PROFILE', email, ''); return { success: false, message: 'Partner profile not found. Please contact support.' }; }

  // v4.3: restricted partners get a contact message, no figures and no session.
  if (!profile.isAdmin && isRestricted_(ctx, profile)) {
    logSecurity_('LOGIN_RESTRICTED', email, profile.ids.join(','));
    return { success: false, restricted: true, message: restrictedMessage_() };
  }

  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('SESS_' + hash_(token), JSON.stringify({ email: email, ids: profile.ids, admin: !!profile.isAdmin }), CONFIG.SESSION_TTL_SEC);
  logSecurity_('LOGIN_OK', email, profile.ids.join(','));

  var payload = buildPayload_(ctx, profile, !!profile.isAdmin);
  if (profile.staff && !profile.ids.length) { payload.name = 'Portal Admin (' + maskEmail_(email) + ')'; payload.partnerId = 'staff'; }
  payload.sessionToken = token;
  payload.sessionTtlSec = CONFIG.SESSION_TTL_SEC;
  return { success: true, data: payload };
}

// ──────────────────────────────────────────────────────────────────────────
// RESTRICTED PARTNERS (v4.3)
// ──────────────────────────────────────────────────────────────────────────
function restrictedIds_(ctx) {
  var ids = {}, unresolved = [];
  (CONFIG.RESTRICTED_PARTNERS || []).forEach(function (n) {
    var id = resolveName_(ctx, n);
    if (id && ctx.rows.some(function (r) { return r.id === id; })) ids[id] = true;
    else unresolved.push(String(n));
  });
  return { ids: ids, unresolved: unresolved };
}

// Restricted if ANY Affiliates_Master row reached by this login is on the list.
function isRestricted_(ctx, profile) {
  var ids = restrictedIds_(ctx).ids;
  return profile.ids.some(function (id) { return ids[id]; });
}

function restrictedMessage_() {
  var c = CONFIG.RESTRICTED_CONTACT || {};
  return 'Thank you for signing in. For details of your activities and earnings, please contact ' +
    (c.name || 'our partnerships team') + (c.email ? ' at ' + c.email : '') + '.';
}

// ──────────────────────────────────────────────────────────────────────────
// DURABLE LOGIN STATE (v4.2). Call only while holding the script lock.
// ──────────────────────────────────────────────────────────────────────────
function authKey_(email) { return 'AUTH_' + keyedHash_(email).slice(0, 32); }

function peekAuth_(email) {
  var raw = PropertiesService.getScriptProperties().getProperty(authKey_(email));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function loadAuth_(email) {
  return peekAuth_(email) || { d: null, exp: 0, t: 0, f: [], lk: 0, ln: 0 };
}

function saveAuth_(email, rec) {
  var now = Date.now();
  rec.f = (rec.f || []).filter(function (t) { return t > now - 86400000; });
  var sp = PropertiesService.getScriptProperties();
  var empty = !rec.d && !(rec.lk > now) && !rec.f.length;
  if (empty) sp.deleteProperty(authKey_(email));   // nothing worth keeping: storage stays small
  else sp.setProperty(authKey_(email), JSON.stringify(rec));
}

function clearCode_(email) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try { var rec = peekAuth_(email); if (rec) { rec.d = null; rec.exp = 0; saveAuth_(email, rec); } }
  finally { lock.releaseLock(); }
}

// Hourly count of code emails, kept in Script Properties (cannot be flushed by cache flooding).
// Call with bump=true only while holding the script lock.
function globalMailCount_(bump) {
  var sp = PropertiesService.getScriptProperties();
  var b = hourBucket_(), st = {};
  try { st = JSON.parse(sp.getProperty('G_MAIL') || '{}'); } catch (e) { st = {}; }
  if (st.b !== b) st = { b: b, n: 0 };
  if (bump) { st.n++; sp.setProperty('G_MAIL', JSON.stringify(st)); }
  return st.n;
}

// Registered emails, cached for 5 minutes as short keyed hashes so anonymous requests do not re-read the Sheet.
function isKnownEmail_(email) {
  if (isStaffAdmin_(email)) return true;
  var cache = CacheService.getScriptCache();
  var tag = keyedHash_(email).slice(0, 16);
  var raw = cache.get('KNOWN_EMAILS');
  var set;
  if (raw) { try { set = JSON.parse(raw); } catch (e) { set = null; } }
  if (!set) {
    set = {};
    loadMaster_().rows.forEach(function (r) { r.emails.forEach(function (e) { set[keyedHash_(e).slice(0, 16)] = 1; }); });
    var json = JSON.stringify(set);
    if (json.length < 95000) cache.put('KNOWN_EMAILS', json, 300);
  }
  return !!set[tag];
}

function padReply_(started) {
  var wait = CONFIG.MIN_REPLY_MS - (Date.now() - started) + Math.floor(Math.random() * 300);
  if (wait > 0) Utilities.sleep(Math.min(wait, 5000));
}
// ──────────────────────────────────────────────────────────────────────────
// ADMIN: VIEW THE PORTAL AS A PARTNER (to check what they see)
// ──────────────────────────────────────────────────────────────────────────
function viewAsPartner(sessionToken, query) {
  var sess = getSession_(sessionToken);
  if (!sess || !sess.admin) return { success: false, message: 'Your session has expired. Please log in again.' };
  var q = String(query == null ? '' : query).trim().slice(0, 120);
  if (!q) return { success: false, message: 'Enter an email, an HT ID or a name.' };

  var ctx = loadContext_();
  var profile = null;
  if (/^PT-\d+$/i.test(q)) profile = findProfile_(ctx, { id: q.toUpperCase() });
  else if (q.indexOf('@') !== -1) profile = findProfile_(ctx, { email: q.toLowerCase() });
  else {
    // Exact name (official, affiliate name or alias) first, then a partial-name search.
    var exact = resolveName_(ctx, q);
    if (exact) profile = findProfile_(ctx, { id: exact });
    else {
      var needle = key_(q);
      // v4.4 CHANGE (D): partial search covers every affiliate name and alias (v4.3: official name
      // and the whole column D string only).
      var hits = ctx.rows.filter(function (r) {
        return [r.official].concat(r.affiliateNames, r.aliases).some(function (n) { return key_(n).indexOf(needle) !== -1; });
      });
      if (hits.length === 1) profile = findProfile_(ctx, { id: hits[0].id });
      else if (hits.length > 1) {
        return { success: false, message: hits.length + ' partners match "' + q + '". Pick one:',
          matches: hits.slice(0, 15).map(function (r) { return { id: r.id, name: r.official }; }) };
      }
    }
  }
  if (!profile) return { success: false, message: 'No partner found for "' + q + '".' };
  logSecurity_('ADMIN_VIEW_AS', sess.email, profile.ids.join(','));
  var payload = buildPayload_(ctx, profile, false);
  payload.viewingAs = true;
  return { success: true, data: payload };
}

function isStaffAdmin_(email) {
  return (CONFIG.ADMIN_EMAILS || []).map(function (e) { return String(e).trim().toLowerCase(); }).indexOf(email) !== -1;
}

function endSession(sessionToken) {
  if (sessionToken) CacheService.getScriptCache().remove('SESS_' + hash_(String(sessionToken)));
  return { success: true };
}

// ──────────────────────────────────────────────────────────────────────────
// LOGO  — base64-encoded inline (no Drive file ID needed)
// The logo PNG with transparent background is baked directly into Code.gs.
// To update: re-run the Python conversion script and paste the new string.
// ──────────────────────────────────────────────────────────────────────────
function getLogoAsBase64() {
  return "";   // logo removed from the public copy
}

// ──────────────────────────────────────────────────────────────────────────
// DATA LOADING
// ──────────────────────────────────────────────────────────────────────────
function sheet_(ss, names) {
  for (var i = 0; i < names.length; i++) { var s = ss.getSheetByName(names[i]); if (s) return s; }
  return null;
}

function values_(ss, names) {
  var s = sheet_(ss, names);
  return s ? s.getDataRange().getValues() : [];
}

// Affiliates_Master only (used before a code is sent)
function loadMaster_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var data = values_(ss, CONFIG.SHEETS.master);
  var rows = [];
  var byKey = {}, byKey2 = {};
  var ambiguous = {};
  for (var i = 1; i < data.length; i++) {
    var d = data[i];
    var id = String(d[0]).trim().toUpperCase();
    if (!id) continue;
    var r = {
      id: id,
      official: String(d[1]).trim(),
      emails: String(d[2]).split(',').map(function (e) { return e.trim().toLowerCase(); }).filter(String),
      // v4.4 CHANGE (A): column D may hold several names ("Ama Lux, Ama Mensah, AmaLux,").
      // v4.3 kept it as one string, so it never matched. Now split at commas, like column E.
      affiliateNames: String(d[3]).split(',').map(function (a) { return a.trim(); }).filter(String),
      aliases: String(d[4]).split(',').map(function (a) { return a.trim(); }).filter(String),
      instructor: yes_(d[5]), affiliate: yes_(d[6]), hsProvider: yes_(d[7])
    };
    rows.push(r);
    r.affiliateName = r.affiliateNames[0] || '';   // first D name only; kept for any code that expects one value
    // v4.4 CHANGE (B): index official name + EVERY affiliate name + every alias.
    // v4.3 indexed [official, whole column D as one string] + aliases.
    [r.official].concat(r.affiliateNames, r.aliases).forEach(function (n) {
      var k = key_(n), k2 = key2_(n);
      if (!k) return;
      // Same name on two DIFFERENT IDs -> admin banner warning (v4.2). The same name repeated on
      // one row (e.g. "Ama Lux" in both D and E) is not a conflict and is not flagged.
      if (byKey[k] && byKey[k] !== id) ambiguous[n + ' (' + byKey[k] + ' / ' + id + ')'] = true;
      if (!byKey[k]) byKey[k] = id;
      if (k2 && !byKey2[k2]) byKey2[k2] = id;
    });
  }
  return { ss: ss, rows: rows, byKey: byKey, byKey2: byKey2, ambiguousNames: Object.keys(ambiguous) };
}

function loadContext_() {
  var ctx = loadMaster_();
  var ss = ctx.ss;
  ctx.knownIds = {};
  ctx.rows.forEach(function (r) { ctx.knownIds[r.id] = r.official; });

  // Program mapping: column B may hold HT IDs, names, or a mix. Names are resolved through Affiliates_Master.
  ctx.mappingSheetFound = !!sheet_(ss, CONFIG.SHEETS.mapping);
  ctx.mapping = {};
  ctx.unresolvedMappingNames = {};
  ctx.duplicateMappings = {};   // v4.6 CHANGE
  ctx.mappingRowText = {};      // v4.6 CHANGE
  var pm = values_(ss, CONFIG.SHEETS.mapping);
  for (var p = 1; p < pm.length; p++) {
    var prog = String(pm[p][0]).trim();
    if (!prog) continue;
    var res = resolveList_(ctx, pm[p][1]);
    res.unresolved.forEach(function (n) { ctx.unresolvedMappingNames[n + '  (' + prog + ')'] = true; });
    // v4.6 CHANGE: remember programs listed more than once (same name after normalising); the
    // later row still wins, as before, but the admin banner now shows the clash.
    if (ctx.mapping[key_(prog)]) {
      ctx.duplicateMappings[key_(prog)] = (ctx.duplicateMappings[key_(prog)] || [ctx.mappingRowText[key_(prog)]]).concat([prog + ': ' + String(pm[p][1]).trim()]);
    }
    ctx.mappingRowText[key_(prog)] = prog + ': ' + String(pm[p][1]).trim();
    ctx.mapping[key_(prog)] = res;
  }
  ctx.sales = values_(ss, CONFIG.SHEETS.sales);
  ctx.hs = values_(ss, CONFIG.SHEETS.hs);
  return ctx;
}

// ──────────────────────────────────────────────────────────────────────────
// NAME / ID RESOLUTION
// ──────────────────────────────────────────────────────────────────────────
// Accents are ignored when matching names and titles: "José Mensah" and "Jose Mensah" are the same person.
function key_(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[\s.,\-_'’"]+/g, '');
}
function key2_(s) {
  return key_(String(s == null ? '' : s).replace(/^\s*(dr|rev|prof|reverend|doctor)\.?\s+/i, '').replace(/,?\s*(ph\.?\s?d\.?|lmft|md)\s*$/i, ''));
}
function yes_(v) { var s = String(v).trim().toUpperCase(); return v === true || s === 'YES' || s === 'TRUE'; }

function resolveName_(ctx, name) {
  var s = String(name == null ? '' : name).trim();
  if (!s) return '';
  if (/^PT-\d+$/i.test(s)) return s.toUpperCase();
  return ctx.byKey[key_(s)] || ctx.byKey2[key2_(s)] || '';
}

// "Jane Doe, Dr. Ama Mensah" / "PT-467, PT-791" / "John Roe and Dr. Kofi Boateng"
// -> { ids: [...], unresolved: [...] }.  Divisor = ids + unresolved, so an unknown co-instructor
// never inflates another instructor's share.
function resolveList_(ctx, cell) {
  var ids = [], unresolved = [];
  String(cell == null ? '' : cell).split(/[,;\n]/).forEach(function (piece) {
    piece = piece.trim();
    if (!piece) return;
    var id = resolveName_(ctx, piece);
    if (id) { if (ids.indexOf(id) === -1) ids.push(id); return; }
    var parts = piece.split(/\s+(?:and|&)\s+/i).map(function (x) { return x.trim(); }).filter(String);
    if (parts.length > 1) {
      var partIds = parts.map(function (x) { return resolveName_(ctx, x); });
      if (partIds.every(String)) { partIds.forEach(function (x) { if (ids.indexOf(x) === -1) ids.push(x); }); return; }
    }
    unresolved.push(piece);
  });
  return { ids: ids, unresolved: unresolved };
}

// One login can belong to several Master rows (32 emails appear on two rows). All rows are merged
// so the person sees every profile's earnings instead of only the last row's.
function findProfile_(ctx, sel) {
  var hits = ctx.rows.filter(function (r) {
    return sel.email ? r.emails.indexOf(sel.email) !== -1 : r.id === sel.id;
  });
  if (!hits.length) return null;
  var p = { ids: [], names: {}, officialName: properName_(hits[0].official), instructor: false, affiliate: false, hsProvider: false };
  hits.forEach(function (r) {
    if (p.ids.indexOf(r.id) === -1) p.ids.push(r.id);
    // v4.4 CHANGE (C): the names this partner "owns" = official name + every affiliate name +
    // every alias. buildPayload_ uses this list to claim Sales_Log rows that have no Affiliate ID.
    // v4.3 used only [official name, whole column D as one string], so aliases never matched.
    [r.official].concat(r.affiliateNames, r.aliases).forEach(function (n) { var k = key_(n); if (k) p.names[k] = true; });
    p.instructor = p.instructor || r.instructor;
    p.affiliate = p.affiliate || r.affiliate;
    p.hsProvider = p.hsProvider || r.hsProvider;
  });
  p.isAdmin = false;   // v4.2: admin comes only from CONFIG.ADMIN_EMAILS (see verifyPinAndFetchData)
  return p;
}

// ──────────────────────────────────────────────────────────────────────────
// EARNINGS
// Sales_Log      : A tx  B quarter  C program  D partner input  E official name
//                  F affiliate $  G instructor $  H net per contributor  I affiliate ID (new)
// HS_Content_Log : A log ID  B quarter  C collection  D names  E IDs  F total $  G net per contributor
//                  H platform views  I watch time minutes (new)
// ──────────────────────────────────────────────────────────────────────────
function buildPayload_(ctx, profile, includeAdmin) {
  var idSet = {};
  profile.ids.forEach(function (id) { idSet[id] = true; });

  var unmappedPrograms = {}, salesDupes = {}, seenTx = {};
  var pools = {}, affSummary = {}, instSummary = {}, hsSummary = {};
  var totAff = 0, totInst = 0, totHs = 0, totViews = 0, totWatch = 0;
  var affQ = {}, hsQ = {};

  // ── Sales_Log
  var s = ctx.sales;
  for (var j = 1; j < s.length; j++) {
    var row = s[j];
    var rawQ = String(row[1]).trim(), prog = String(row[2]).trim();
    if (!rawQ || !prog || prog.toLowerCase().indexOf('donation') !== -1) continue;
    var qtr = normaliseQuarter_(rawQ);
    var tx = String(row[0]).trim();
    var isSplitClone = /-AFFSPLIT$/i.test(tx);

    if (includeAdmin && tx && !isSplitClone) {
      var tk = qtr + '|' + tx;
      if (seenTx[tk]) salesDupes[qtr] = (salesDupes[qtr] || 0) + 1; else seenTx[tk] = true;
    }

    var pk = qtr + '\u0001' + prog;
    if (!pools[pk]) pools[pk] = { quarter: qtr, program: prog, pool: 0, count: 0 };
    pools[pk].pool += num_(row[6]);
    if (!isSplitClone) pools[pk].count++;
    if (!ctx.mapping[key_(prog)]) unmappedPrograms[prog] = true;

    if (profile.affiliate) {
      var affId = String(row[8] == null ? '' : row[8]).trim().toUpperCase();
      // Which Sales_Log rows are this partner's commissions:
      //   • column I (Affiliate ID) filled  -> match on the ID only
      //   • column I empty                  -> match if column E (official name) or column D
      //     (partner input) equals ANY name in profile.names (official, every affiliate name,
      //     every alias: v4.4 CHANGE (C), see findProfile_)
      //   • CONFIG.REQUIRE_AFFILIATE_ID = true (v4.2) -> rows with no ID are never matched by name
      var mine = affId ? !!idSet[affId]
        : (!CONFIG.REQUIRE_AFFILIATE_ID && (profile.names[key_(row[4])] || profile.names[key_(row[3])]));
      if (mine) {
        var a = num_(row[5]);
        if (!affSummary[pk]) affSummary[pk] = { quarter: qtr, program: prog, earnings: 0, count: 0 };
        affSummary[pk].earnings += a;
        affSummary[pk].count++;
        totAff += a;
        affQ[qtr] = true;
      }
    }
  }

  // ── Instructor share of each program's pool
  if (profile.instructor) {
    Object.keys(pools).forEach(function (pk2) {
      var P = pools[pk2];
      var m = ctx.mapping[key_(P.program)];
      if (!m) return;
      var people = m.ids.length + m.unresolved.length;
      if (!people) return;
      var mineCount = m.ids.filter(function (id) { return idSet[id]; }).length;
      if (!mineCount) return;
      var share = P.pool * mineCount / people;
      instSummary[pk2] = { quarter: P.quarter, program: P.program, earnings: share, count: P.count };
      totInst += share;
    });
  }

  // ── HS_Content_Log
  var unknownHsIds = {}, hsDupes = {}, seenHs = {};
  var c = ctx.hs;
  for (var k = 1; k < c.length; k++) {
    var r = c[k];
    var rq = String(r[1]).trim();
    if (!rq) continue;
    var hq = normaliseQuarter_(rq);
    var coll = String(r[2]).trim();

    if (includeAdmin) {
      var hk = hq + '|' + key_(coll) + '|' + num_(r[5]).toFixed(4) + '|' + num_(r[7]);
      if (seenHs[hk]) hsDupes[hq] = (hsDupes[hq] || 0) + 1; else seenHs[hk] = true;
    }

    var ids = String(r[4]).split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(String);
    if (includeAdmin) ids.forEach(function (id) { if (!ctx.knownIds[id]) unknownHsIds[id] = true; });
    if (!ids.length && String(r[3]).trim()) ids = resolveList_(ctx, r[3]).ids; // older rows with names but no IDs

    if (!profile.hsProvider) continue;
    var mineN = ids.filter(function (id) { return idSet[id]; }).length;
    if (!mineN) continue;

    var contributors = Math.max(ids.length, 1);
    var net = (r[6] !== '' && r[6] != null) ? num_(r[6]) : num_(r[5]) / contributors;
    var earn = net * mineN;
    var views = num_(r[7]), watch = num_(r[8]);
    var key = hq + '\u0001' + coll;
    if (!hsSummary[key]) hsSummary[key] = { quarter: hq, collection: coll, earnings: 0, views: 0, watchMinutes: 0 };
    hsSummary[key].earnings += earn;
    hsSummary[key].views += views;
    hsSummary[key].watchMinutes += watch;
    totHs += earn; totViews += views; totWatch += watch;
    hsQ[hq] = true;
  }

  var payload = {
    name: profile.officialName,
    isAdmin: !!includeAdmin,
    summary: {
      instructorTotal: totInst,
      affiliateTotal: totAff,
      hsTotal: totHs,
      viewsTotal: totViews,
      watchMinutesTotal: totWatch,
      combinedGrandTotal: totInst + totAff + totHs,
      affiliateCoverage: buildCoverageString_(Object.keys(affQ).sort()),
      hsCoverage: buildCoverageString_(Object.keys(hsQ).sort())
    },
    instructorSales: values__(instSummary),
    affiliateSales: values__(affSummary),
    streamingContent: values__(hsSummary)
  };

  // Admin-only details never leave the server for ordinary partners.
  if (includeAdmin) {
    payload.partnerId = profile.ids.join(', ');
    payload.adminWarnings = {
      mappingSheetMissing: !ctx.mappingSheetFound,
      unknownHsIds: Object.keys(unknownHsIds),
      unmappedPrograms: Object.keys(unmappedPrograms).sort(),
      unresolvedMappingNames: Object.keys(ctx.unresolvedMappingNames).sort(),
      duplicateHsRows: hsDupes,
      duplicateSalesRows: salesDupes,
      sharedEmails: sharedEmails_(ctx),
      ambiguousNames: ctx.ambiguousNames,
      unresolvedRestricted: restrictedIds_(ctx).unresolved,
      duplicateMappings: Object.keys(ctx.duplicateMappings).map(function (k) { return ctx.duplicateMappings[k].join('  |  '); }),   // v4.6 CHANGE
      strictAffiliateIds: !!CONFIG.REQUIRE_AFFILIATE_ID,
      masterEmailChanges: masterEmailChanges_(ctx),
      security: securitySummary_()
    };
  }
  return payload;
}

// Names display in proper case, like the sheet PROPER() function, but deliberate capitals are kept:
// "kwame ASANTE" -> "Kwame Asante", "acmecorp" -> "Acmecorp"; "McDonald", "PayPal", "eBay" unchanged.
var PROPER_ACRONYMS_ = ['MD', 'DO', 'ND', 'RN', 'LLC', 'INC', 'LTD', 'II', 'III', 'IV', 'PT', 'USA', 'UK', 'AI', 'DJ', 'TV', 'NDE', 'PHD', 'CEO'];
var PROPER_LOWER_ = ['and', 'of', 'the', 'de', 'del', 'della', 'van', 'der', 'von', 'la', 'le', 'du', 'da', 'dos', 'das', 'y', 'e'];
function properName_(name) {
  var s = String(name == null ? '' : name);
  var seenWord = false;
  return s.split(/(\s+)/).map(function (w) {
    if (/^\s*$/.test(w)) return w;
    var first = !seenWord; seenWord = true;
    var letters = w.replace(/[^A-Za-z\u00C0-\u024F]/g, '');
    if (!letters) return w;
    var allLower = letters === letters.toLowerCase(), allUpper = letters === letters.toUpperCase();
    var capsTypo = /^[A-Z]{2}[a-z]{2,}$/.test(letters);
    if (!allLower && !allUpper && !capsTypo) return w;
    if (allUpper && PROPER_ACRONYMS_.indexOf(letters) !== -1) return w;
    var lw = w.toLowerCase();
    if (!first && PROPER_LOWER_.indexOf(lw) !== -1) return lw;
    return lw.split('-').map(function (part) {
      return part.replace(/^([^A-Za-z\u00C0-\u024F]*)([A-Za-z\u00C0-\u024F])/, function (m, pre, ch) { return pre + ch.toUpperCase(); })
                 .replace(/^([a-z\u00C0-\u024F])'([a-z])/i, function (m, a, b) { return a.toUpperCase() + "'" + b.toUpperCase(); });
    }).join('-');
  }).join('');
}

function values__(obj) { return Object.keys(obj).map(function (k) { return obj[k]; }); }
function num_(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

function sharedEmails_(ctx) {
  var seen = {}, out = [];
  ctx.rows.forEach(function (r) { r.emails.forEach(function (e) { (seen[e] = seen[e] || []).push(r.id); }); });
  Object.keys(seen).forEach(function (e) { if (seen[e].length > 1) out.push(maskEmail_(e) + ' → ' + seen[e].join(' + ')); });
  return out;
}

// ──────────────────────────────────────────────────────────────────────────
// ACCOUNT-TAKEOVER TRIPWIRE
// Anyone with edit access to the Sheet could change a partner's email to their own and log in
// as them. A fingerprint of every ID's email list is stored in Script Properties; the admin
// banner lists any ID whose emails changed since the admin last acknowledged them.
// ──────────────────────────────────────────────────────────────────────────
var SNAP_PREFIX_ = 'MASTER_EMAIL_SNAP_';

function masterFingerprints_(ctx) {
  var fp = {};
  ctx.rows.forEach(function (r) { fp[r.id] = hash_(r.emails.slice().sort().join(',')).slice(0, 10); });
  return fp;
}

function readSnapshot_() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var snap = null;
  Object.keys(props).forEach(function (k) {
    if (k.indexOf(SNAP_PREFIX_) === 0) { snap = snap || {}; var part = JSON.parse(props[k]); for (var id in part) snap[id] = part[id]; }
  });
  return snap;
}

function writeSnapshot_(fp) {
  var sp = PropertiesService.getScriptProperties();
  Object.keys(sp.getProperties()).forEach(function (k) { if (k.indexOf(SNAP_PREFIX_) === 0) sp.deleteProperty(k); });
  var ids = Object.keys(fp), chunk = {}, n = 0, part = 0;
  ids.forEach(function (id, i) {
    chunk[id] = fp[id]; n++;
    if (n === 300 || i === ids.length - 1) { sp.setProperty(SNAP_PREFIX_ + (part++), JSON.stringify(chunk)); chunk = {}; n = 0; }
  });
}

function masterEmailChanges_(ctx) {
  var fp = masterFingerprints_(ctx);
  var snap = readSnapshot_();
  if (!snap) { writeSnapshot_(fp); return []; } // first run: baseline
  var out = [];
  Object.keys(fp).forEach(function (id) {
    if (!snap[id]) out.push(id + ' (new row)');
    else if (snap[id] !== fp[id]) out.push(id + ' (email changed)');
  });
  Object.keys(snap).forEach(function (id) { if (!fp[id]) out.push(id + ' (removed)'); });
  return out;
}

// v4.2: hourly check, run by a time-driven trigger (Portal Admin > Turn on hourly security check).
// It never changes data. It emails CONFIG.ADMIN_EMAILS once per new set of unapproved email changes.
// Public so the trigger can call it; a browser calling it only causes (rate-limited) work.
function securityCheckHourly() {
  var cache = CacheService.getScriptCache();
  if (cache.get('SECCHK_RAN')) return;
  cache.put('SECCHK_RAN', '1', 300);
  var changes = masterEmailChanges_(loadMaster_());
  var sp = PropertiesService.getScriptProperties();
  if (!changes.length) { sp.deleteProperty('SECCHK_ALERTED'); return; }
  var sig = hash_(changes.join('|')).slice(0, 16);
  if (sp.getProperty('SECCHK_ALERTED') === sig) return;
  sp.setProperty('SECCHK_ALERTED', sig);
  logSecurity_('TRIPWIRE_ALERT', '', changes.slice(0, 20).join('; '));
  if (!CONFIG.ALERT_ADMIN_BY_EMAIL) return;
  var to = (CONFIG.ADMIN_EMAILS || []).join(',');
  if (to) MailApp.sendEmail({ to: to, subject: '[Partner Portal security] Login emails changed in Affiliates_Master',
    body: 'These Affiliates_Master IDs have login emails that changed since you last approved them:\n\n' +
      changes.slice(0, 50).join('\n') + '\n\nIf you did not make or approve these changes, someone with edit access to the Sheet ' +
      'may be trying to log in as a partner. Check File > Version history, then approve in the portal admin banner.' });
}

function acknowledgeMasterChanges(sessionToken) {
  var sess = getSession_(sessionToken);
  if (!sess || !sess.admin) return { success: false, message: 'Your session has expired. Please log in again.' };
  writeSnapshot_(masterFingerprints_(loadMaster_()));
  logSecurity_('ADMIN_ACK_EMAIL_CHANGES', sess.email, '');
  return { success: true };
}

// ──────────────────────────────────────────────────────────────────────────
// SECURITY HELPERS
// ──────────────────────────────────────────────────────────────────────────
function cleanEmail_(v) {
  var e = String(v == null ? '' : v).trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}$/i.test(e)) return '';
  return e;
}

function hash_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function pepper_() {
  var sp = PropertiesService.getScriptProperties();
  var p = sp.getProperty('PIN_PEPPER');
  if (!p) { p = Utilities.getUuid() + Utilities.getUuid(); sp.setProperty('PIN_PEPPER', p); }
  return p;
}

// v4.2: keyed hash for anything derived from an email (log fingerprints, state keys),
// so a leaked log cannot be reversed by hashing a list of guessed emails.
function keyedHash_(s) { return hash_(pepper_() + '|k|' + String(s)); }

// Codes are stored only as a keyed hash, so nobody reading Script Properties/Cache sees a usable code.
function pinDigest_(email, pin) { return hash_(pepper_() + '|' + email + '|' + pin); }

// UUIDs come from a cryptographic random source; Math.random() is not one.
function securePin_() {
  var hex = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  return String(parseInt(hex, 16) % 1000000 + 1000000).slice(1);
}

function safeEquals_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function incr_(cache, key, ttl) {
  var n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), ttl);
  return n;
}

function hourBucket_() { return Math.floor(Date.now() / 3600000); }
function tenMinBucket_() { return Math.floor(Date.now() / 600000); }

function getSession_(token) {
  if (!token || String(token).length < 40 || String(token).length > 200) return null;
  var raw = CacheService.getScriptCache().get('SESS_' + hash_(String(token)));
  if (!raw) return null;
  var sess = JSON.parse(raw);
  // v4.2: an admin removed from CONFIG.ADMIN_EMAILS loses admin at once, not when the session expires.
  if (sess.admin && !isStaffAdmin_(sess.email)) sess.admin = false;
  return sess;
}

function maskEmail_(e) {
  var m = String(e).split('@');
  if (m.length !== 2) return '***';
  return m[0].slice(0, 2) + '***@' + m[1];
}

function logSecurity_(event, email, detail) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(CONFIG.SECURITY_LOG_SHEET);
    if (!sh) {
      sh = ss.insertSheet(CONFIG.SECURITY_LOG_SHEET);
      sh.appendRow(['Time (UTC)', 'Event', 'Email (masked)', 'Email fingerprint', 'Detail']);
      sh.setFrozenRows(1);
    }
    sh.appendRow([new Date(), event, email ? "'" + maskEmail_(email) : '', email ? keyedHash_(email).slice(0, 12) : '', "'" + String(detail || '').slice(0, 300)]);
    var extra = sh.getLastRow() - 1 - CONFIG.SECURITY_LOG_MAX_ROWS;
    if (extra > 200) sh.deleteRows(2, extra);
  } catch (e) { /* logging must never block a login */ }
}

function securitySummary_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SECURITY_LOG_SHEET);
  var out = { fails24h: 0, lockouts24h: 0, breakers24h: 0, unknownEmail24h: 0 };
  if (!sh || sh.getLastRow() < 2) return out;
  var n = Math.min(sh.getLastRow() - 1, 2000);
  var rows = sh.getRange(sh.getLastRow() - n + 1, 1, n, 2).getValues();
  var since = Date.now() - 86400000;
  rows.forEach(function (r) {
    if (!(r[0] instanceof Date) || r[0].getTime() < since) return;
    if (r[1] === 'LOGIN_FAIL') out.fails24h++;
    else if (r[1] === 'LOCKOUT') out.lockouts24h++;
    else if (/BREAKER/.test(r[1])) out.breakers24h++;
    else if (r[1] === 'PIN_REQUEST_UNKNOWN') out.unknownEmail24h++;
  });
  return out;
}

// v4.2: alerts go ONLY to CONFIG.ADMIN_EMAILS. Never to addresses read from the Sheet, because
// someone who rewrote a Sheet row would then receive the very alert meant to catch them.
// At most one email per alert type per hour.
function alertAdmin_(subject, body) {
  if (!CONFIG.ALERT_ADMIN_BY_EMAIL) return;
  var cache = CacheService.getScriptCache();
  var k = 'ALERT_' + hash_(subject).slice(0, 12);
  if (cache.get(k)) return;
  try {
    var to = (CONFIG.ADMIN_EMAILS || []).map(function (e) { return String(e).trim().toLowerCase(); })
      .filter(function (e, i, a) { return e && a.indexOf(e) === i; });
    if (!to.length) return;
    MailApp.sendEmail({ to: to.join(','), subject: '[Partner Portal security] ' + subject, body: body });
    cache.put(k, '1', 3600);
  } catch (e) { /* ignore */ }
}

// ──────────────────────────────────────────────────────────────────────────
// HELPERS (unchanged behaviour)
// ──────────────────────────────────────────────────────────────────────────
function normaliseQuarter_(raw) {
  var s = raw.toString().trim();
  if (s.match(/^\d{4}-Q\d$/i))   return s.toUpperCase();
  if (s.match(/^\d{4}\s+Q\d$/i)) return s.replace(/\s+/, '-').toUpperCase();
  if (s.match(/^\d{4}Q\d$/i))    return s.substring(0, 4) + "-" + s.substring(4).toUpperCase();
  if (s.match(/^Q\d\s+\d{4}$/i)) {
    var p = s.split(/\s+/);
    return p[1] + "-" + p[0].toUpperCase();
  }
  if (s.length >= 6 && s.indexOf('-') === -1)
    return s.substring(0, 4) + "-" + s.substring(4).toUpperCase();
  return s.toUpperCase();
}

function buildCoverageString_(sortedQuarters) {
  if (sortedQuarters.length === 0) return "N/A";
  if (sortedQuarters.length === 1) return sortedQuarters[0];
  return sortedQuarters[0] + " – " + sortedQuarters[sortedQuarters.length - 1];
}
