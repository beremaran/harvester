# Contributing

Thanks for taking a look. This is a small service — about 2,800 lines of
TypeScript across `src/`, `web/`, and `test/` — so the bar for a change is
mostly "does it earn its place".

## Before you open a pull request

Open an issue first for anything that changes behaviour or adds a dependency.
A two-paragraph issue is cheaper for both of us than a pull request that goes
nowhere.

For anything security-shaped, read [SECURITY.md](SECURITY.md) instead. Do not
file it as an issue.

## Setting up

```console
$ npm install
$ npx playwright install --with-deps chrome
$ npm run dev
```

`npm run dev` starts the API on `:8082` and the playground on `:5173`. The
playground proxies `/render`, `/bot-check`, and `/health` to the API, so you
do not need to configure a base URL.

You need a Chrome to render with. `BROWSER_CHANNEL` selects it and
`BROWSER_EXECUTABLE_PATH` overrides the channel entirely — the Docker image
uses that to point at whichever browser its architecture actually got.

## Running the checks

```console
$ npm run lint           # oxlint
$ npm run format         # prettier --write
$ npm run check          # typecheck server and playground
$ npm test               # node:test via tsx
$ npm run build          # tsc + vite build
```

CI runs all five. Run them locally before pushing; a red CI run is the most
expensive way to find out about a formatting nit.

## Rules the test suite enforces

`test/repo/contracts.test.ts` walks every source file and fails the build if
any of these are broken. They are enforced because they were violated before,
and prose did not hold:

- **Metrics labels are a fixed set.** Only `outcome`, `vendor`, `reason`,
  `check`, `status`, and `version` may appear. A label whose values come from
  a request is an unbounded series, and unbounded series are how a metrics
  endpoint takes down a Prometheus server.
- **Only the Playwright adapter imports Playwright.** `src/browser/` and
  `src/render/page-renderer.ts` are the boundary. Everything above it takes a
  provider interface, which is what lets the test suite run without a
  browser.
- **The playground never imports Node.** `web/` is bundled for the browser;
  a stray `node:` import there is a build-time surprise at best.
- **The domain layer is types only.** `@domain/*` aliases point at
  `src/` so the UI and the server share one definition of a render request.
  They must stay type-only or the browser bundle gains server code.

## Tests need no browser

Keep it that way where you can. The renderer is tested through a fake
`BrowserProvider`; the HTTP layer through a real Fastify with stubbed
dependencies. The one exception is the host-allowlist test, which launches a
real Chromium against a local `node:http` server, because the behaviour it
covers — Chromium following a redirect past a Playwright route — cannot be
faked without faking the thing under test.

If your change needs a real browser to verify, say so in the pull request
rather than adding a browser-dependent test to the default suite.

## Conventions

- **Conventional Commits.** `feat:`, `fix:`, `perf:`, `refactor:`, `test:`,
  `chore:`, with an optional scope: `fix(render): …`.
- **Explain why, not what.** The comments worth keeping in this codebase are
  the ones that record a constraint you could not see from the code — why CDP
  instead of routes, why a rating of `0` is not a warning, why a failed probe
  is not the same as a missing one. Write those down.
- **No new dependencies without a reason in the issue.** The dependency list
  is short on purpose.

## Pull requests

Fill in the template. Say what changed, how you verified it, and what you
deliberately did not do. Small pull requests get merged faster than large
ones, and a pull request that does one thing can be reverted if it has to be.
