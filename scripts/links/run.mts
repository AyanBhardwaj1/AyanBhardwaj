// Checks every outbound link in src/content/content.ts and exits 1 if any is
// dead. Used by .github/workflows/links.yml; by hand:
//   node scripts/links/run.mts
// LINKS_REPORT=<file> also writes the Markdown report there, and in GitHub
// Actions the report goes into the job summary.
import { appendFileSync, writeFileSync } from "node:fs";
import * as content from "../../src/content/content.ts";
import { checkLinks, collectLinks, report } from "./check.mjs";

const results = await checkLinks(collectLinks(content));
const md = report(results);

for (const r of results)
  console.log(
    `${r.verdict.padEnd(10)} ${String(r.status).padStart(3)} ${r.url} ${r.reason}`,
  );
if (process.env.LINKS_REPORT) writeFileSync(process.env.LINKS_REPORT, md);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");

process.exitCode = results.some((r) => r.verdict === "dead") ? 1 : 0;
