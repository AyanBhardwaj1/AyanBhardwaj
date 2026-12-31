// The site's CV facts must match the résumé PDF it links to
// (public/Ayan_Bhardwaj_Resume.pdf). When the PDF changes (a new role, a
// retitled job, new dates) and src/content/content.ts doesn't, this fails, so
// the web CV, the home page and the PDF never tell recruiters different things.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { awards, experience } from "../../src/content/content.ts";

/** Roles shown on the site that the one-page résumé leaves out for space. */
const SITE_ONLY_EXPERIENCE = new Set(["unt-nlp"]);

const norm = (s: string) =>
  s
    .replace(/[\u2013\u2014]/g, "-") // en/em dashes
    .replace(/\u00d7/g, "x") // "NVIDIA × YTU" is typeset "x" in the PDF
    .replace(/\u00b2/g, "2") // "Spurs²"
    .replace(/\s+/g, " ")
    .trim();

async function resumeText(): Promise<string> {
  const pdf = new URL("../../public/Ayan_Bhardwaj_Resume.pdf", import.meta.url);
  const task = getDocument({
    data: new Uint8Array(readFileSync(pdf)),
    isEvalSupported: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    for (const item of content.items)
      if ("str" in item) text += item.str + (item.hasEOL ? "\n" : " ");
  }
  await task.destroy();
  return norm(text);
}

const text = await resumeText();
// PDF text extraction spaces glyphs unpredictably ("Spurs 2" for "Spurs²"),
// so fact checks compare with all whitespace removed.
const squash = (s: string) => norm(s).replace(/\s+/g, "");
const flat = squash(text);
const onResume = (value: string) => flat.includes(squash(value));

test("the résumé PDF is readable", () => {
  assert.match(text, /\bExperience\b/i);
  assert.ok(text.length > 1500, `only ${text.length} characters extracted`);
});

for (const e of experience) {
  if (SITE_ONLY_EXPERIENCE.has(e.id)) continue;
  test(`experience "${e.id}" matches the résumé: company, role, dates`, () => {
    for (const [what, value] of [
      ["company", e.company],
      ["role", e.role],
      ["dates", `${e.start} - ${e.end}`],
    ] as const)
      assert.ok(
        onResume(value),
        `${what} "${value}" is not on the résumé PDF; update src/content/content.ts (or the PDF)`,
      );
  });
}

test("every job on the résumé is on the site", () => {
  // Résumé experience headings look like "<Role> <Mon YYYY> - <Mon YYYY|Present>".
  const section =
    text.split(/\bEXPERIENCE\b/i)[1]?.split(/\bPROJECTS\b/i)[0] ?? "";
  const dateRanges = [
    ...section.matchAll(
      /\b([A-Z][a-z]{2,4} \d{4}) - ([A-Z][a-z]{2,4} \d{4}|Present)\b/g,
    ),
  ].map((m) => `${m[1]} - ${m[2]}`);
  assert.ok(dateRanges.length > 0, "found no date ranges under EXPERIENCE");
  const onSite = new Set(experience.map((e) => norm(`${e.start} - ${e.end}`)));
  for (const range of dateRanges)
    assert.ok(
      onSite.has(range),
      `the résumé lists a job dated ${range} that src/content/content.ts doesn't`,
    );
});

test("every award on the site is on the résumé", () => {
  for (const a of awards)
    assert.ok(onResume(a.title), `award "${a.title}" is not on the résumé PDF`);
});
