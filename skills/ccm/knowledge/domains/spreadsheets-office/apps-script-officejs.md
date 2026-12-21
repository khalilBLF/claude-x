# Google Apps Script, Sheets API, Office.js and Office Scripts

> Read when: automating Google Sheets (Apps Script triggers, custom functions, web apps, Sheets API from a server) or Excel (Office.js add-ins, custom functions, Office Scripts), especially for speed, quotas, concurrency and deployment.

## Apps Script limits (consumer / Workspace, checked 2026-12)
| Limit | Consumer | Workspace |
|---|---|---|
| Script runtime per execution | 6 min | 6 min |
| Custom function runtime | 30 s | 30 s |
| Triggers total runtime per day | 90 min | 6 h |
| UrlFetch calls per day | 20,000 | 100,000 |
| UrlFetch response size | 50 MB | 50 MB |
| Properties value / store | 9 KB / 500 KB | 9 KB / 500 KB |
| Email recipients per day | 100 | 1,500 |
Limits change without notice: design for them, do not tune to the edge.

## Apps Script speed rules
- One read, compute, one write: `const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues(); ... sh.getRange(2, 8, out.length, 1).setValues(out);`. Each `getValue`/`setValue` is a round trip; a loop of 10,000 single-cell calls takes minutes.
- `getDisplayValues()` when you need what the user sees (formatted), `getValues()` for typed values (Dates arrive as JS `Date` in the script's time zone: set `appsscript.json` `timeZone` to the sheet's, e.g. `Africa/Algiers`).
- `SpreadsheetApp.flush()` only when later reads depend on pending writes.
- Avoid `appendRow` in loops (one call per row); build an array and `setValues` once.
- Caching: `CacheService` (up to 6 h) for UrlFetch results.

## Long jobs: chunk and continue
```js
function processBatch() {
  const start = Date.now(), props = PropertiesService.getScriptProperties();
  let i = Number(props.getProperty('cursor') || 0);
  const rows = getRows_();
  while (i < rows.length && Date.now() - start < 5 * 60 * 1000) { handle_(rows[i]); i++; }
  if (i < rows.length) { props.setProperty('cursor', String(i)); ScriptApp.newTrigger('processBatch').timeBased().after(60 * 1000).create(); }
  else { props.deleteProperty('cursor'); }
}
```
Delete one-off triggers after they fire (`ScriptApp.getProjectTriggers()`), or the 20-triggers-per-user-per-script cap fills up.

## Concurrency
- Triggers and web app calls can run in parallel: guard shared state with `LockService.getScriptLock().waitLock(30000)` (or `getDocumentLock`), release in `finally`.
- Form submissions (`onFormSubmit`) can arrive at the same time: lock before computing "next id" values.

## Triggers
- Simple triggers (`onOpen`, `onEdit`, `onSelectionChange`) run without authorisation: no services needing auth (no `UrlFetchApp`, `MailApp`, other files), 30 s limit, do not fire for changes made by scripts or API.
- Installable triggers run as the user who created them, with their quotas; time-driven, on edit, on change, on form submit. Document who owns them; when that user leaves, triggers stop.
- `onEdit(e)` must be fast and filter early (`if (e.range.getSheet().getName() !== 'Orders') return;`).

## Custom functions
- `function DZD(x) { ... }` usable as `=DZD(A2)`; must be deterministic and fast (30 s), cannot use services requiring auth; accept ranges (2D arrays) and return 2D arrays to avoid thousands of calls (one formula over a column instead of one per row).
- Results are cached by arguments; volatile data (time, remote prices) needs a refresh pattern (pass a dummy changing argument or use a trigger to write values).

## Web apps and security
- `doGet`/`doPost`; deployment settings "Execute as: me / user accessing" and "Who has access": a web app executing as the owner with access "Anyone" is a public endpoint with the owner's permissions: validate a shared secret or signed token and treat input as untrusted.
- Secrets in `PropertiesService.getScriptProperties()`, never in code; scripts shared with editors expose their source.
- OAuth scopes: set explicit `oauthScopes` in `appsscript.json` (`https://www.googleapis.com/auth/spreadsheets.currentonly` when possible) to avoid broad consent screens.

