# Security Review Report: Partner Earnings Portal

**Target:** Partner Earnings Portal v4.1 (Code.gs, Index.html, AdminTools.gs, WatchTimeFill.gs, appsscript.json)
**Fixed in:** v4.2 (this package)
**System type:** Web app
**Review date:** 13 December 2026
**Reviewer:** Claude (AI-assisted). Findings need validation by a qualified security professional before you rely on them.
**Method:** Manual code review against OWASP Top 10:2025, threat modelling with STRIDE, Google's Apps Script documentation, and a mock test harness that replays the login flow (27 checks pass on v4.2; the v4.1 attack simulation is described in Finding 2).

---

## Executive summary

v4.1 already did many things right: codes are crypto-random, stored only as keyed hashes, single use and short-lived; everything from the Sheet is rendered with `textContent`, so there is no XSS path; and admin tools refuse to run from the anonymous web app. The review found three high-severity problems. First, every brute-force limit lived in CacheService, which holds at most about 1,000 items, so an anonymous visitor can flush it. Second, asking for a new code reset the per-code counter, which allowed about 440 wrong guesses a day with no lockout. Third, admin rights and security alerts were tied to a Sheet row that any Sheet editor can change. A fourth high-severity issue is a design fact: anyone who can edit the Sheet can also edit the bound script. That one cannot be fixed in code, only by controlling who can edit. v4.2 fixes everything else that code can fix. The remaining actions are configuration steps listed at the end.

---

## System persona

| Field | Value |
|---|---|
| System type | Web app (partner self-service earnings portal) |
| Stack | Google Apps Script, V8 runtime; HtmlService front end (vanilla JS); Google Sheets as the data store; CacheService, PropertiesService, LockService, MailApp |
| Licensing | Proprietary code on Google's SaaS platform (no third-party libraries; Google Fonts CSS loaded from fonts.googleapis.com) |
| Deployment | Script bound to the earnings Sheet; web app runs as the deploying account (`USER_DEPLOYING`), open to anyone without sign-in (`ANYONE_ANONYMOUS`) |
| Authentication | Email one-time code (6 digits, 10-minute life) then a random session token held in page memory; admin by allow-list |
| Data | Partner names, email addresses, quarterly commission and royalty amounts (personal and financial data) |
| Compliance | Not confirmed. Partners are international, so data-protection law of partners' countries (for example GDPR for EU residents) may apply; confirm with the organisation |
| Existing controls | Rate limits, lockout, circuit breakers, Security_Log tab, email-change tripwire, backups before admin changes, formula-injection guard on imports, minimal OAuth scopes |

No CVE applies: Apps Script is a managed Google platform with no versioned component to patch, and the project uses no third-party libraries. Findings are therefore classified by CWE and OWASP Top 10:2025 category. Severity bands are estimates (no CVSS score has been verified); treat them as relative priority.

---

## Findings summary

| # | Finding | Severity | Fixed in v4.2 |
|---|---|---|---|
| 1 | Brute-force counters and lockouts held in an evictable cache | High | Yes |
| 2 | New code resets the guess counter, so lockout never triggers | High | Yes |
| 3 | Admin rights and security alerts taken from an editable Sheet row | High | Yes |
| 4 | Sheet editors can edit the bound script (trust boundary) | High | Partly (documented, needs configuration) |
| 5 | Formula injection: rewrites re-activate stored text, sanitizer gap | Medium | Yes |
| 6 | Anyone can shut the portal for everyone with junk requests | Medium | Yes |
| 7 | Email-change tripwire only visible when the admin logs in | Medium | Yes (hourly email alert) |
| 8 | Name-based matching can show one partner another's commissions | Medium | Yes (warning + strict mode) |
| 9 | Registered emails can be told apart by response time and messages | Low | Yes (reduced) |
| 10 | Unkeyed email hashes in Security_Log | Low | Yes |
| 11 | Removed admin keeps admin rights until the session expires | Low | Yes |
| 12 | Logout leaves totals in the hidden page | Low | Yes |
| 13 | Watch-time tool accepts any typed tab name, then offers to delete it | Low | Yes |
| 14 | Anonymous requests re-read the whole Affiliates_Master tab | Low | Yes (5-minute cache) |
| 15 | Hygiene items (account 2SV, hard-coded admin email, backups, fonts, embedding) | Info | Guidance |

---

## Detailed findings

