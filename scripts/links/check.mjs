// Dead-link check for the site's outbound links: GitHub repos, live demos,
// company sites, profiles. Plain ESM with no dependencies; the CLI
// (scripts/links/run.mts) feeds it the URLs in src/content/content.ts and the
// unit tests (scripts/unit/links.test.mts) drive it with a fake fetch.

/**
 * Every http(s) URL in a content tree, with where it was found
 * (e.g. "projects[3].links.live"), deduplicated by URL in first-seen order.
 */
export function collectLinks(tree, at = "") {
  const seen = new Map();
  const walk = (value, path) => {
    if (typeof value === "string") {
      if (/^https?:\/\//.test(value) && !seen.has(value))
        seen.set(value, { url: value, where: path });
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`));
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value))
        walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(tree, at);
  return [...seen.values()];
}

/**
 * A status code's verdict. 401/403/429 (and LinkedIn's 999) usually mean a
 * site refuses robots, not that the page is gone: "unverified", which never
 * fails the check. Gone or broken (404, 410, 402 like Vercel's
 * DEPLOYMENT_DISABLED, 5xx) is "dead".
 */
export function verdict(status) {
  if (status >= 200 && status < 400) return "ok";
  if ([401, 403, 429, 999].includes(status)) return "unverified";
  return "dead";
}

const TIMEOUT_MS = 20_000;

async function request(url, method, fetchImpl) {
  return fetchImpl(url, {
    method,
    redirect: "follow",
    headers: {
      "user-agent":
        "Mozilla/5.0 (compatible; ayan-bhardwaj-link-check; +https://ayan-bhardwaj.vercel.app)",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/**
 * Checks one URL: HEAD first, then GET when a server rejects or mishandles
 * HEAD. Never throws; a network failure is "dead" with a reason.
 */
export async function checkLink(url, fetchImpl = fetch) {
  let res;
  try {
    res = await request(url, "HEAD", fetchImpl);
    if (verdict(res.status) !== "ok")
      res = await request(url, "GET", fetchImpl);
  } catch {
    try {
      res = await request(url, "GET", fetchImpl);
    } catch (e) {
      const why = e instanceof Error ? e.name || e.message : String(e);
      return {
        url,
        status: 0,
        verdict: "dead",
        reason:
          why === "TimeoutError" ? "timed out" : `request failed (${why})`,
      };
    }
  }
  const v = verdict(res.status);
  const vercel = res.headers.get("x-vercel-error");
  return {
    url,
    status: res.status,
    verdict: v,
    reason:
      v === "ok"
        ? ""
        : `status ${res.status}${vercel ? ` (${vercel})` : ""}${v === "unverified" ? ", the site refuses robots" : ""}`,
  };
}

/** Checks every link, a few at a time, and keeps each link's location. */
export async function checkLinks(
  links,
  { fetchImpl = fetch, concurrency = 6 } = {},
) {
  const out = new Array(links.length);
  let next = 0;
  const worker = async () => {
    while (next < links.length) {
      const i = next++;
      out[i] = {
        ...(await checkLink(links[i].url, fetchImpl)),
        where: links[i].where,
      };
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}

/** A Markdown report (issue body and job summary). */
export function report(results, when = new Date()) {
  const dead = results.filter((r) => r.verdict === "dead");
  const unverified = results.filter((r) => r.verdict === "unverified");
  const row = (r) => `| ${r.url} | ${r.reason} | \`${r.where}\` |`;
  const lines = [
    dead.length
      ? `**${dead.length} of ${results.length} outbound links on the site are dead.**`
      : `**All ${results.length} outbound links work**${unverified.length ? ` (${unverified.length} could not be verified)` : ""}.`,
  ];
  if (dead.length)
    lines.push(
      "",
      "| Link | Problem | In src/content |",
      "| --- | --- | --- |",
      ...dead.map(row),
    );
  if (dead.some((r) => /DEPLOYMENT_DISABLED/.test(r.reason)))
    lines.push(
      "",
      "DEPLOYMENT_DISABLED: Vercel has switched that project off (usually a plan or usage limit on the account).",
    );
  if (unverified.length)
    lines.push(
      "",
      `Not verified (the site refuses robots): ${unverified.map((r) => r.url).join(", ")}.`,
    );
  lines.push("", `Checked ${when.toISOString()} by the link-check workflow.`);
  return lines.join("\n");
}
