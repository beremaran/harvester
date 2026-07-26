import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import type { Browser, BrowserContext, Page } from "playwright";

import type { BrowserProvider } from "../../src/browser/browser-manager.js";
import { PlaywrightPageRenderer } from "../../src/render/page-renderer.js";

interface ContextRecord {
    closed: number;
}

interface Gate {
    entered: Promise<void>;
    enter: () => void;
    released: Promise<void>;
    release: () => void;
}

function gate(): Gate {
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
        enter = resolve;
    });
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    return {
        entered,
        enter,
        released,
        release
    };
}

function browserWithContexts(
    options: {
        gateForUrl?: (url: string) => Gate | undefined;
    } = {}
): { provider: BrowserProvider; contexts: ContextRecord[] } {
    const contexts: ContextRecord[] = [];
    return {
        contexts,
        provider: {
            getStealthUserAgent: () => undefined,
            getBrowser: async () =>
                ({
                    newContext: async () => {
                        const record = { closed: 0 };
                        contexts.push(record);
                        const context = {
                            addInitScript: async () => undefined,
                            close: async () => {
                                record.closed += 1;
                            },
                            cookies: async () => [],
                            newPage: async () => {
                                const page = {
                                    close: async () => undefined,
                                    content: async () => "<html></html>",
                                    evaluate: async () => "h2",
                                    goto: async (url: string) => {
                                        const wait = options.gateForUrl?.(url);
                                        if (wait) {
                                            wait.enter();
                                            await wait.released;
                                        }
                                        return {
                                            allHeaders: async () => ({}),
                                            request: () => ({
                                                allHeaders: async () => ({
                                                    "user-agent":
                                                        "Chrome/133.0.0.0"
                                                })
                                            }),
                                            status: () => 200
                                        };
                                    },
                                    title: async () => "Example",
                                    url: () => "https://example.com/",
                                    waitForLoadState: async () => undefined
                                };
                                return page as unknown as Page;
                            }
                        };
                        return context as unknown as BrowserContext;
                    }
                }) as unknown as Browser
        }
    };
}

function request(password: string, url = "https://example.com/") {
    return {
        url,
        timeoutMs: 1_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: {
            server: "http://proxy.example:3128",
            username: "session",
            password,
            bypass: undefined
        },
        extraHeaders: undefined
    };
}

it("reuses a context for the same origin and proxy identity", async () => {
    const { provider, contexts } = browserWithContexts();
    const renderer = new PlaywrightPageRenderer(
        provider,
        {},
        Date.now,
        undefined,
        { maxSize: 3, idleTtlMs: 60_000 }
    );

    await renderer.render(request("same-session"));
    await renderer.render(request("same-session"));

    assert.equal(contexts.length, 1);
    await renderer.close();
    assert.equal(contexts[0]?.closed, 1);
});

it("bounds cached contexts across session identities and closes evictions", async () => {
    const { provider, contexts } = browserWithContexts();
    const renderer = new PlaywrightPageRenderer(
        provider,
        {},
        Date.now,
        undefined,
        { maxSize: 3, idleTtlMs: 60_000 }
    );

    for (let session = 0; session < 12; session += 1) {
        await renderer.render(request(`session-${session}`));
    }

    assert.equal(contexts.length, 12);
    assert.equal(contexts.filter(({ closed }) => closed === 1).length, 9);
    assert.equal(contexts.filter(({ closed }) => closed === 0).length, 3);
    await renderer.close();
    assert.equal(
        contexts.every(({ closed }) => closed === 1),
        true
    );
});

it("expires an idle context after its TTL", async () => {
    const { provider, contexts } = browserWithContexts();
    const renderer = new PlaywrightPageRenderer(
        provider,
        {},
        Date.now,
        undefined,
        { maxSize: 2, idleTtlMs: 20 }
    );

    await renderer.render(request("session"));
    await delay(40);

    assert.equal(contexts[0]?.closed, 1);
    await renderer.close();
});

it("defers eviction and shutdown until active renders release their contexts", async () => {
    const active = gate();
    const { provider, contexts } = browserWithContexts({
        gateForUrl: (url) => (url.endsWith("/active") ? active : undefined)
    });
    const renderer = new PlaywrightPageRenderer(
        provider,
        {},
        Date.now,
        undefined,
        { maxSize: 1, idleTtlMs: 60_000 }
    );

    const activeRender = renderer.render(
        request("active", "https://example.com/active")
    );
    await active.entered;
    await renderer.render(request("other", "https://example.com/other"));

    assert.equal(contexts[0]?.closed, 0);
    assert.equal(contexts[1]?.closed, 1);

    let shutdownFinished = false;
    const shutdown = renderer.close().then(() => {
        shutdownFinished = true;
    });
    await Promise.resolve();
    assert.equal(shutdownFinished, false);
    assert.equal(contexts[0]?.closed, 0);

    active.release();
    await Promise.all([activeRender, shutdown]);
    assert.equal(contexts[0]?.closed, 1);
});
