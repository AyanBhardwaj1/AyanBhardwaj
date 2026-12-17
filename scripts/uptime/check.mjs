// Uptime check for the live site: a few key routes must answer as expected.
// Plain ESM with no dependencies, so the scheduled workflow runs it with bare
// Node and the unit tests import it directly (scripts/unit/uptime.test.mts).

export const SITE = "https://ayan-bhardwaj.vercel.app";

/**
 * What "up" means. Each route has the status it must return and, for pages,
 * a marker the HTML must contain (so an error page served with 200 still
 * counts as down).
 */
export const ROUTES = [
  { path: "/", status: 200, marker: "Ayan Bhardwaj" },
  { path: "/cv", status: 200, marker: "Ayan Bhardwaj" },
  { path: "/projects/youbank", status: 200, marker: "YouBank" },
  { path: "/Ayan_Bhardwaj_Resume.pdf", status: 200, type: "application/pdf" },
  { path: "/uptime-check-missing-page", status: 404 },
];

const TIMEOUT_MS = 15_000;

/**
 * Checks one route. Never throws: network errors and timeouts come back as
 * a failed result with a reason. Vercel's own error code (x-vercel-error,
 * e.g. DEPLOYMENT_DISABLED) is included, since it says why a site is down.
 */
export async function checkRoute(base, route, fetchImpl = fetch) {
  const url = base.replace(/\/$/, "") + route.path;
  let res;
  try {
    res = await fetchImpl(url, {
      redirect: "follow",
      headers: { "user-agent": "ayan-bhardwaj-uptime-check" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const why = e instanceof Error ? e.name || e.message : String(e);
    return {
      path: route.path,
      ok: false,
      status: 0,
      reason: why === "TimeoutError" ? "timed out" : `request failed (${why})`,
    };
  }
  const vercelError = res.headers.get("x-vercel-error");
  const fail = (reason) => ({
    path: route.path,
    ok: false,
    status: res.status,
    reason: vercelError ? `${reason} (${vercelError})` : reason,
  });
  if (res.status !== route.status)
    return fail(`status ${res.status}, want ${route.status}`);
  if (route.type) {
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes(route.type))
      return fail(`content-type ${type || "none"}`);
  }
  if (route.marker) {
    const body = await res.text();
    if (!body.includes(route.marker))
      return fail(`page is missing "${route.marker}"`);
  }
  return { path: route.path, ok: true, status: res.status, reason: "" };
}

/**
 * Checks every route; a failure is retried once after a pause, so a single
 * blip doesn't open an issue.
 */
export async function checkAll(
  base = SITE,
  { fetchImpl = fetch, routes = ROUTES, retryDelayMs = 20_000 } = {},
) {
  const first = await Promise.all(
    routes.map((r) => checkRoute(base, r, fetchImpl)),
  );
  if (first.every((r) => r.ok)) return first;
  await new Promise((done) => setTimeout(done, retryDelayMs));
  return Promise.all(
    routes.map((r, i) =>
      first[i].ok ? first[i] : checkRoute(base, r, fetchImpl),
    ),
  );
}

/** A short Markdown report (issue body and job summary). */
export function report(base, results, when = new Date()) {
  const down = results.filter((r) => !r.ok);
  const head = down.length
    ? `**${base} is down**: ${down.length} of ${results.length} checks failed.`
    : `**${base} is up**: all ${results.length} checks passed.`;
  const rows = results.map(
    (r) =>
      `| \`${r.path}\` | ${r.ok ? "ok" : "FAIL"} | ${r.status || "-"} | ${r.reason || ""} |`,
  );
  const hint = down.some((r) => /DEPLOYMENT_DISABLED/.test(r.reason))
    ? "\nVercel says DEPLOYMENT_DISABLED: the account has switched the site off (usually a plan or usage limit). Check the Vercel dashboard's Usage and Billing pages.\n"
    : "";
  return [
    head,
    "",
    "| Route | Result | Status | Reason |",
    "| --- | --- | --- | --- |",
    ...rows,
    hint,
    `Checked ${when.toISOString()} by the uptime workflow.`,
  ].join("\n");
}
