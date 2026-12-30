# Ledger Health – v1.12 (Claude reviews every upload, or a client straight from Xero)

A website for Smart Cloud Accountants' monthly ledger reviews. Upload a client's general ledger **in any layout**
(Xero, QuickBooks, Sage, FreeAgent, the TejTeams template or a home-made spreadsheet) and Claude does the whole review:

- reads the file as it is and puts it into the **Ledger Processing template** (gl, AR, AP);
- runs the TejTeams **Ledger Review** tests (Multiple Account Heads, Multiple VAT Rates, Low Cost Asset, Capital Item
  Review, Duplicate Invoice, Duplicate Bills, AR/AP payment matches) and the deeper review (account heads, account types,
  allocation, reconciliation, VAT, personal spend, director's loan, year end, grossing up, HMRC...), with its judgement;
- sends back every line, flag and finding. The dashboard shows the **Books Health score**, the 7 area scores, and the
  sheets **gl, AP, AR, Review Findings, Summary** in an Excel-style spreadsheet (Univer) you can edit, filter and export.

The dashboard does no parsing and runs no rule tests of its own any more – that was what broke on unusual layouts.
While Claude works (usually 3–10 minutes) the page shows a waiting screen with the steps it has reached.

Logins (change them – see step 2): **smartcloud / smart@123** and **cigma / cigma@123**. Each login has its own reviews
and sends its uploads to **its own Claude scheduled task** (in its own Claude account), set by you in Netlify – there is
no Claude connection box in the site any more.

## How a review runs

1. **Upload GL** → choose the file(s) → *Send to Claude*. `/api/review-start` keeps the files (Netlify Blobs) and starts
   the login's scheduled task through its **API trigger**, with a request that carries the review id, the site address
   and a token that only works for that one review.
2. The task (a Claude Code cloud session) downloads the **Ledger Health review skill** and the files exactly as uploaded
   from `/api/review-input`, follows the skill – structure into the template, `standard_tests.py`, the deeper review,
   `check_result.py` – reports each stage to `/api/review-progress`, and posts `ledger_review.json` to
   `/api/review-callback`.
3. The page polls `/api/review-status` every 5 seconds for the waiting screen (with an *Open the Claude run* link);
   when the result arrives it is loaded into the dashboard and saved as a review. You can leave the page and come back.
   The uploaded files are deleted from the site once the result is in.

**Stopping a review.** Claude does not tell the site when a run is stopped there. Press **Stop review** on the waiting
screen (or *Stop* beside the company): the site stops waiting and refuses anything the run still sends. After 10 minutes
without news the site says so, and after 30 (15 if the task never started) it gives up by itself.

**The skill.** A scheduled task can't load a claude.ai plugin, so the site carries its own copy of the Ledger Review
skill in `skill/ledger-health-review/` (SKILL.md, the plugin's `claude-review-guide.md`, `tests.md` and `config.json`,
and two scripts) and the task downloads it at the start of every run. After editing the skill, run
`node tools/build_skill.mjs` and redeploy.

**Usage.** Runs use the Claude plan of the account that owns the task (no API billing). Scheduled tasks have run limits
per hour and per day; a review usually takes 5–15 minutes.

---

## 1. Set up each login's Claude task

**Smart Cloud's task already exists:** “Ledger Health – Claude ledger review” (`trig_01R67vSKQiPnU3LxLG2Uvfih`).
For another login, create one in that firm's Claude account: claude.ai/code/routines → **New task**, no schedule.

**a) Replace the task's instructions** (the old ones expected a review pack and will not work with v1.4): open the task
→ **Edit** → paste the prompt from `ROUTINE.md` → Save.

**b) API trigger:** in the same dialog, **Trigger → + → API → Generate token**, and copy the **whole** token straight
away (it is shown once; the task page later shows only a shortened `sk-ant-oat01-abc...wxyz`, which will not work).
Copy the **Fire URL** too.

**c) Network access:** in the same dialog, **Cloud environment** → the environment's settings icon → **Network access →
Limited**, tick **Allow package managers**, and add your site under **Allowed domains**, one per line:
```
ledger-health-sc.netlify.app
*.ledger-health-sc.netlify.app
```
Save. If your organisation sets the allowed domains centrally, an Owner adds them under admin settings → Cloud
environments. The Netlify site itself must be **Public** – the site's own login still protects the dashboard, and the
task's endpoints only accept the per-review token.

