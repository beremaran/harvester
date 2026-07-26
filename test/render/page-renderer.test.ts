import assert from "node:assert/strict";
import { it } from "node:test";
import type { Browser, BrowserContextOptions } from "playwright";

import type { Metrics } from "../../src/metrics/metrics.js";
import { parseProxy } from "../../src/render/proxy.js";
import type { BrowserProvider } from "../../src/browser/browser-manager.js";
import { PlaywrightPageRenderer } from "../../src/render/page-renderer.js";

/**
 * The handful of Playwright calls a render makes, cast into place rather than
 * implemented: the real Browser/Page interfaces carry hundreds of members and
 * none of the rest are reachable from render().
 */
function browsersServing(
    status: number,
    responseHeaders: Record<string, string>,
    navigationProtocol: string | undefined | null = "h2",
    evaluationFails = false,
    onContextOptions?: (options: BrowserContextOptions) => void,
    stealthUserAgent: string | undefined = undefined
): BrowserProvider {
    const page = {
        goto: async () => ({
            status: () => status,
            allHeaders: async () => responseHeaders,
            request: () => ({
                allHeaders: async () => ({ "user-agent": "Chrome/133.0.0.0" })
            })
        }),
        waitForLoadState: async () => undefined,
        title: async () => "Just a moment...",
        url: () => "https://www.example.com/",
        content: async () => "<html></html>",
        evaluate: async () => {
            if (evaluationFails) {
                throw new Error("page execution world unavailable");
            }
            return navigationProtocol ?? undefined;
        },
        close: async () => undefined
    };
    const context = {
        addInitScript: async () => undefined,
        newPage: async () => page,
        cookies: async () => []
    };

    return {
        getBrowser: async () =>
            ({
                newContext: async (options: BrowserContextOptions) => {
                    onContextOptions?.(options);
                    return context;
                }
            }) as unknown as Browser,
        getStealthUserAgent: () => stealthUserAgent
    };
}

it("PlaywrightPageRenderer reports the defence that stopped it", async () => {
    const classified: [string, string][] = [];
    const metrics: Pick<Metrics, "renderClassified"> = {
        renderClassified: (outcome, vendor) => {
            classified.push([outcome, vendor]);
        }
    };
    const renderer = new PlaywrightPageRenderer(
        browsersServing(503, { "cf-ray": "8f3a1b2c3d4e5f60-SYD" }),
        {},
        Date.now,
        metrics
    );

    const result = await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    // The counter has to carry exactly what the response body carries, or the
    // dashboard and the evidence disagree about what happened.
    assert.equal(result.blocking.outcome, "blocked");
    assert.deepEqual(classified, [["blocked", "Cloudflare Bot Management"]]);
    assert.equal(result.scraper.protocol, "h2");
});

it("PlaywrightPageRenderer passes validated proxy credentials to its context", async () => {
    const contextOptions: BrowserContextOptions[] = [];
    const renderer = new PlaywrightPageRenderer(
        browsersServing(200, {}, "h2", false, (options) => {
            contextOptions.push(options);
        })
    );

    await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: parseProxy({
            server: "http://proxy-user:proxy-password@proxy.example:3128",
            bypass: ".internal"
        }),
        extraHeaders: undefined
    });

    assert.deepEqual(contextOptions[0]?.proxy, {
        server: "http://proxy.example:3128",
        username: "proxy-user",
        password: "proxy-password",
        bypass: ".internal"
    });
});

it("PlaywrightPageRenderer keeps measured HTTP/1.1 evidence", async () => {
    const renderer = new PlaywrightPageRenderer(
        browsersServing(200, {}, "http/1.1")
    );

    const result = await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(result.scraper.protocol, "http/1.1");
});

it("PlaywrightPageRenderer reports unknown when protocol evidence is absent", async () => {
    const renderer = new PlaywrightPageRenderer(browsersServing(200, {}, null));

    const result = await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(result.scraper.protocol, "unknown");
});

it("PlaywrightPageRenderer reports unknown when navigation timing is unreadable", async () => {
    const renderer = new PlaywrightPageRenderer(
        browsersServing(200, {}, null, true)
    );

    const result = await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(result.scraper.protocol, "unknown");
});

it("PlaywrightPageRenderer presents the stealth user agent when none is configured", async () => {
    const contextOptions: BrowserContextOptions[] = [];
    const stealthUserAgent =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
    const renderer = new PlaywrightPageRenderer(
        browsersServing(
            200,
            {},
            "h2",
            false,
            (options) => {
                contextOptions.push(options);
            },
            stealthUserAgent
        ),
        {},
        Date.now
    );

    await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(contextOptions[0]?.userAgent, stealthUserAgent);
});

it("PlaywrightPageRenderer prefers the configured user agent over the stealth one", async () => {
    const contextOptions: BrowserContextOptions[] = [];
    const renderer = new PlaywrightPageRenderer(
        browsersServing(
            200,
            {},
            "h2",
            false,
            (options) => {
                contextOptions.push(options);
            },
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
        ),
        { userAgent: "HarvesterProbe/2.1" },
        Date.now
    );

    await renderer.render({
        url: "https://www.example.com/",
        timeoutMs: 30_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(contextOptions[0]?.userAgent, "HarvesterProbe/2.1");
});
