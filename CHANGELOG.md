# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.2] - 2026-07-27

### Fixed

- Dropped the conditional and cache validators (`if-none-match`,
  `if-modified-since`, `if-match`, `if-unmodified-since`, `if-range`) from the
  replay headers. Contexts are cached per origin and keep an HTTP cache, so
  the second render of an origin is a revalidation and Chrome attaches
  `if-none-match`. A replay is a fresh request, not a revalidation: inheriting
  the validator draws a bodiless `304`, or — for a consumer that allowlists
  replay headers — rejects the whole capture. The first capture of an origin
  succeeded and every later one failed, which read as intermittent rather than
  as cache state.

## [1.5.1] - 2026-07-27

### Fixed

- A render now fails when the page execution world is unavailable instead of
  shipping a guessed protocol. `rebrowser-playwright`'s patched
  `frames._context` resolves `undefined` rather than rejecting when
  `Page.addScriptToEvaluateOnNewDocument` fails, so `page.evaluate` failed,
  the protocol probe flattened the failure to an empty string, and the
  caller's `|| "h2"` asserted a protocol nothing had negotiated. The handoff
  shipped that guess, and replaying a mismatch is exactly what an edge closes
  a connection on — the session passed capture and failed every replay.
  `negotiatedProtocol` now distinguishes a failed probe from a missing
  measurement.

## [1.5.0] - 2026-07-27

### Added

- Prometheus metrics on `/metrics`: render counts and durations by outcome,
  blocking counts by vendor, rejections by reason, browser launch outcomes and
  liveness, bot-check verdicts and durations, and live render-queue depth.
  Every bounded label series is created at zero from boot, so a dashboard is
  complete before the first incident rather than after it.
- Detection of a disconnected browser. A crashed Chrome now clears the cached
  launch promise and sets `harvester_browser_up` to `0`; previously the
  resolved promise stayed cached and every later render was handed a dead
  browser.

## [1.4.0] - 2026-07-26

### Added

- `linux/arm64` images. Google publishes Chrome for Linux on x86-64 only, so
  the arm64 image installs Debian's Chromium instead and points
  `BROWSER_EXECUTABLE_PATH` at it. The amd64 image keeps real Google Chrome.

## [1.3.0] - 2026-07-26

### Added

- `extraHeaders` on `/render`, for targets that expect a specific `accept` or
  a custom header on every request. Headers a browser context must own itself
  are rejected rather than forwarded.
- Optional bearer authentication via `API_KEY`, compared in constant time.
  `/health` and `/metrics` stay open so probes and scrapes need no token.
- `ALLOWED_HOSTS`, a hostname allowlist for render targets, so the service can
  be locked down instead of acting as an open render proxy.

### Fixed

- The server now starts without `docker run --init`. The container runs under
  `tini` as PID 1 so that `xvfb-run`'s readiness handshake is received.

## [1.2.0] - 2026-07-26

### Added

- Proxy support. `PROXY_SERVER` sets the default egress for every render, and
  a `/render` request may override it per call. `http`, `https`, `socks4`, and
  `socks5` are accepted. Render contexts are keyed on proxy identity, so a
  session stays pinned to the exit IP that started it. Credentials embedded in
  a proxy URL are lifted out before the browser sees it, and are never
  returned in a response or a replay kit.

## [1.1.1] - 2026-07-25

### Fixed

- The release smoke test checked the git tag rather than the image tag, so it
  passed against an image that had never been pushed.

## [1.1.0] - 2026-07-25

### Added

- Versioning and release automation, with published container images and
  `APP_VERSION` stamped into the build so `/health` and `harvester_build_info`
  report the released version.

## 1.0.0 - 2026-07-25

### Added

- Initial release. A browser-based rendering service: load a URL in a real
  Chrome through `rebrowser-playwright`, and get back the rendered page, the
  request and response headers, the cookies, a bot-defence verdict, and a
  replay kit for a non-browser HTTP client.
- A React playground for driving renders and bot checks from a browser.
- Bot checks against four public detectors, so a stealth change can be
  measured rather than assumed.