## 2. Put it online

The same project runs on **Vercel** or **Netlify**. Use one of them for real work: each keeps its own saved reviews.

### Vercel

1. Import the GitHub repository in Vercel. Leave the build settings alone – `vercel.json` sets them.
2. **Storage → Create → Blob**, access **Private** (it holds client ledgers), and connect it to the project. Without it
   nothing can be saved ("No storage is connected").
3. **Settings → Environment Variables:** add the variables in the table below, for Production.
4. **Redeploy** – storage and variables only take effect on a new deploy.
5. In each login's Claude task, add the site's production address (e.g. `ledger-health.vercel.app`) under **Allowed
   domains** (section 1c). **Settings → Deployment Protection** must not cover the production address, or the task
   cannot fetch the files; the site's own login still protects the dashboard.

Uploads can be up to 4.3 MB in total on Vercel (5.5 MB on Netlify). Vercel's free Hobby plan includes 2,000 storage writes and
listings a month and is for non-commercial use only; over the limit, storage stops for 30 days. Use Pro for the firm.

### Netlify

```bash
npm install
netlify deploy --prod
```

Set these variables (Netlify: Site configuration → Environment variables), then deploy again:

| Variable | Required | What it is |
|---|---|---|
| `SESSION_SECRET` | **Yes** | Long random string – signs the login cookie and the per-review tokens |
| `LOGIN_USERS` | Recommended | `username:password` pairs, comma separated. Default `smartcloud:smart@123,cigma:cigma@123` – change before sharing |
| `ROUTINE_TOKEN_<USER>` | **Yes, per login** | That login's task token (`sk-ant-oat01-…`), e.g. `ROUTINE_TOKEN_SMARTCLOUD`, `ROUTINE_TOKEN_CIGMA` |
| `ROUTINE_FIRE_URL_<USER>` | **Yes, per login** | That task's Fire URL. Smart Cloud's defaults to `trig_01R67vSKQiPnU3LxLG2Uvfih` |
| `PUBLIC_SITE_URL` | Only for local runs | The public address the task calls back (a tunnel) – a deployed site uses its own address |

Upload a version in the Netlify dashboard instead if you prefer: **Versions → + → Upload a new version**, choose the
zip, then **Publish** it. A changed variable only takes effect after a new deploy.

**Adding a login for a new client firm:** add `name:password` to `LOGIN_USERS`, plus `ROUTINE_TOKEN_<NAME>` and
`ROUTINE_FIRE_URL_<NAME>` for their task, redeploy, and give them the address.

**Running on your computer:** `netlify dev` works, but the task runs in the cloud and must reach the site, so run a
tunnel (`npx cloudflared tunnel --url http://localhost:8888`), put its address in `PUBLIC_SITE_URL` in `.env`, add that
host under the task's Allowed domains, and restart.

**If a review does not arrive:** the waiting screen links to the Claude run – its last line says what happened. “Never
collected the file” after 15 minutes almost always means the site is missing from the task's Allowed domains.

---

## Working in the dashboard

**Overview (the landing page after sign-in).** A list of all the login's companies, one row each, from each
company's latest review: Books Health (with its badge and open findings), then the 7 score areas as columns – Bank &
cash, Sales ledger, Purchase ledger, Coding & VAT, Balance sheet integrity, P&L sense check, Compliance – each with its
score out of 100 and number of findings, and the last review date. Click a column heading to sort (again to reverse),
search by name, and click a row to go into that company's review. **← All companies**, the browser's Back button or
*All companies* in the company picker return to the list; a company's address (`#r=<review id>`) can be bookmarked or
reloaded. All scores are whole numbers.


- **Upload.** Drop one or more files (GL, plus aged receivables / payables or a chart of accounts for a fuller review),
  up to 5.5 MB in total (4.3 MB on Vercel). Company and financial year are optional – Claude takes them from the file. Add a note for
  Claude if something needs explaining. A bank statement instead of a ledger is reviewed as far as it can be, and the
  Summary sheet says so.
- **Spreadsheet.** The ribbon has the usual Excel tools – fonts, colours, borders, number formats, merge, wrap, formulas,
  sort, filter, find & replace, conditional formatting and data validation; right-click for insert/delete rows.
