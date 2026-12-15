# Harvester

A self-hosted service that loads a page in a real Chrome and hands back
everything a non-browser HTTP client needs to fetch the same page again: the
rendered HTML, the request headers in the order Chrome actually sent them, the
cookies, the protocol the connection negotiated, and a ready-to-paste
`curl-impersonate` command or `tls-client` profile.

It also reports when a bot defence got in the way, and which vendor did it.

```
POST /render  {"url": "https://example.com"}
  → { html, status, title, finalUrl,
      requestHeaders, responseHeaders, cookies,
      blocking: { outcome, vendor, signals },
      scraper:  { headers, headerOrder, cookieHeader,
                  protocol, tls, tlsClient, curlImpersonate } }
```

## What a render returns

`blocking` is a verdict, not a guess:

| outcome | meaning |
| --- | --- |
| `served` | the page arrived; the defence was present and let us through |
| `challenged` | an interstitial or a challenge page answered instead of content |
| `blocked` | a refusal status, or no content at all |

`vendor` names the defence when a signature matched — Akamai Bot Manager,
Cloudflare Bot Management, DataDome, Imperva, or PerimeterX/HUMAN — and
`signals` lists the evidence behind the call, each tagged with where it came
from (`status`, `cookie`, `header`, or `body`). A vendor cookie on a `200` is
routine, so it is reported as a signal rather than escalated to `blocked`.

`scraper` is the replay kit. It carries:

- `headers` — the request headers a client can resend, minus the ones a real
  HTTP client has to own itself (`host`, `content-length`, `connection`,
  `accept-encoding`, and the conditional/cache validators). Those are listed
  separately under `clientOwnedHeaders`, with the reason for each.
- `headerOrder` — the order to send them in. CDP hands request headers back
  alphabetised, and alphabetical order is itself a tell, so Chrome's document
  order is reconstructed explicitly.
- `protocol` — `h2`, `http/1.1`, or `unknown`, read from the navigation timing
  entry. It is measured, never defaulted: a missing measurement stays
  `unknown` rather than being rounded up to `h2`.
- `tls` — Chrome's TLS 1.3 cipher, curve, signature-algorithm and HTTP/2
  settings for the running major version. This is version-based reference
  data, not a measurement of this connection, and the payload says so.