## Tooling
- `clasp` 3.4 (`@google/clasp`): `clasp login`, `clasp clone <scriptId>`, `clasp push`, `clasp deploy`; keep code in git; TypeScript with `@types/google-apps-script` compiled before push.
- V8 runtime (`"runtimeVersion": "V8"`): modern JS; migrate any remaining Rhino-runtime projects.
- Testing: move pure logic into functions testable with Node (Jest/Vitest) by injecting the Sheet-reading parts.

## Sheets API from servers
- Quotas: 300 read and 300 write requests per minute per project; 60 per minute per user per project; 180 s timeout; ~2 MB payload recommended; truncated exponential backoff on 429 (max backoff 32-64 s).
- Batch: `spreadsheets.values.batchGet` / `batchUpdate` with many ranges; `spreadsheets.batchUpdate` for formatting/structural requests in one call.
- `valueInputOption`: `RAW` for data (ids stay text), `USER_ENTERED` for formulas and dates typed like a user. `valueRenderOption`: `UNFORMATTED_VALUE` + `dateTimeRenderOption: SERIAL_NUMBER` for machine reads.
- gspread 6.2: `ws.update(values, range_name=None, raw=True, ...)` takes values first (6.0 swapped the argument order) and writes RAW by default, so formulas need `value_input_option="USER_ENTERED"` (or `raw=False`); `ws.batch_update([...])`; `ws.get_all_records(numericise_ignore=['all'])` keeps ids as text.
- Auth: service account with the spreadsheet shared to its email; scope `https://www.googleapis.com/auth/spreadsheets` (add Drive scope only to create/list files).
- Spreadsheet cap: 20 million cells (Sep 2026, all account types); wide empty columns count: delete unused columns/rows.

## Office.js add-ins (Excel)
- Requirement sets: ExcelApi 1.21 is the newest numbered set (Windows 365 from Version 2606, Mac 16.110.1; not on volume-licensed perpetual). Check before using features: `Office.context.requirements.isSetSupported('ExcelApi', '1.19')`, and declare the minimum in the manifest.
- Batching model: proxies queue commands; `await context.sync()` sends them. Load only needed properties (`range.load('values,address')`), never `load()` empty. No `context.sync()` inside loops: collect, sync once.
- Limits: Excel on the web 5 MB per request/response (`RequestPayloadSizeLimitExceeded`); reads up to 5,000,000 cells per range (`Range.values` may return `null` past it); split large writes into chunks with a sync each only when you hit the limit.
- Speed: `suspendApiCalculationUntilNextSync()` around bulk writes; `suspendScreenUpdatingUntilNextSync()` once, not in a loop; assign one 2D array to a block range; create tables over a written range instead of `rows.add` in loops; `untrack()` when creating thousands of proxies.
- Events: disable with `context.runtime.enableEvents = false` during bulk changes when your own handlers would cascade; re-enable in `finally`.
- Custom functions (JS) in a shared runtime with the task pane when they need shared state; streaming functions for live values; keep them pure and fast.
- Dev: `npx yo office` scaffold, `npm start` sideloads to desktop or web, `office-addin-debugging`, `office-addin-manifest validate manifest.xml`.
- Auth: Office SSO `OfficeRuntime.auth.getAccessToken()` then on-behalf-of flow on your server; validate tokens server-side.

## Office Scripts (Excel on the web)
- TypeScript scripts (`function main(workbook: ExcelScript.Workbook)`) synchronous API without explicit `sync`; but the same rule holds: read whole ranges with `getValues()` once, write with `setValues()` once.
- Callable from Power Automate (scheduled flows, triggers from forms or email); parameters and return values must be JSON-serialisable; runtime limits apply per run.
- Good for recurring tidy-up of workbooks in OneDrive/SharePoint without building an add-in.

## Choosing
| Need | Tool |
|---|---|
| In-sheet automation for a Google Sheets team | Apps Script |
| Server writes/reads Google Sheets | Sheets API (gspread/googleapis) |
| Excel UI extension distributed to many users | Office.js add-in |
| Scheduled Excel workbook cleanup in Microsoft 365 | Office Scripts + Power Automate |
| Generate reports from a backend | Python/Node libraries, not Office automation |

## Sources
- Apps Script quotas (6 min, 30 s custom functions, 20 triggers per user per script, 90 min / 6 h trigger runtime, 30 simultaneous executions) - https://developers.google.com/apps-script/guides/services/quotas
- gspread `Worksheet.update` signature and RAW default - https://docs.gspread.org/en/latest/api/models/worksheet.html
