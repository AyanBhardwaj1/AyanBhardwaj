// Runs the uptime check (scripts/uptime/check.mjs) and exits 1 when the site
// is down. Used by .github/workflows/uptime.yml; also handy by hand:
//   node scripts/uptime/run.mjs                 # the live site
//   UPTIME_BASE=http://127.0.0.1:3041 node scripts/uptime/run.mjs
// UPTIME_REPORT=<file> also writes the Markdown report there, and in GitHub
// Actions the report goes into the job summary.
import { appendFileSync, writeFileSync } from "node:fs";
import { SITE, checkAll, report } from "./check.mjs";

const base = process.env.UPTIME_BASE || SITE;
const results = await checkAll(base);
const md = report(base, results);

for (const r of results)
  console.log(`${r.ok ? "ok  " : "FAIL"} ${r.path} ${r.status} ${r.reason}`);
if (process.env.UPTIME_REPORT) writeFileSync(process.env.UPTIME_REPORT, md);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");

process.exitCode = results.every((r) => r.ok) ? 0 : 1;
