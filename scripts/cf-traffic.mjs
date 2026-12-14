// A read-only traffic report for webrunner.dev, printed as Markdown
// (docs/cloudflare-metrics.md). It reads Cloudflare's GraphQL Analytics API:
// the Worker's invocations and the zone's requests to the site's host.
//   npm run cf:traffic               — the last 7 days
//   npm run cf:traffic -- --days 30  — up to 30, the zone's retention on Free
// Token: CLOUDFLARE_API_TOKEN if set, else the one `wrangler login` keeps
// (`wrangler auth token`). Either needs Account Analytics and Zone Analytics
// read access; nothing here writes.
import { execFileSync } from "node:child_process"

const ZONE = "webrunner.dev"
const HOST = "webrunner.dev"
const WORKER = "webrunner"
const API = "https://api.cloudflare.com/client/v4"

const daysArg = process.argv.indexOf("--days")
const days = daysArg === -1 ? 7 : Number(process.argv[daysArg + 1])
if (!Number.isInteger(days) || days < 1 || days > 30) {
  console.error("cf-traffic: --days takes a whole number from 1 to 30")
  process.exit(1)
}
const until = new Date()
const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000)

function token() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN
  const out = execFileSync("npx", ["wrangler", "auth", "token", "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    shell: process.platform === "win32",
  })
  return JSON.parse(out).token
}
const headers = {
  Authorization: `Bearer ${token()}`,
  "Content-Type": "application/json",
}

async function call(path, init) {
  const response = await fetch(`${API}${path}`, { headers, ...init })
  const body = await response.json()
  const errors = body.errors ?? []
  if (!response.ok || errors.length > 0 || body.success === false) {
    throw new Error(`${path}: ${JSON.stringify(errors)}`)
  }
  return body
}

const graphql = (query, variables) =>
  call("/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  }).then((body) => body.data.viewer)

const { result: zones } = await call(`/zones?name=${ZONE}`)
if (zones.length === 0) throw new Error(`no access to the zone ${ZONE}`)
const zoneTag = zones[0].id
const accountTag = zones[0].account.id
const range = { since: since.toISOString(), until: until.toISOString() }

const workerQuery = `query ($account: String!, $since: Time!, $until: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 1000, filter: {
      scriptName: "${WORKER}", datetime_geq: $since, datetime_lt: $until
    }) {
      sum { requests errors }
      quantiles { cpuTimeP50 cpuTimeP99 }
      dimensions { date status }
    }
  } }
}`

// One query per breakdown: Free zones get sampled aggregates only, no ASN and
// no single requests (docs/cloudflare-metrics.md).
const zoneQuery = (dimensions, filter, limit) => `query (
  $zone: String!, $since: Time!, $until: Time!
) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: ${limit}, orderBy: [count_DESC], filter: {
      clientRequestHTTPHost: "${HOST}", datetime_geq: $since, datetime_lt: $until
      ${filter}
    }) { count dimensions { ${dimensions} } }
  } }
}`
const zoneGroups = (dimensions, filter = "", limit = 100) =>
  graphql(zoneQuery(dimensions, filter, limit), {
    zone: zoneTag,
    ...range,
  }).then((viewer) => viewer.zones[0].httpRequestsAdaptiveGroups)

const [worker, byDay, byStatus, notFound, countries] = await Promise.all([
  graphql(workerQuery, { account: accountTag, ...range }).then(
    (viewer) => viewer.accounts[0].workersInvocationsAdaptive
  ),
  zoneGroups("date"),
  zoneGroups("edgeResponseStatus securityAction securitySource"),
  zoneGroups("clientRequestPath", "edgeResponseStatus: 404", 25),
  zoneGroups("clientCountryName", "", 10),
])

// A path is the client's text: keep it from breaking the table.
const code = (text) =>
  "`" + String(text).replaceAll("`", "'").replaceAll("|", "\\|") + "`"
const ms = (microseconds) => (microseconds / 1000).toFixed(1)
const table = (head, rows) =>
  [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n")

const workerDays = new Map()
for (const row of worker) {
  const day = workerDays.get(row.dimensions.date) ?? {
    requests: 0,
    errors: 0,
    statuses: [],
    p50: 0,
    p99: 0,
  }
  day.requests += row.sum.requests
  day.errors += row.sum.errors
  if (row.dimensions.status !== "success") {
    day.statuses.push(`${row.dimensions.status} ${row.sum.requests}`)
  }
  // CPU time of the successful invocations.
  if (row.dimensions.status === "success") {
    day.p50 = row.quantiles.cpuTimeP50
    day.p99 = row.quantiles.cpuTimeP99
  }
  workerDays.set(row.dimensions.date, day)
}
const zoneDays = new Map(byDay.map((row) => [row.dimensions.date, row.count]))
const dates = [...new Set([...workerDays.keys(), ...zoneDays.keys()])].sort()

const blocked = byStatus.filter(
  (row) => row.dimensions.securityAction !== "unknown"
)
const total = byStatus.reduce((sum, row) => sum + row.count, 0)

console.log(`# ${HOST}: traffic ${range.since.slice(0, 16)} – ${range.until.slice(0, 16)} UTC

Zone numbers are Cloudflare's sampled estimates. Requests the WAF blocks never reach the Worker.

## By day

${table(
  [
    "Date",
    "Zone requests",
    "Worker invocations",
    "Worker errors",
    "Not success",
    "CPU p50 / p99, ms",
  ],
  dates.map((date) => {
    const day = workerDays.get(date)
    return [
      date,
      zoneDays.get(date) ?? 0,
      day?.requests ?? 0,
      day?.errors ?? 0,
      day?.statuses.join(", ") || "—",
      day ? `${ms(day.p50)} / ${ms(day.p99)}` : "—",
    ]
  })
)}

## Responses

${total} requests to ${HOST}.

${table(
  ["Status", "Security action", "Source", "Requests"],
  byStatus.map(({ count, dimensions: d }) => [
    d.edgeResponseStatus,
    d.securityAction === "unknown" ? "—" : d.securityAction,
    d.securitySource || "—",
    count,
  ])
)}

Blocked or challenged at the edge: ${blocked.reduce((sum, row) => sum + row.count, 0)}.

## Top 404 paths

Probes that got past the WAF. A family that keeps coming back is a candidate for the zone's custom rule (docs/security/cloudflare.md).

${table(
  ["Path", "Requests"],
  notFound.map(({ count, dimensions: d }) => [code(d.clientRequestPath), count])
)}

## Countries

${table(
  ["Country", "Requests"],
  countries.map(({ count, dimensions: d }) => [
    d.clientCountryName || "—",
    count,
  ])
)}`)
