import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BotCheckRunner } from "../../src/bot-check/playwright-bot-check-runner.js";
import type { PageRenderer } from "../../src/render/page-renderer.js";
import type { BotCheckResult } from "../../src/bot-check/bot-checks.js";
import {
    RenderHostNotAllowedError,
    type RenderResult
} from "../../src/render/rendering.js";
import { buildScraperHandoff } from "../../src/render/scraper-handoff.js";
import { createHttpServer } from "../../src/http/create-http-server.js";

const renderResult: RenderResult = {
    url: "https://example.com",
    finalUrl: "https://example.com/",
    status: 200,
    title: "Example",
    html: "<html></html>",
    requestHeaders: { "user-agent": "Chrome/133.0.0.0" },
    responseHeaders: {},
    cookies: [],
    blocking: { outcome: "served", vendor: "unknown", signals: [] },
    scraper: buildScraperHandoff({
        finalUrl: "https://example.com/",
        requestHeaders: { "user-agent": "Chrome/133.0.0.0" },
        cookies: []
    }),
    durationMs: 10
};
const botCheckResult: BotCheckResult = {
    id: "rebrowser",
    url: "https://bot-detector.rebrowser.net/",
    title: "Bot detector",
    screenshot: "",
    evaluations: [],
    durationMs: 10,
    checkedAt: "2026-07-24T00:00:00.000Z"
};
const renderer: PageRenderer = {
    render: () => Promise.resolve(renderResult)
};
const botChecks: BotCheckRunner = {
    run: () => Promise.resolve(botCheckResult)
};
const app = await createHttpServer({
    renderer,
    botCheckRunner: botChecks,
    concurrency: 2,
    logger: false
});
const securedApp = await createHttpServer({
    renderer,
    botCheckRunner: botChecks,
    concurrency: 1,
    logger: false,
    apiKey: "test-key",
    allowedHosts: ["www.example.com"]
});
const webRoot = await mkdtemp(join(tmpdir(), "harvester-web-"));
await mkdir(join(webRoot, "assets"));
await writeFile(join(webRoot, "index.html"), "<main>Harvester</main>");
await writeFile(join(webRoot, "assets", "app.js"), "document.body");
const securedWebApp = await createHttpServer({
    renderer,
    botCheckRunner: botChecks,
    concurrency: 1,
    webRoot,
    logger: false,
    apiKey: "test-key"
});

after(async () => {
    await app.close();
    await securedApp.close();
    await securedWebApp.close();
    await rm(webRoot, { recursive: true, force: true });
});

describe("HTTP server", () => {
    it("reports queue health", async () => {
        const response = await app.inject({ method: "GET", url: "/health" });

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.json(), {
            status: "ok",
            version:
                process.env.APP_VERSION?.trim() ||
                process.env.npm_package_version ||
                "0.0.0",
            active: 0,
            pending: 0
        });
    });

    it("runs a valid render command", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/render",
            payload: { url: "https://example.com" }
        });

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.json(), renderResult);
        // The replay kit must survive JSON serialisation intact — it is the
        // whole point of the endpoint for non-browser consumers.
        assert.equal(response.json().scraper.tlsClient.profile, "chrome_133");
    });

    it("rejects an unusable proxy before starting a browser", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/render",
            payload: {
                url: "https://example.com",
                proxy: { server: "ftp://proxy.example:21" }
            }
        });

        assert.equal(response.statusCode, 400);
        assert.deepEqual(response.json(), {
            error: "only http, https, socks4, and socks5 proxies are supported"
        });
    });

    it("rejects a proxy without a server", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/render",
            payload: { url: "https://example.com", proxy: { username: "a" } }
        });

        assert.equal(response.statusCode, 400);
    });

    it("maps domain input errors to a bad request", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/render",
            payload: { url: "file:///tmp/page.html" }
        });

        assert.equal(response.statusCode, 400);
        assert.deepEqual(response.json(), {
            error: "only HTTP and HTTPS URLs are supported"
        });
    });

    it("forwards extra headers to the renderer", async () => {
        let seen: Record<string, string> | undefined;
        const capturing = await createHttpServer({
            renderer: {
                render: (request) => {
                    seen = request.extraHeaders;
                    return Promise.resolve(renderResult);
                }
            },
            botCheckRunner: botChecks,
            concurrency: 1,
            logger: false
        });

        const response = await capturing.inject({
            method: "POST",
            url: "/render",
            payload: {
                url: "https://example.com",
                extraHeaders: { accept: "application/json" }
            }
        });

        assert.equal(response.statusCode, 200);
        assert.deepEqual(seen, { accept: "application/json" });
        await capturing.close();
    });
});

