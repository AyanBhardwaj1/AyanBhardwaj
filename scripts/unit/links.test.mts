// The link check (scripts/links/check.mjs): which links it finds in the
// site's content, and how it judges answers, with a fake fetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkLink,
  checkLinks,
  collectLinks,
  report,
  verdict,
} from "../links/check.mjs";
import * as content from "../../src/content/content.ts";

type Reply = { status: number; headers?: Record<string, string> } | Error;

/** A fetch that answers per "METHOD url" (or per url), recording calls. */
function fakeFetch(table: Record<string, Reply>) {
  const calls: string[] = [];
  const fn = async (url: string, init?: { method?: string }) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(key);
    const reply = table[key] ?? table[url];
    if (!reply) throw new Error(`no fake reply for ${key}`);
    if (reply instanceof Error) throw reply;
    // A plain object: Response() rejects LinkedIn's real-world 999.
    return { status: reply.status, headers: new Headers(reply.headers) };
  };
  return Object.assign(fn, { calls }) as unknown as typeof fetch & {
    calls: string[];
  };
}

test("collects every outbound link in the site's content, once", () => {
  const links = collectLinks(content);
  const urls = links.map((l) => l.url);
  assert.equal(new Set(urls).size, urls.length, "duplicates");
  assert.ok(urls.every((u) => /^https?:\/\//.test(u)));
  // Spot-check each kind of link the site carries.
  for (const u of [
    "https://github.com/AyanBhardwaj1/YouBank",
    "https://youbank.dev/",
    "https://moss.dev",
    "https://github.com/AyanBhardwaj1",
  ])
    assert.ok(urls.includes(u), `missing ${u}`);
  const live = links.find((l) => l.url === "https://youbank.dev/");
  assert.match(live?.where ?? "", /^projects\[\d+\]\.links\.live$/);
  assert.ok(
    !urls.some((u) => u.startsWith("mailto:")),
    "mailto is not checked",
  );
});

test("verdicts: robots-refused is unverified, gone is dead", () => {
  assert.equal(verdict(200), "ok");
  assert.equal(verdict(301), "ok");
  for (const s of [401, 403, 429, 999]) assert.equal(verdict(s), "unverified");
  for (const s of [402, 404, 410, 500, 503]) assert.equal(verdict(s), "dead");
});

test("a working link is ok after one HEAD", async () => {
  const f = fakeFetch({ "HEAD https://a.test/": { status: 200 } });
  const r = await checkLink("https://a.test/", f);
  assert.equal(r.verdict, "ok");
  assert.deepEqual(f.calls, ["HEAD https://a.test/"]);
});

test("a server that rejects HEAD gets a GET", async () => {
  const f = fakeFetch({
    "HEAD https://a.test/": { status: 405 },
    "GET https://a.test/": { status: 200 },
  });
  const r = await checkLink("https://a.test/", f);
  assert.equal(r.verdict, "ok");
  assert.deepEqual(f.calls, ["HEAD https://a.test/", "GET https://a.test/"]);
});

test("a disabled Vercel project is dead, with Vercel's reason", async () => {
  const off = {
    status: 402,
    headers: { "x-vercel-error": "DEPLOYMENT_DISABLED" },
  };
  const f = fakeFetch({ "https://demo.vercel.app/": off });
  const r = await checkLink("https://demo.vercel.app/", f);
  assert.equal(r.verdict, "dead");
  assert.equal(r.reason, "status 402 (DEPLOYMENT_DISABLED)");
});

test("a host that won't answer is dead, not a crash", async () => {
  const f = fakeFetch({ "https://gone.test/": new TypeError("fetch failed") });
  const r = await checkLink("https://gone.test/", f);
  assert.equal(r.verdict, "dead");
  assert.equal(r.status, 0);
});

test("checkLinks keeps each link's place; the report names the dead ones", async () => {
  const f = fakeFetch({
    "https://ok.test/": { status: 200 },
    "https://gone.test/": { status: 404 },
    "https://in.test/": { status: 999 },
  });
  const results = await checkLinks(
    [
      { url: "https://ok.test/", where: "a" },
      { url: "https://gone.test/", where: "projects[2].links.code" },
      { url: "https://in.test/", where: "links.linkedin.href" },
    ],
    { fetchImpl: f, concurrency: 2 },
  );
  assert.deepEqual(
    results.map((r) => [r.where, r.verdict]),
    [
      ["a", "ok"],
      ["projects[2].links.code", "dead"],
      ["links.linkedin.href", "unverified"],
    ],
  );
  const md = report(results, new Date("2026-12-25T20:00:00Z"));
  assert.match(md, /1 of 3 outbound links on the site are dead/);
  assert.match(
    md,
    /\| https:\/\/gone\.test\/ \| status 404 \| `projects\[2\]\.links\.code` \|/,
  );
  assert.match(md, /Not verified .*https:\/\/in\.test\//);
});