- **Editing saves to the review JSON.** Every column of **gl**, **ap** and **ar** is saved a moment after you type (rows
  inserted or deleted too) – including the six test-flag columns (type `Yes` or clear it), the gl **Review Note** (your
  text replaces the automatic note for that line) and the AR/AP **Same Amt / Same Ref** columns. The gl **Finding IDs**
  column is worked out from the findings. Changes to ledger figures bring up a blue bar saying the data changed since Claude's review – **Send edited ledger to Claude**
  sends the edited workbook back; the points already raised stay, and only the edited lines are looked at again. In
  **Review Findings** you can edit Severity, Category, Area, **Status**, Detail, Action, Reviewer note, Contact,
  Account, Amount and Sr. Nos – the score updates straight away. The Test and Verdict columns are hidden (on screen and
  in the export; right-click the column letters to unhide them).
- **Fixed / Decline / Park.** Each finding has a Status: **Open**, **Fixed**, **Declined** or **Parked**. In the finding
  panel use **✓ Fixed**, **✕ Decline** or **⏸ Park 30 days** (or type the status in the Status column); *Undo – back to
  open* reverses it. The filter on the sheet's own **Status** heading starts on **Open**: once marked, a finding is
  filtered out at once and no longer counts in the score. Use that heading's drop-down to see Parked, Fixed or Declined
  (your choice stays while the review is open); the Excel export always has them all. A parked finding comes back as Open by itself after 30 days.
- **Minimise ›** in the finding panel folds it to a thin strip that stays closed while you select cells (remembered in
  that browser); click the strip to open it again.
- Findings Claude itself dismissed start as Declined. The **Summary** sheet is
  calculated, so edits there are not kept. Cell formatting (colours, bold) is for viewing and export only and is not
  saved with the review.
- **Sr. Nos links.** Click a finding's **Sr. Nos (gl)** cell (or *Highlight the linked GL lines* in the finding panel):
  the GL opens with those lines highlighted in yellow and the first one selected. The chip above the sheet has
  **next** to step through them and **×** to clear. *Show only these* filters the GL to those lines.
- **Delete data…** (in the Ledger reviews menu): delete GL lines (and optionally AR/AP items) for a date range – a month,
  a quarter, the year, everything before the year, or any dates – and keep the rest. Findings on the deleted lines are removed
  and the deletion is logged on the Summary sheet; the scores update at once. *This whole review* deletes the whole review.

## How the data is kept (JSON)

Reviews are saved **on the server** (Netlify Blobs, store `reviews`), one folder per login and one per company:

```
smartcloud/
  companies.json            the Xero client list for Review with Xero (id, name, financial year) – replaced only
                            when Refresh Xero clients is pressed; opening the form just reads it
  London Blue/
    reviews.json            list of the company's reviews: date, period, score, open findings, lines, file name
    2026-12-17_R123.json    the full review (gl, ap, ar, findings, summary, Claude's notes, reviewer changes)
  Demo Trading Ltd/
    ...
cigma/
  companies.json            cigma's own Xero client list
  ...
```

- The company folder comes from the company name in the review; renaming the company moves the review.
- Every computer signed in as the same login sees the same reviews. Logins never see each other's folders.
- The score and area percentages are not stored separately – they are worked out from the findings, so they always
  match after Fixed / Decline (the score in `reviews.json` is a copy for the list).
- The browser also keeps a working copy, so edits save instantly; each save reaches the server about a second later. If
  the server can't be reached, the page says so and sends the changes when it is back. Reviews saved in a browser by
  earlier versions are moved to the server automatically the first time that browser opens the site.
- **Ledger reviews** dropdown: all reviews grouped by company, *Export all (.json)* as a backup, *Import reviews (.json)*.
- Shared read-only files in `public/data/reviews/<username>/` (with an `index.json`) still appear for that login.
- To see the files themselves: Netlify → your site → **Blobs** → store `reviews`, or Vercel → **Storage** → your Blob
  store → `reviews/` (spaces and symbols in company names show as codes, e.g. `A~20~26~20B`).

### Reviewing the same client again (v1.7)

Each client has **one running list of review points per financial year**. Review the whole year, a quarter or a month as
often as you like (*Period to review* in both forms):