### Finding 1: Brute-force counters and lockouts held in an evictable cache
- **ID:** CWE-307 (Improper Restriction of Excessive Authentication Attempts); OWASP A07:2025 Authentication Failures
- **Component:** `requestLoginPin`, `verifyPinAndFetchData` (Code.gs)
- **Severity:** High (estimated)
- **Description:** The code digest, try counter (`TRY_`), burn counter (`BURN_`) and lockout (`LOCK_`) were all stored in CacheService. Google's documentation says cached data is not guaranteed to persist until expiry, and that the cache keeps only the 900 items farthest from expiry once more than 1,000 are written. Every code request for an unregistered address writes two cache items, so a few hundred anonymous requests push out the counters for real accounts.
- **Attack scenario (non-weaponised):** An attacker who knows a partner's email alternates guesses with floods of junk requests, so the guess counter and lockout keep disappearing.
- **Fix (v4.2):** All security-critical state for registered emails now lives in one small PropertiesService record per email (`AUTH_<keyed hash>`), which cannot be evicted. Records are deleted as soon as they hold nothing useful, so storage stays well inside the 500 KB property limit. The cache now only holds courtesy rate limits, sessions and a global counter, where eviction costs availability, not security.

### Finding 2: New code resets the guess counter, so lockout never triggers
- **ID:** CWE-307; OWASP A07:2025
- **Component:** `requestLoginPin` set `TRY_` back to 0 on every new code; lockout only counted codes that reached 5 wrong guesses
- **Severity:** High (estimated)
- **Description:** Guessing 4 times, then asking for a new code, never "burned" a code, so the lockout never fired. The mock harness replayed this against v4.1: **480 wrong guesses in 24 cycles of about 65 minutes (roughly 440 a day), zero lockouts, zero admin alerts.** Against a 1-in-a-million code that is about a 16% chance of success per targeted account per year, and higher with several accounts.
- **Fix (v4.2):** Wrong guesses are counted per email over a rolling 24 hours, independent of how many codes are issued. 10 wrong guesses in 24 hours lock the address for 6 hours; because the 24-hour list persists, guessing stays near 10 a day (about 0.4% a year). Each code still dies after 5 wrong tries. The harness confirms the lockout holds even when the whole cache is wiped before every guess.

### Finding 3: Admin rights and security alerts taken from an editable Sheet row
- **ID:** CWE-269 (Improper Privilege Management); OWASP A01:2025 Broken Access Control
- **Component:** `CONFIG.ADMIN_IDS` + `findProfile_`, `alertAdmin_`, `acknowledgeMasterChanges`
- **Severity:** High (estimated; requires Sheet edit access)
- **Description:** Admin was granted to whoever's email sat on the PT-263 row. A Sheet editor could put their own email there, log in as admin, see every partner's earnings through "view as", and then click "I made / approved these changes", which cleared the very tripwire meant to catch them. Lockout and breaker alerts were also sent to the emails on that row, so the attacker would receive them instead of the real admin.
- **Fix (v4.2):** Admin comes only from `CONFIG.ADMIN_EMAILS` in the script. Alerts go only to that list. Admin sessions are re-checked against the list on every admin call.

### Finding 4: Sheet editors can edit the bound script (trust boundary)
- **ID:** CWE-284 (Improper Access Control); OWASP A01:2025 and A06:2025 Insecure Design
- **Component:** Project structure (container-bound script)
- **Severity:** High (estimated)
- **Description:** Google's collaboration guide states that container-bound scripts use the same editor list as their container, so edit access to the Sheet means edit access to the code. The v4.1 comment said admin emails were "kept in the script, not in the Sheet, so someone who can only edit the Sheet cannot make themselves admin". That assumption is false. An editor can change `ADMIN_EMAILS`, or plant code in a menu function that runs with the authority of whoever next clicks it.
- **Fix:** Code cannot fully fix this. v4.2 corrects the comment and states the trust boundary. Required configuration:
  1. Treat every Sheet editor as a portal admin. Give the affiliate and partnership managers **Viewer** or **Commenter** access unless they truly need to edit.
  2. For a stronger split, move the web app into a separate standalone Apps Script project that opens the Sheet by ID and contains only the portal code, and keep the admin tools bound to the Sheet. Trade-off: the standalone project needs the broader `spreadsheets` scope instead of `spreadsheets.currentonly`.
  3. Turn on the hourly tripwire (Finding 7) and check Sheet version history when it fires.

