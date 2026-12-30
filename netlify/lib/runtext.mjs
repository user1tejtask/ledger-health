// The message the website sends to the Claude scheduled task for one review.
// It carries the whole procedure, so the task's saved prompt can stay short (see ROUTINE.md).
export const safeName = (n, i) => `${i}_${String(n || 'file').replace(/[^\w.-]+/g, '_').slice(-80)}`;

// Lines and a step shared by file and Xero reviews: the part of the year to review, and the earlier review it continues
const extraLines = (job) => `${job.periodStart && job.periodEnd ? `review_period: ${job.periodStart} to ${job.periodEnd}\n` : ''}${job.previousId ? 'previous_review: yes\n' : ''}`;
const earlierStep = (site, q, token, job) => `${job.periodStart && job.periodEnd ? `
   Review only the review_period: gl holds just the lines dated in it (keep financial_year as given). Use other lines you have only for comparison.
` : ''}${job.previousId ? `
   This client has an earlier review. Its points stay on the website as they are, so do not raise them again. Download it, then follow "When there is an earlier review" in SKILL.md:
\`\`\`
curl -fsS -H "X-Job-Token: ${token}" "${site}/api/review-input?${q}&part=previous" -o /tmp/lh/previous.json
\`\`\`
   If that download answers 404, carry on as a first review.
` : ''}`;

const KIND = { gl: 'the general ledger (gl)', ap: 'unpaid bills / aged payables (ap)', ar: 'unpaid invoices / aged receivables (ar)', all: 'one file with everything (gl, ap and ar)', other: 'other supporting data' };

export function runText({ id, user, site, token, job }) {
  const q = `u=${encodeURIComponent(user)}&id=${id}`;
  const fy = job.fyStart && job.fyEnd ? `${job.fyStart} to ${job.fyEnd}` : 'not given - work it out from the dates (see the skill)';
  const files = job.files.map((f, i) => `  ${safeName(f.name, i)}   (uploaded as "${f.name}"${KIND[f.kind] ? `; the user says it is ${KIND[f.kind]}` : ''})`).join('\n');
  const dl = job.files.map((f, i) => `curl -fsS -H "$H" "$B&part=file&n=${i}" -o "in/${safeName(f.name, i)}"`).join('\n');
  return `Ledger Health review request (format 2 - raw files).
review_id: ${id}
login: ${user}
site: ${site}
client: ${job.client || '(not given - take it from the file or the file name)'}
financial_year: ${fy}
${extraLines(job)}files:
${files}
${job.note ? `reviewer_note: ${job.note}\n` : ''}
Do the whole review now, without asking anything. Steps:

1. Download the Ledger Health review skill and the client's files from the website:
\`\`\`
mkdir -p /tmp/lh/in /tmp/lh/skill && cd /tmp/lh
H="X-Job-Token: ${token}"; B="${site}/api/review-input?${q}"
curl -fsS -H "$H" "$B&part=skill" -o skill.json
python3 -c "import json,os
for p,t in json.load(open('/tmp/lh/skill.json')).items():
    f='/tmp/lh/skill/'+p; os.makedirs(os.path.dirname(f),exist_ok=True); open(f,'w').write(t)"
${dl}
ls -la in skill/ledger-health-review
python3 -c "import pandas, openpyxl, xlrd" 2>/dev/null || pip install -q pandas openpyxl xlrd
\`\`\`
If a download fails with 403 from a proxy, ENOTFOUND or "host not allowed", the cloud environment's network access blocks the site, so the website cannot be told either: stop and end with "Add ${new URL(site).host} under Allowed domains in the task's cloud environment".

2. Read /tmp/lh/skill/ledger-health-review/SKILL.md and follow it end to end, with SKILL_DIR=/tmp/lh/skill/ledger-health-review and the uploaded files in /tmp/lh/in. Use the client, financial year and reviewer note above.
${earlierStep(site, q, token, job)}   Tell the website where you are at each stage, so its waiting screen moves on (stage is one of reading, structuring, tests, review, checking; text is one short line):
\`\`\`
curl -fsS -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/json' "${site}/api/review-progress?${q}" -d '{"stage":"structuring","text":"Xero layout with account blocks, 4,210 lines"}'
\`\`\`
   Send one at every stage, and during long work at least every 10 minutes, so the website knows you are still going. If the answer has "stopped":true, the user has stopped this review: stop at once and send no result.

3. Send the result back (instead of SKILL.md's $OUTPUT_DIR step), only after check_result.py prints OK:
\`\`\`
gzip -c /tmp/lh/ledger_review.json > /tmp/lh/result.gz
curl -sS -w '\\nHTTP %{http_code}\\n' -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/gzip' --data-binary @/tmp/lh/result.gz "${site}/api/review-callback?${q}"
\`\`\`
Success is HTTP 200 with {"ok":true}. If it fails, wait 20 seconds and try once more. A 422 answer lists what to fix in the file.

4. If the review cannot be done (no ledger in the files, unreadable file), tell the website why so the user sees it:
\`\`\`
curl -sS -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/json' "${site}/api/review-callback?${q}" -d '{"error":"one sentence for the user"}'
\`\`\`

5. Finish with one line: review_id, lines reviewed, findings by severity, and the callback HTTP status. Never write client data to any repository, and do not print whole tables.`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => UUID.test(String(s || ''));
const skillSteps = (site, q, token) => `mkdir -p /tmp/lh/skill /tmp/lh/xero && cd /tmp/lh
curl -fsS -H "X-Job-Token: ${token}" "${site}/api/review-input?${q}&part=skill" -o skill.json
python3 -c "import json,os
for p,t in json.load(open('/tmp/lh/skill.json')).items():
    f='/tmp/lh/skill/'+p; os.makedirs(os.path.dirname(f),exist_ok=True); open(f,'w').write(t)"
ls skill/ledger-health-review skill/ledger-health-review/reference`;