- Points already raised stay exactly as they are: ID, wording, severity, notes and Open / Fixed / Declined / Parked status.
- Only new points are added, numbered on from the highest ID ever used (after F0190 comes F0191).
- A line that was already reviewed is not raised again. A line is looked at again only if it is new, or its amount,
  account or VAT rate has changed. The same mistake on new lines is a new point that lists only those lines.
- After a quarter or a month, the rest of the year's lines stay in the review. If a line behind an old point has been
  deleted from the books, the point stays and its line is marked *No longer in the ledger*.
- The line beside the score says what the run did, e.g. *2 new points (F0004–F0005), 3 earlier points kept*.

This is done twice: the skill tells Claude what was already raised (`scripts/earlier_review.py`), and the website checks
again when the result arrives (`public/assets/continue.js`), so nothing is duplicated even if Claude repeats itself. Each
run is still saved as its own entry in the review list; the newest one carries the full list, so work in that one. Untick
*Keep the points already raised* to start a separate review from F0001. A new financial year starts a new list.

### AR and AP when a client is reviewed again (v1.12)

The AR and AP sheets are lists as at one date, so the later list is kept: reviewing an earlier month or quarter again does not
replace a newer list. An empty list clears the sheet only when Claude read the report and nothing was owed; if no AR or AP was
sent, the earlier list stays.

### Awaiting bills, unreconciled and uncoded items (v1.8)

Every review raises these as points, each with its own category, so you can filter *Review Findings* by them:

| Category | Point | Severity |
|---|---|---|
| Awaiting Bills | Overdue bills awaiting payment, one per supplier (bills not yet due are not raised) | Low, Medium over 90 days overdue |
| Awaiting Bills | Bills awaiting approval, when the file shows the status | Medium |
| Unreconciled | Unreconciled bank items, one per bank or card account | Low under 30 days, Medium from 30, High over 90 |
| Uncoded | Items with no account, or on an uncategorised account | Medium |

Xero's connector does not give bills awaiting approval, or imported bank statement lines that are not entered in Xero yet
– check those two in Xero. An uploaded file shows unreconciled items only if it has a reconciled or status column.
The rules are in `skill/ledger-health-review/scripts/open_items.py` (the ledger-review plugin has the same file).

### Periods

The **period** selector (full year, quarters, months) filters the scores, tiles and sheets – no new review needed.

---

## Uploading a ledger

Drop every file in at once; there is nothing to sort or label. The Agent opens each file and works out from its contents
which is the general ledger, unpaid bills or unpaid invoices, joins pages and part-files, and structures them for the
review. The waiting screen shows what it found. Useful Xero reports:

| Data | Xero report | Needed? |
|---|---|---|
| General ledger (GL) | *Account Transactions*, whole period | Yes |
| Unpaid bills (AP) | *Aged Payables Detail*, as at the period end | For overdue bills and paid-match checks |
| Unpaid invoices (AR) | *Aged Receivables Detail*, as at the same date | For paid-match checks |

One Excel file with everything on separate sheets works too.

- Formats: Excel (`.xlsx`, `.xlsm`, `.xls`), `.csv`, PDF, or images (PNG, JPG, WEBP, GIF, BMP, TIFF, HEIC), mixed as you like, in
  whatever layout the software exports.
- Limit: 4.3 MB in total on Vercel (5.5 MB on Netlify). Large PNG, JPG, WEBP and BMP images are made smaller in the browser first.
- Use an Excel or CSV export when you can. Figures read from images can be misread, so spot-check them.
- Use the *Detail* aged reports: the *Summary* ones have no invoice dates or references.
- *Try the demo ledger* loads **Demo Trading Ltd**, a made-up company with planted mistakes (demo data only).

## Review with Xero (v1.5)

The **Review with Xero** button (next to Upload GL) reviews a client straight from Xero – no export needed.

1. **Client** – picked from the Xero organisations connected to the login's Claude account. The list is kept on the
   server per login; **Refresh Xero clients** asks the Agent task to read it again (a minute or two).
2. **Financial year** – filled in from the client's financial year in Xero; change it for another year or a part-year.
   Leave both blank to use Xero's current year.
3. **Note for Agent** – optional.

The Agent task (with the Xero connector attached – see ROUTINE.md) pulls the client's sales invoices and bills with
their lines, unreconciled bank lines, aged receivables and payables, the chart of accounts, and the P&L and balance
sheet to check against. It runs the same tests and review, and the result looks like any other review, plus:

