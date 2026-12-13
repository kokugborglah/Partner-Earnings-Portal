# Partner Earnings Portal

A self-service portal where a nonprofit's partners (course instructors, affiliates and streaming-content providers) check their own quarterly commissions and royalties. It is built on Google Apps Script with Google Sheets as the data store, and it serves about 1,000 partner records with no passwords: partners sign in with a one-time code sent to their registered email.

This repository is published as a security case study. The organisation, its partners, its branding and every real identifier have been replaced with placeholders (`Example Nonprofit`, `PT-` IDs, `example.com` addresses).

## What it does

- **Sign-in by emailed code:** 6-digit code, 10-minute life, single use, stored only as a keyed hash; a random session token kept in page memory only.
- **Instructor earnings:** each program's instructor pool divided among its mapped instructors, by quarter.
- **Affiliate commissions:** matched on affiliate ID, with name matching as a fallback that can be switched off.
- **Streaming royalties:** per collection, with views and watch time.
- **Restricted partners:** a list kept in the script (not the Sheet) of partners who are told to contact a named staff member instead of seeing figures; their data never leaves the server.
- **Admin view:** "view the portal as a partner", data-quality and security alerts, and a tripwire that flags changed login emails.
- **Sheet tools (admin menu):** quarter imports that only ever add rows, duplicate clean-up, ID retirement, merging a partner listed on two rows, filling instructor IDs from names, accent repair and watch-time loading, each with a backup tab first.
- **Data checks in the admin banner:** names or aliases shared by two IDs, programs listed twice in the mapping, unmapped programs, unknown IDs and duplicate log rows.

## Files

| File | Role |
|---|---|
| `src/Code.gs` | Server: sign-in, durable login state, sessions, earnings calculation, alerts, security log |
| `src/Index.html` | Partner and admin single-page app (all data rendered with `textContent`) |
| `src/AdminTools.gs` | Sheet menu tools, formula-injection guard on every write |
| `src/WatchTimeFill.gs` | Watch-time loaders for the streaming log |
| `src/appsscript.json` | Manifest: four narrow OAuth scopes, web app runs as the deployer, open without sign-in |
| `tests/login_tests.js` | Node harness that mocks Apps Script and replays the attacks from the review (27 checks) |
| `tools/scan_for_personal_data.py` | Pre-publish scan for real emails, IDs, logos and a private term list |

## Architecture

```
Browser (Index.html)
     |  google.script.run (HTTPS, anonymous)
     v
Apps Script web app (Code.gs), runs as the deploying account
  - public: requestLoginPin, verifyPinAndFetchData, viewAsPartner,
            acknowledgeMasterChanges, endSession, securityCheckHourly
  - everything else ends in "_" and cannot be called from a browser
     |                         |                      |
PropertiesService        CacheService            Google Sheet (bound)
(login state, durable)   (rate limits, sessions) Affiliates_Master, Sales_Log,
                                                 HS_Content_Log, Program_Mapping, Security_Log
```

Trust boundary: the script is bound to the Sheet, and Google gives every Sheet editor edit rights to a bound script. Sheet editors are therefore treated as admins.

## Security

- [Security review](docs/SECURITY_REVIEW.md): 15 findings (4 High, 4 Medium, 6 Low, 1 Informational) against OWASP Top 10:2025, each with its fix, and the deployment and rollback steps.
- Headline fixes in v4.2: login counters moved out of an evictable cache, a 24-hour guess limit that a new code cannot reset, admin rights and alert routing removed from editable Sheet rows, an hourly tripwire email, and formula-injection neutralising on every Sheet write.
- Run the tests: `node tests/login_tests.js .` (Node 18 or later; no dependencies).

Found a problem? See [SECURITY.md](SECURITY.md).

## Author

Dennis Gborglah, MSc Digital Forensics and Cybersecurity candidate, GIMPA. [LinkedIn](https://linkedin.com/in/dennisgborglah)

Built as a volunteer project for a US-based nonprofit. Built and reviewed with the help of AI coding assistants; the author set the scope of the review, checked every finding against the code and approved every fix.