### Finding 5: Formula injection
- **ID:** CWE-1236 (Improper Neutralization of Formula Elements in a CSV File); OWASP A05:2025 Injection
- **Component:** `writeAll_`, `formulasToValues_`, `repairAccents_`, `retireId_`, `sanitizeRow_`, watch-time writers
- **Severity:** Medium (estimated)
- **Description:** Imports correctly prefixed risky text with an apostrophe, but several admin tools read a range with `getValues()` and wrote it straight back with `setValues()`. A cell holding the text `'=X` reads back as `=X`, so a rewrite can turn stored text into a live formula. Some of these strings, such as campaign names and partner-entered names, come from outside the organisation. The sanitizer also let anything starting with `-` plus a digit through, so text like `-1+HYPERLINK(...)` passed. Community reports disagree on exactly how `setValues` treats such strings today, so v4.2 neutralises them at every write.
- **Fix (v4.2):** One `safeCell_` function is applied to every write in AdminTools.gs and WatchTimeFill.gs. It prefixes text starting with `= + - @`, tab or carriage return, and leaves plain numbers alone. Unit-tested in the harness.
- **Related, out of scope:** openpyxl treats any string starting with `=` as a formula, so `commission_processor.py` should apply the same prefix rule before it writes the master file. That script was not reviewed.

### Finding 6: Anyone can shut the portal for everyone
- **ID:** CWE-400 (Uncontrolled Resource Consumption); OWASP A06:2025
- **Component:** global wrong-code breaker (`G_FAIL_`)
- **Severity:** Medium (estimated)
- **Description:** Every failed verification counted toward the portal-wide breaker, including those for made-up emails with no live code. About 100 junk calls in 10 minutes closed the portal for all partners.
- **Fix (v4.2):** Only wrong guesses against a live code count globally. The harness confirms 300 junk calls leave the portal working. The email breaker counter moved to PropertiesService and is checked the same way for every address.

### Finding 7: Tripwire only visible when the admin logs in
- **ID:** OWASP A09:2025 Logging & Alerting Failures (CWE-778)
- **Severity:** Medium (estimated)
- **Description:** Email-change detection ran only while building the admin dashboard. A change made and reverted between admin logins was never seen.
- **Fix (v4.2):** `securityCheckHourly` runs from a time-driven trigger (menu: *Turn on hourly security check*). It emails `CONFIG.ADMIN_EMAILS` once per new set of unapproved changes and writes a `TRIPWIRE_ALERT` row to Security_Log. It never changes data and is rate-limited if a browser calls it.

### Finding 8: Cross-partner disclosure through name matching
- **ID:** CWE-639 (Authorization Bypass Through User-Controlled Key); OWASP A01:2025
- **Severity:** Medium (estimated)
- **Description:** When Sales_Log column I (Affiliate ID) is empty, commissions match on normalised names. Two partners whose names or aliases normalise to the same key (for example two "John Smith" rows) would each see the other's commissions. v4.1 warned only about duplicate official names.
- **Fix (v4.2):** The admin banner now lists every shared name or alias with both IDs. A new setting, `REQUIRE_AFFILIATE_ID`, turns off name matching entirely. Run Portal Admin > 4 to fill column I, clear the banner, then set it to `true`.

### Finding 9: Account enumeration side channels
- **ID:** CWE-204 / CWE-208 (Observable Response / Timing Discrepancy); OWASP A07:2025
- **Severity:** Low (estimated)
- **Description:** The wording was identical, but registered addresses took longer (an email is sent), saw a different message when locked, and only they could see the "portal is busy" message.
- **Fix (v4.2):** Every code request is padded to at least 1.8 seconds plus random jitter. Locked accounts get the normal on-screen reply, and the real owner receives one email explaining the pause. The busy check runs identically for every address. Residual risk: an unusually slow email send can still exceed the padding.

### Finding 10: Unkeyed email hashes in Security_Log
- **ID:** CWE-328 (Use of Weak Hash) in context
- **Severity:** Low. **Fix:** fingerprints now use the secret pepper, so a copied log cannot be matched against a list of guessed emails.

### Finding 11: Stale admin session
- **ID:** CWE-613 (Insufficient Session Expiration)
- **Severity:** Low. **Fix:** `getSession_` drops admin rights at once if the email is no longer in `CONFIG.ADMIN_EMAILS`.