// A review of one Xero organisation, pulled with the task's Xero connector (no files)
export function xeroRunText({ id, user, site, token, job }) {
  const q = `u=${encodeURIComponent(user)}&id=${id}`;
  const fy = job.fyStart && job.fyEnd ? `${job.fyStart} to ${job.fyEnd}` : "not given - use the organisation's current financial year from get_organisation_financial_year (if it has not ended yet, use the last full one that has)";
  return `Ledger Health review request (format 2 - Xero).
review_id: ${id}
login: ${user}
site: ${site}
source: xero
organisation_id: ${job.orgId}
organisation_name: ${job.orgName}
financial_year: ${fy}
${extraLines(job)}${job.note ? `reviewer_note: ${job.note}\n` : ''}
Do the whole review now, without asking anything. Steps:

1. Download the Ledger Health review skill from the website:
\`\`\`
${skillSteps(site, q, token)}
python3 -c "import pandas" 2>/dev/null || pip install -q pandas openpyxl
\`\`\`
If the download fails with 403 from a proxy, ENOTFOUND or "host not allowed", the cloud environment's network access blocks the site: stop and end with "Add ${new URL(site).host} under Allowed domains in the task's cloud environment".

2. Read /tmp/lh/skill/ledger-health-review/SKILL.md and /tmp/lh/skill/ledger-health-review/reference/xero-mode.md, and follow them end to end with SKILL_DIR=/tmp/lh/skill/ledger-health-review: pull organisation ${job.orgId} ("${job.orgName}") with the Xero connector tools, build the ledger, run the standard tests and the deeper review, include the "xero" links block, and run check_result.py. Use only this organisation.
${earlierStep(site, q, token, job)}   Tell the website where you are at each stage (stage is one of reading, structuring, tests, review, checking; for pulling from Xero use "reading"):
\`\`\`
curl -fsS -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/json' "${site}/api/review-progress?${q}" -d '{"stage":"reading","text":"Pulling invoices from Xero - page 3"}'
\`\`\`
   Send one at every stage, and during long work at least every 10 minutes, so the website knows you are still going. If the answer has "stopped":true, the user has stopped this review: stop at once and send no result.

3. Send the result back, only after check_result.py prints OK:
\`\`\`
gzip -c /tmp/lh/ledger_review.json > /tmp/lh/result.gz
curl -sS -w '\\nHTTP %{http_code}\\n' -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/gzip' --data-binary @/tmp/lh/result.gz "${site}/api/review-callback?${q}"
\`\`\`
Success is HTTP 200 with {"ok":true}. If it fails, wait 20 seconds and try once more. A 422 answer lists what to fix.

4. If the review cannot be done (no Xero connector in this task, organisation not connected, no data for the period), tell the website why:
\`\`\`
curl -sS -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/json' "${site}/api/review-callback?${q}" -d '{"error":"one sentence for the user"}'
\`\`\`

5. Finish with one line: review_id, lines reviewed, findings by severity, and the callback HTTP status. Never write client data to any repository, and do not print whole tables.`;
}

// Send back the list of Xero organisations this task's Claude account can see, for the "Review with Xero" client list
export function clientsRunText({ id, user, site, token }) {
  const q = `u=${encodeURIComponent(user)}&id=${id}`;
  return `Ledger Health Xero client list request.
review_id: ${id}
login: ${user}
site: ${site}
source: xero-clients

This is not a review. Without asking anything:
1. Call the Xero connector tool get_connected_organisations.
2. For each organisation call get_organisation_financial_year to get its current financial year start and end.
3. Write /tmp/lh/clients.json as {"organisations": [{"id": "<organisation_id>", "name": "<name>", "fy_start": "YYYY-MM-DD", "fy_end": "YYYY-MM-DD"}]} (leave the dates "" for any organisation where the call fails) and send it:
\`\`\`
mkdir -p /tmp/lh
curl -sS -w '\\nHTTP %{http_code}\\n' -X POST -H "X-Job-Token: ${token}" -H 'Content-Type: application/json' --data-binary @/tmp/lh/clients.json "${site}/api/xero-clients?${q}"
\`\`\`
If there are no Xero tools in this task, send {"error": "The Xero connector is not attached to this scheduled task - add it in the task's settings on claude.ai"} to the same address instead.
4. Finish with one line: how many organisations were sent and the HTTP status.`;
}
