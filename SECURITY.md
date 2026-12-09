# Reporting a security issue

Please do not open a public issue for a vulnerability.

Email **berke@beremaran.com** with:

- what you found, in one paragraph;
- the commit SHA, tag, or image digest you observed it on;
- a minimal reproduction against a target you own or have permission to
  test;
- what you think the impact is.

I will acknowledge within a few days. If the report is real I will fix it and
credit you in the release notes unless you prefer otherwise.

## Scope

Harvester is a service that makes outbound requests on behalf of whoever
calls it, drives a real browser, and holds whatever a page hands it. The
findings that matter most here:

- **Ways to make it request something it was not asked to.** The host
  allowlist is the control; a bypass is a genuine vulnerability, not a
  configuration question.
- **Ways to reach `/render` or `/bot-check` without the bearer token**,
  including through the static-file fallback, which answers unmatched `GET`
  requests with `index.html`.
- **Credential or cookie leakage** — a proxy password reaching a response, a
  log, or a metrics label; a cookie from one origin appearing in another
  origin's replay kit.
- **Unbounded resource use** reachable from a single request.

## Out of scope

- The fact that the service can render arbitrary URLs. That is what it does.
  Deployment guidance for keeping it private is in the README, and a
  misconfigured deployment is not a vulnerability in the code.
- Findings against third-party services Harvester probes, or against the
  browsers and detectors it references. Report those to them.
- Dependency advisories already published by Dependabot or the npm audit.

## A note on the bug report form

The issue template asks you to redact logs, URLs, cookies, and headers. That
is not bureaucratic: a render response contains live session cookies, and
pasting one into a public issue is how a session gets stolen. Same goes for
the reproduction — use a target you control.