- `tlsClient` — the same profile shaped for
  [`bogdanfinn/tls-client`](https://github.com/bogdanfinn/tls-client), with
  randomised TLS extension order.
- `curlImpersonate` — an equivalent `curl_chrome<N> -H '…' <url>` invocation,
  shell-quoted, for
  [`curl-impersonate`](https://github.com/epi052/curl-impersonate).

When the render left through a proxy, `scraper.proxy` names the egress so the
replay can leave from the same IP. Credentials are never included: with an
environment-configured proxy they belong to the operator, not to whoever
called `/render`.

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | open | `{status, version, active, pending}` |
| `GET` | `/metrics` | open | Prometheus text format |
| `POST` | `/render` | bearer if `API_KEY` is set | render a URL |
| `POST` | `/bot-check/:id` | bearer if `API_KEY` is set | run a detector check |
| `GET` | `/` | public | the playground UI |

`/health` and `/metrics` stay open so a load balancer and a Prometheus scrape
never need a token. Everything else is behind `API_KEY` when it is set,
compared in constant time.

`POST /render` accepts:

```jsonc
{
  "url": "https://example.com",   // required, http(s) only
  "timeoutMs": 30000,             // 1000–60000, clamped
  "screenshot": false,            // full-page PNG, base64
  "waitForSelector": ".loaded",   // optional
  "proxy": { "server": "http://host:3128", "username": "…", "password": "…" },
  "extraHeaders": { "accept": "application/json" }
}
```

Unknown properties are rejected. Oversized bodies, header counts, and header
lengths are capped by schema rather than by trust.

`POST /bot-check/:id` takes one of `rebrowser`, `sannysoft`, `deviceinfo`, or
`browserleaks`, and returns per-check evaluations, a screenshot, and timing.

## Quick start

With Docker:

```console
$ docker compose up --build
$ open http://localhost:8082
```

Locally, against a Chrome you install yourself:

```console
$ npm install
$ npx playwright install --with-deps chrome
$ npm run dev          # API on :8082, playground on :5173
```

The published image carries its own browser, so Docker needs nothing else.

## Configuration

Every knob is an environment variable; there is no config file.

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8082` | |
| `RENDER_CONCURRENCY` | `3` | `p-limit` slots shared by `/render` and `/bot-check` |
| `BROWSER_CHANNEL` | `chrome` | ignored when an executable path is set |
| `BROWSER_EXECUTABLE_PATH` | — | takes precedence over the channel |
| `HEADLESS` | `true` | headless unless exactly `false` |
| `LOCALE` | `en-US` | |
| `TIMEZONE` | `UTC` | |
| `VIEWPORT_WIDTH` / `VIEWPORT_HEIGHT` | `1440` / `900` | also the launch window size |
| `USER_AGENT` | — | overrides the probed stealth user agent |
| `PROXY_SERVER` | — | default egress for every render |
| `PROXY_USERNAME` / `PROXY_PASSWORD` / `PROXY_BYPASS` | — | with `PROXY_SERVER` |
| `API_KEY` | — | when set, `/render` and `/bot-check` require it |
| `ALLOWED_HOSTS` | — | comma-separated; empty allows any host |
| `APP_VERSION` | — | stamped by the release workflow, reported by `/health` |

Set `ALLOWED_HOSTS` before the service is reachable by anyone who should not
be driving it. With the list empty, anyone who can reach the port can render
any URL through it.

## How it works

**One browser, cached contexts.** A single Chromium is launched lazily and
shared. Each render gets a `BrowserContext` keyed on origin plus proxy
identity: a fresh context per request would mean an empty cookie jar every
time, so consent and region interstitials re-fire and no session is ever
established. Keying on the proxy keeps a session pinned to the exit IP that
started it. Contexts are reference-counted, expire after five idle minutes,
and evict oldest-first when the cache fills.

**The host allowlist is enforced in the browser, not in front of it.** When
`ALLOWED_HOSTS` is set, `/render` opens a CDP session and gates every request
with `Fetch.requestPaused`. Chromium follows redirects internally without
passing them through Playwright route handlers, so the check has to happen
before the browser sends the request — otherwise a compliant first hop can
redirect the service somewhere it was never asked to go.

**The browser dies loudly or not at all.** A disconnected browser clears the
cached launch promise and flips `harvester_browser_up` to `0`. Without that, a
crashed Chrome is silent: the resolved promise stays cached and every later
render is handed a corpse.

**Stealth is a list of specific tells, each addressed.** `--disable-blink-features=AutomationControlled`
for `navigator.webdriver`, a `HeadlessChrome` → `Chrome` rewrite that keeps
user-agent and client hints consistent, WebGL vendor and renderer strings
normalised across the window *and* any worker built from a blob URL, and
Playwright's own `__pwInitScripts` marker removed. The proxy wrapping those
WebGL getters reproduces V8's cyclic-prototype check, because detectors probe
for bare proxies by tripping exactly that check.

## Why `rebrowser-playwright`

The dependency is an npm alias:

```json
"playwright": "npm:rebrowser-playwright@1.64.102"
```

so every import in `src/` says `playwright` and nothing in the codebase knows
it is a fork. The fork exists because stock Playwright leaks in ways a
detector can read — most importantly the `UtilityScript` wrapper it injects
into every page, whose function name is a direct automation signal.
`rebrowser-playwright` renames that wrapper to a random per-process name,
which is what lets the `rebrowser` bot check pass its own runtime-leak test.

The fork has a cost, and it is documented where it bites: its patched
`frames._context` resolves `undefined` instead of rejecting when a
`addScriptToEvaluateOnNewDocument` call fails. That once made the replay kit
assert a negotiated protocol nothing had ever negotiated, which is why
`negotiatedProtocol` distinguishes a failed probe from a missing entry.

## Bot checks

`POST /bot-check/:id` runs a real page against a public detector and reports
what it saw, so you can watch a stealth change move a score rather than
trusting that it did.

| `id` | target |
| --- | --- |
| `rebrowser` | `bot-detector.rebrowser.net` |
| `sannysoft` | `bot.sannysoft.com` |
| `deviceinfo` | `deviceandbrowserinfo.com/are_you_a_bot` |
| `browserleaks` | `browserleaks.com/javascript` |

The `rebrowser` check deliberately triggers two of that detector's leak tests
by calling into the runtime it is testing. A rating of `0` is reported as
`info`, not `warn`: those are safe, dormant leak tests, and calling them
warnings misreports the result.

## Metrics

Twelve `harvester_*` series — render counts and durations by outcome, blocking
counts by vendor, rejections by reason, browser launch outcomes and liveness,
bot-check verdicts, and live queue depth.

Every bounded label series is created at zero from boot. A series that first
appears when something breaks is missing from the dashboard until the first
incident, which is exactly when you want it. The `vendor` label is the
exception: its values come from what the defences reveal, not from us.

## Development

```console
$ npm run lint           # oxlint
$ npm run format:check   # prettier
$ npm run check          # typecheck server and playground
$ npm test               # 85 tests, node:test via tsx
$ npm run build          # tsc + vite build
```

Tests need no browser. The renderer is exercised through a fake
`BrowserProvider`, the HTTP layer through a real Fastify with stubbed
dependencies, and only the host-allowlist test launches a real Chromium,
against a local server.

`test/repo/contracts.test.ts` enforces the rules that used to live only in
prose: the metrics label contract, the rule that only the Playwright adapter
may import Playwright, that the playground never imports Node, and the
type-only domain boundary shared with the server.

## Scope

Harvester is a building block for bot and AI automation that needs a real
browser. It loads a page in Chrome, works through whatever bot defence is in
the way, and returns the session that Chrome established — cookies, headers,
and a TLS profile — so an automated client can fetch the same page again
without one. Those cookies are the ones its own browser session picked up while
working through the challenge; Harvester does not collect anything from other
people's sessions.

It suits the jobs that need a real browser: automated testing, monitoring, and
reproducing a request you already made. Run it on a network you control, set
`API_KEY` and `ALLOWED_HOSTS` before the port is reachable, and point it only
at targets you are authorised to test.

## Licence

MIT — see [LICENSE](LICENSE).