describe("HTTP server with auth and an allowlist", () => {
    const secured = securedApp;

    it("leaves /health open", async () => {
        const response = await secured.inject({
            method: "GET",
            url: "/health"
        });

        assert.equal(response.statusCode, 200);
    });

    it("rejects a missing or wrong bearer token", async () => {
        for (const authorization of [undefined, "Bearer wrong"]) {
            const response = await secured.inject({
                method: "POST",
                url: "/render",
                headers: authorization ? { authorization } : {},
                payload: { url: "https://www.example.com" }
            });

            assert.equal(response.statusCode, 401);
            assert.deepEqual(response.json(), { error: "unauthorized" });
        }
    });

    it("rejects a wrong bearer token with a different length without exposing it", async () => {
        const authorization = "Bearer test-key-with-a-suffix";
        const response = await secured.inject({
            method: "POST",
            url: "/render",
            headers: { authorization },
            payload: { url: "https://www.example.com" }
        });

        assert.equal(response.statusCode, 401);
        assert.deepEqual(response.json(), { error: "unauthorized" });
        assert.equal(response.body.includes(authorization), false);
        assert.equal(response.body.includes("test-key"), false);
    });

    it("rejects a target outside the allowlist", async () => {
        const response = await secured.inject({
            method: "POST",
            url: "/render",
            headers: { authorization: "Bearer test-key" },
            payload: { url: "https://evil.example.net/" }
        });

        assert.equal(response.statusCode, 403);
        assert.deepEqual(response.json(), {
            error: "render target host is not allowed"
        });
    });

    it("renders an allowed host with the right token", async () => {
        const response = await secured.inject({
            method: "POST",
            url: "/render",
            headers: { authorization: "Bearer test-key" },
            payload: { url: "https://www.example.com/path" }
        });

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.json(), renderResult);
    });

    it("rejects a redirect outside the allowlist", async () => {
        const redirectingApp = await createHttpServer({
            renderer: {
                render: () =>
                    Promise.reject(new RenderHostNotAllowedError("localhost"))
            },
            botCheckRunner: botChecks,
            concurrency: 1,
            logger: false,
            allowedHosts: ["www.example.com"]
        });

        const response = await redirectingApp.inject({
            method: "POST",
            url: "/render",
            payload: { url: "https://www.example.com/redirect" }
        });

        assert.equal(response.statusCode, 403);
        assert.deepEqual(response.json(), {
            error: "render target host is not allowed"
        });
        await redirectingApp.close();
    });
});

describe("HTTP server with auth and the web UI", () => {
    it("serves the UI and assets publicly while protecting the API", async () => {
        const page = await securedWebApp.inject({ method: "GET", url: "/" });
        const asset = await securedWebApp.inject({
            method: "GET",
            url: "/assets/app.js"
        });
        const unauthorized = await securedWebApp.inject({
            method: "POST",
            url: "/render",
            payload: { url: "https://www.example.com" }
        });
        const authorized = await securedWebApp.inject({
            method: "POST",
            url: "/render",
            headers: { authorization: "Bearer test-key" },
            payload: { url: "https://www.example.com" }
        });

        assert.equal(page.statusCode, 200);
        assert.match(page.body, /Harvester/);
        assert.equal(asset.statusCode, 200);
        assert.equal(asset.body, "document.body");
        assert.equal(unauthorized.statusCode, 401);
        assert.equal(authorized.statusCode, 200);
    });
});