- an **Xero** column in the gl and Review Findings sheets – click *Open in Xero ↗* to open that invoice, bill or bank
  transaction in Xero; the finding panel has an *Open … in Xero* button for each document behind the finding, and the
  Excel download has a *Xero link* column;
- links open the record in the organisation that is open in Xero at the time, so switch to the client in Xero first
  (the panel reminds you);
- **the ledger agrees to Xero (v1.10).** The standard connector gives no lines for manual journals, reconciled bank
  transactions, payments, transfers or credit notes. Whatever is missing from an account is added as one line a month,
  with the Source *Xero total (no line detail)*, from Xero's own P&L and balance sheet. These are totals, not
  transactions: the coding, VAT and duplicate tests skip them. The review says what percentage of income and costs has
  line detail, and accounts with a large gap get a *Posted outside invoices and bills* finding;
- if the firm's own Xero app or Xero's MCP server is also attached to the task, the skill uses its read-only tools for the
  missing lines, and fewer (or no) totals are needed. For every line today, upload the *Account Transactions* export.

## Deleting a company (v1.11)

**Ledger reviews** → **Delete** beside a company name removes every review of it: ledger lines, findings, statuses, notes and
Claude's raw results, on the server and in every browser. It asks first and cannot be undone; use *Export all (.json)* to keep a
copy. It is refused while Claude is reviewing that company. Deleted review ids (only the ids) are kept in
`<login>/deleted.json`, so an old copy in another browser is not uploaded again; importing the .json file brings a review back.
The Xero client list is not changed.

## Scoring

Open findings lose points: High 2, Medium 1, Low 0.25. Each area has a cap (Bank & cash 25, Sales 15,
Purchases 15, Coding & VAT 15, Balance sheet 15, P&L 5, Compliance 10 – total 100). Fixed, Declined
and Parked findings don't count. Scores are whole numbers, and 100 means nothing is open: with any open finding the most is 99. The score is worked out in the dashboard from Claude's findings, so Fixed / Decline update it straight away.
Change the weights in `public/assets/engine.js` (`SEV_PTS`, `AREA_CAP`). Test thresholds and word lists:
`skill/ledger-health-review/config.json` (the plugin's `config.json`) – run `node tools/build_skill.mjs` after editing.

## Files

```
public/                     the website (plain HTML, CSS, JS – no build step)
  index.html, login.html    dashboard and sign-in page
  assets/claude.js          turns Claude's ledger_review.json into the dashboard's review (and builds the Open in Xero links)
  assets/continue.js        lays a new run over the client's earlier review: old points stay, new ones get the next IDs
  assets/engine.js          categories, areas and scoring (its old rule tests are no longer used)
  assets/sheet.js           Univer spreadsheet view          assets/export.js  Excel export (template layout)
  assets/store.js           review storage (browser)         assets/app.js     page controller
skill/ledger-health-review/ the Claude skill: SKILL.md, reference/ (plugin guide and tests), config.json,
                            scripts/standard_tests.py, scripts/check_result.py
tools/build_skill.mjs       packs skill/ into netlify/lib/skill-bundle.mjs (run after editing the skill)
netlify/functions/          login, logout, config, review-start (starts the task), review-status, and for the task:
                            review-input, review-progress, review-callback; xero-clients (the login's Xero client list)
netlify/lib/users.mjs       logins and each login's Claude task
netlify/lib/runtext.mjs     the request message sent to the task      ROUTINE.md  the task's saved prompt
netlify/lib/results.mjs     jobs, uploaded files and results in Netlify Blobs
netlify/functions/reviews.mjs   saved reviews: <login>/<company>/reviews.json + one file per review
netlify/edge-functions/auth.js   blocks every page until signed in (on Vercel: middleware.js)
netlify/lib/store.mjs       file storage: Netlify Blobs or Vercel Blob, whichever host it runs on
api/, vercel.json           run the functions above on Vercel
```

## Security notes

- The site holds client financial data: keep the passwords private, set a strong `SESSION_SECRET`, and only share the URL
  with the people who need it.
- Task tokens live only in Netlify's environment variables; the dashboard never sees them. Each login's files go to its
  own task. The task fetches the files with a token that works for that one review only, and the files are deleted from
  the site once the result is in. Results and saved reviews are kept in Netlify Blobs, in a folder per login.
- Confirm your agreements with the middle man allow client data to be processed this way.