### Finding 12: Logout leaves figures in the hidden page
- **ID:** CWE-200 (Exposure of Sensitive Information)
- **Severity:** Low. **Fix:** logout blanks totals, coverage, name, ID badge and admin panels, not just the tables. Idle listeners are attached once.

### Finding 13: Watch-time tool accepts any typed tab name
- **ID:** CWE-20 (Improper Input Validation)
- **Severity:** Low (integrity). **Fix:** only a tab from the detected list can be chosen, and so only that tab can later be deleted.

### Finding 14: Anonymous requests re-read Affiliates_Master
- **ID:** CWE-400
- **Severity:** Low. **Fix:** the registered-email set is cached for 5 minutes as short keyed hashes.

### Finding 15: Hygiene items
- **Deploying and admin Google accounts:** whoever deploys the web app owns all of its authority. Put it under a dedicated organisational account with 2-Step Verification, not a personal Gmail. Partners also see the deploying account as the sender of code emails.
- **Hard-coded admin email:** keep real addresses out of any copy of the code you publish. The v4.2 package ships with `admin@example.com`.
- **Hidden "Backup ..." tabs:** they hold full copies of earnings data and are visible to everyone with Sheet access. Delete ones older than one quarter.
- **Embedding:** if the portal is embedded on the website, `ALLOW_FRAMING` must be `true`, which lets any site frame it. Linking out to the portal is safer than embedding.
- **Google Fonts:** loaded from fonts.googleapis.com. This is low risk, but it does send visitors' IP addresses to Google; self-hosting is not possible in HtmlService without inlining.
- **Code randomness:** `Utilities.getUuid()` is assumed to be cryptographically random. That is likely but not documented by Google. Verify, or accept the risk.
- **Targeted nuisance (residual):** anyone who knows a partner's email can trigger up to 5 code emails an hour and a 6-hour lock. This is inherent to email-code login without CAPTCHA, which Apps Script cannot add natively.

---

## What v4.1 already did well
Keyed code digests with constant-time comparison; single-use, 10-minute codes; 244-bit session tokens kept in page memory only; `textContent` rendering everywhere (no XSS); private `_` functions; the `getUi()` guard on admin tools; minimal OAuth scopes; backups and archives before every admin change; formula-safe imports; masked emails in logs.

---

## Deploying v4.2 (roll back = redeploy the v4.1 version)

1. In the Apps Script editor, replace the contents of **Code.gs**, **Index** (the HTML file must stay named `Index`), **AdminTools.gs** and **WatchTimeFill.gs** with the v4.2 files.
2. Set `CONFIG.ADMIN_EMAILS` to the real admin address(es).
3. Project Settings > tick *Show "appsscript.json"*, then paste the v4.2 manifest. It adds one scope, `script.scriptapp`, which the hourly trigger needs.
4. Deploy > Manage deployments > edit the existing deployment > Version: *New version*. The URL stays the same, and v4.1 stays in the version list for rollback.
5. Reload the Sheet and run **Portal Admin > Turn on hourly security check** (approve the new permission).
6. Review the Sheet's sharing list (Finding 4). Turn on 2-Step Verification on the deploying and admin accounts.
7. Run **Portal Admin > 4**, clear the shared-name banner, then set `REQUIRE_AFFILIATE_ID: true` and deploy a new version.
8. Anyone holding a v4.1 code at the moment of switch-over just requests a new one; v4.1 cache entries are ignored.

## Sources
- Google, *Collaborate with other developers* (container-bound scripts share the container's editor list): https://developers.google.com/apps-script/guides/collaborating
- Google, *Class CacheService* and *Class Cache* (no persistence guarantee; 1,000-item cap): https://developers.google.com/apps-script/reference/cache/cache-service, https://developers.google.com/apps-script/reference/cache/cache
- Google, *HTML Service: Communicate with Server Functions* (functions ending in `_` cannot be called by `google.script.run`): https://developers.google.com/apps-script/guides/html/communication
- Google, *Quotas for Google Services* (Properties read/write 50,000 a day; 500 KB per store; 9 KB per value): https://developers.google.com/apps-script/guides/services/quotas
- OWASP Top 10:2025: https://owasp.org/Top10/2025/0x00_2025-Introduction/
- openpyxl formula convention (strings starting with `=`): https://groups.google.com/g/openpyxl-users/c/Cv1FrXdOYXM
