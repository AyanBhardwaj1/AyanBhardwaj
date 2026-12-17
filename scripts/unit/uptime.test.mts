// The uptime check's verdicts (scripts/uptime/check.mjs), with a fake fetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAll, checkRoute, report } from "../uptime/check.mjs";

type Reply = {
  status: number;
  body?: string;
  headers?: Record<string, string>;
};

/** A fetch that answers from a table of path -> reply (or Error to throw). */
function fakeFetch(table: Record<string, Reply | Error | Reply[]>) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    let reply = table[path];
    if (Array.isArray(reply)) reply = reply.shift() as Reply;
    if (reply instanceof Error) throw reply;
    if (!reply) throw new Error(`no fake reply for ${path}`);
    return new Response(reply.body ?? "", {
      status: reply.status,
      headers: reply.headers,
    });
  };
  return Object.assign(fn, { calls }) as unknown as typeof fetch & {
    calls: string[];
  };
}

const BASE = "https://example.test";

test("a page with its marker is up", async () => {
  const f = fakeFetch({ "/": { status: 200, body: "<h1>Ayan Bhardwaj</h1>" } });
  const r = await checkRoute(
    BASE,
    { path: "/", status: 200, marker: "Ayan" },
    f,
  );
  assert.deepEqual(r, { path: "/", ok: true, status: 200, reason: "" });
});

test("a disabled Vercel deployment is down, with Vercel's reason", async () => {
  const f = fakeFetch({
    "/": {
      status: 402,
      body: "Payment required",
      headers: { "x-vercel-error": "DEPLOYMENT_DISABLED" },
    },
  });
  const r = await checkRoute(BASE, { path: "/", status: 200 }, f);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "status 402, want 200 (DEPLOYMENT_DISABLED)");
});

test("a 200 page without its marker is down", async () => {
  const f = fakeFetch({ "/cv": { status: 200, body: "Something went wrong" } });
  const r = await checkRoute(
    BASE,
    { path: "/cv", status: 200, marker: "Ayan Bhardwaj" },
    f,
  );
  assert.equal(r.ok, false);
  assert.match(r.reason, /missing "Ayan Bhardwaj"/);
});

test("a file must have its content type", async () => {
  const f = fakeFetch({
    "/r.pdf": { status: 200, headers: { "content-type": "text/html" } },
  });
  const r = await checkRoute(
    BASE,
    { path: "/r.pdf", status: 200, type: "application/pdf" },
    f,
  );
  assert.equal(r.ok, false);
  assert.match(r.reason, /content-type text\/html/);
});

test("a missing page must really 404", async () => {
  const f = fakeFetch({ "/nope": { status: 404 } });
  const r = await checkRoute(BASE, { path: "/nope", status: 404 }, f);
  assert.equal(r.ok, true);
});

test("network errors are a failed check, not a crash", async () => {
  const f = fakeFetch({ "/": new TypeError("fetch failed") });
  const r = await checkRoute(BASE, { path: "/", status: 200 }, f);
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
  assert.match(r.reason, /request failed/);
});

test("one blip is retried once; only failed routes are fetched again", async () => {
  const f = fakeFetch({
    "/a": { status: 200 },
    "/b": [{ status: 503 }, { status: 200 }],
  });
  const results = await checkAll(BASE, {
    fetchImpl: f,
    routes: [
      { path: "/a", status: 200 },
      { path: "/b", status: 200 },
    ],
    retryDelayMs: 0,
  });
  assert.ok(results.every((r) => r.ok));
  assert.deepEqual(f.calls, ["/a", "/b", "/b"]);
});

test("the report names the failures and explains DEPLOYMENT_DISABLED", () => {
  const md = report(
    BASE,
    [
      {
        path: "/",
        ok: false,
        status: 402,
        reason: "status 402, want 200 (DEPLOYMENT_DISABLED)",
      },
      { path: "/cv", ok: true, status: 200, reason: "" },
    ],
    new Date("2026-12-17T20:00:00Z"),
  );
  assert.match(md, /is down\*\*: 1 of 2 checks failed/);
  assert.match(md, /\| `\/` \| FAIL \| 402 \|/);
  assert.match(md, /Usage and Billing/);
  assert.match(md, /2026-12-17T20:00:00.000Z/);
});
