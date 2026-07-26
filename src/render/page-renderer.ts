import type { BrowserContext, CDPSession, Page } from "playwright";

import type { Metrics } from "../metrics/metrics.js";
import { assessBlocking } from "./blocking.js";
import {
    describeProxy,
    proxyKey,
    type Proxy,
    type ProxySource
} from "./proxy.js";
import {
    RenderHostNotAllowedError,
    type RenderRequest,
    type RenderResult
} from "./rendering.js";
import {
    buildScraperHandoff,
    type NegotiatedProtocol
} from "./scraper-handoff.js";
import { chromeMajorVersion, profileFingerprint } from "../tls/fingerprint.js";
import type { BrowserProvider } from "../browser/browser-manager.js";
import { STEALTH_INIT_SCRIPT } from "../browser/stealth.js";

export interface RenderContextOptions {
    locale: string;
    timezone: string;
    viewport: { width: number; height: number };
    userAgent: string | undefined;
    /** Default egress; a request may override it per render. */
    proxy: Proxy | undefined;
    /** When non-empty, page network requests are limited to these hosts. */
    allowedHosts: string[];
}

export interface ContextCacheOptions {
    maxSize: number;
    idleTtlMs: number;
}

interface ContextEntry {
    key: string;
    context: Promise<BrowserContext>;
    activeUses: number;
    lastUsedAt: number;
    evicted: boolean;
    closing: boolean;
    expiryTimer: NodeJS.Timeout | undefined;
    closed: Promise<void>;
    resolveClosed: () => void;
}

interface ContextLease {
    context: BrowserContext;
    release: () => void;
}

const DEFAULT_CONTEXT_CACHE: ContextCacheOptions = {
    maxSize: 32,
    idleTtlMs: 5 * 60 * 1_000
};

const DEFAULT_CONTEXT: RenderContextOptions = {
    locale: "en-US",
    timezone: "UTC",
    viewport: { width: 1440, height: 900 },
    userAgent: undefined,
    proxy: undefined,
    allowedHosts: []
};

export interface PageRenderer {
    render(request: RenderRequest): Promise<RenderResult>;
}

export class PlaywrightPageRenderer implements PageRenderer {
    private readonly contexts = new Map<string, ContextEntry>();
    private readonly options: RenderContextOptions;
    private readonly allowedHosts: ReadonlySet<string>;
    private readonly contextCache: ContextCacheOptions;
    private closing = false;
    private shutdown: Promise<void> | undefined;

    constructor(
        private readonly browsers: BrowserProvider,
        options: Partial<RenderContextOptions> = {},
        private readonly now: () => number = Date.now,
        private readonly metrics:
            Pick<Metrics, "renderClassified"> | undefined = undefined,
        contextCache: Partial<ContextCacheOptions> = {}
    ) {
        this.options = { ...DEFAULT_CONTEXT, ...options };
        this.allowedHosts = new Set(
            this.options.allowedHosts.map((hostname) => hostname.toLowerCase())
        );
        const maxSize = contextCache.maxSize ?? DEFAULT_CONTEXT_CACHE.maxSize;
        const idleTtlMs =
            contextCache.idleTtlMs ?? DEFAULT_CONTEXT_CACHE.idleTtlMs;
        this.contextCache = {
            maxSize:
                Number.isSafeInteger(maxSize) && maxSize > 0
                    ? maxSize
                    : DEFAULT_CONTEXT_CACHE.maxSize,
            idleTtlMs:
                Number.isFinite(idleTtlMs) && idleTtlMs > 0
                    ? idleTtlMs
                    : DEFAULT_CONTEXT_CACHE.idleTtlMs
        };
    }

    async render(request: RenderRequest): Promise<RenderResult> {
        const startedAt = this.now();
        const source: ProxySource = request.proxy ? "request" : "config";
        const proxy = request.proxy ?? this.options.proxy;
        const lease = await this.acquireContext(request.url, proxy);
        const context = lease.context;
        let page: Page | undefined;
        let blockedNavigationHost: string | undefined;
        let hostPolicyFailed = false;
        let hostPolicyFailure: unknown;
        let hostPolicySession: CDPSession | undefined;

        try {
            page = await context.newPage();
            if (this.allowedHosts.size > 0) {
                const policySession = await context.newCDPSession(page);
                hostPolicySession = policySession;
                const { frameTree } =
                    await policySession.send("Page.getFrameTree");
                const mainFrameId = frameTree.frame.id;

                // Chromium follows redirects internally without passing them
                // through Playwright route handlers, so Fetch must guard the
                // request before the browser sends it.
                policySession.on("Fetch.requestPaused", (event) => {
                    void (async () => {
                        let destination: URL;
                        try {
                            destination = new URL(event.request.url);
                        } catch {
                            await policySession.send("Fetch.failRequest", {
                                requestId: event.requestId,
                                errorReason: "BlockedByClient"
                            });
                            return;
                        }

                        const hostname = destination.hostname.toLowerCase();
                        const localProtocol = [
                            "about:",
                            "blob:",
                            "data:"
                        ].includes(destination.protocol);
                        const allowed =
                            localProtocol ||
                            (hostname.length > 0 &&
                                this.allowedHosts.has(hostname));
                        if (allowed) {
                            await policySession.send("Fetch.continueRequest", {
                                requestId: event.requestId
                            });
                            return;
                        }

                        if (
                            event.resourceType === "Document" &&
                            event.frameId === mainFrameId
                        ) {
                            blockedNavigationHost =
                                hostname || destination.protocol;
                        }
                        await policySession.send("Fetch.failRequest", {
                            requestId: event.requestId,
                            errorReason: "BlockedByClient"
                        });
                    })().catch(async (error: unknown) => {
                        hostPolicyFailed = true;
                        hostPolicyFailure = error;
                        await policySession
                            .send("Fetch.failRequest", {
                                requestId: event.requestId,
                                errorReason: "Failed"
                            })
                            .catch(() => undefined);
                    });
                });
                await policySession.send("Fetch.enable", {
                    patterns: [{ urlPattern: "*", requestStage: "Request" }]
                });
            }

            if (request.extraHeaders) {
                // Per-page so the shared origin context keeps its own headers;
                // every request this page makes (navigation included) carries
                // them, and allHeaders() below records them for the handoff.
                await page.setExtraHTTPHeaders(request.extraHeaders);
            }

            let response: Awaited<ReturnType<Page["goto"]>>;
            try {
                response = await page.goto(request.url, {
                    waitUntil: "domcontentloaded",
                    timeout: request.timeoutMs
                });
            } catch (error) {
                if (blockedNavigationHost) {
                    throw new RenderHostNotAllowedError(blockedNavigationHost);
                }
                if (hostPolicyFailed) {
                    throw new Error(
                        "browser host policy could not be enforced",
                        {
                            cause: hostPolicyFailure
                        }
                    );
                }
                throw error;
            }
            if (hostPolicyFailed) {
                throw new Error("browser host policy could not be enforced", {
                    cause: hostPolicyFailure
                });
            }

            if (request.waitForSelector) {
                await page
                    .waitForSelector(request.waitForSelector, {
                        timeout: request.timeoutMs
                    })
                    .catch(() => undefined);
            }

            await page
                .waitForLoadState("networkidle", {
                    timeout: Math.min(5_000, request.timeoutMs)
                })
                .catch(() => undefined);
            if (hostPolicyFailed) {
                throw new Error("browser host policy could not be enforced", {
                    cause: hostPolicyFailure
                });
            }

            const requestHeaders = stripPseudoHeaders(
                response ? await response.request().allHeaders() : {}
            );
            const responseHeaders = stripPseudoHeaders(
                response ? await response.allHeaders() : {}
            );
            const cookies = await context.cookies();
            const title = await page.title();
            const finalUrl = page.url();
            const scraper = buildScraperHandoff({
                finalUrl,
                requestHeaders,
                cookies,
                protocol: await negotiatedProtocol(page).catch(
                    (): "unknown" => "unknown"
                ),
                tls: profileFingerprint(
                    chromeMajorVersion(requestHeaders["user-agent"] ?? "")
                ),
                timeoutMs: request.timeoutMs,
                ...(proxy ? { proxy: describeProxy(proxy, source) } : {})
            });
            const blocking = assessBlocking({
                status: response?.status() ?? 0,
                title,
                responseHeaders,
                cookieNames: cookies.map((cookie) => cookie.name)
            });

            // The assessment is the deliverable of the whole engagement, and
            // until now it left with the response and was never counted. One
            // render says a defence was present; the counter says which
            // defence is tightening, and when.
            this.metrics?.renderClassified(blocking.outcome, blocking.vendor);

            return {
                url: request.url,
                finalUrl,
                status: response?.status() ?? 0,
                title,
                html: await page.content(),
                ...(request.screenshot
                    ? {
                          screenshot: (
                              await page.screenshot({ fullPage: true })
                          ).toString("base64")
                      }
                    : {}),
                requestHeaders,
                responseHeaders,
                cookies,
                blocking,
                ...(proxy ? { proxy: describeProxy(proxy, source) } : {}),
                scraper,
                durationMs: this.now() - startedAt
            };
        } finally {
            if (hostPolicySession) {
                await hostPolicySession
                    .send("Fetch.disable")
                    .catch(() => undefined);
                await hostPolicySession.detach().catch(() => undefined);
            }
            try {
                await page?.close();
            } finally {
                lease.release();
            }
        }
    }

    /**
     * One context per origin and proxy identity, kept alive between renders.
     * A fresh context per request means an empty cookie jar every time, so
     * consent and region interstitials re-fire and no session is ever
     * established. Keying on the proxy keeps a session pinned to the exit IP
     * that started it, instead of continuing it from somewhere else.
     */
    private async acquireContext(
        url: string,
        proxy: Proxy | undefined
    ): Promise<ContextLease> {
        if (this.closing) {
            throw new Error("renderer is closed");
        }

        const key = `${new URL(url).origin}|${proxyKey(proxy)}`;
        let entry = this.contexts.get(key);

        if (
            entry &&
            entry.lastUsedAt + this.contextCache.idleTtlMs <= this.now() &&
            entry.activeUses === 0
        ) {
            this.evict(entry);
            entry = undefined;
        }

        if (!entry) {
            let resolveClosed!: () => void;
            const closed = new Promise<void>((resolve) => {
                resolveClosed = resolve;
            });
            let resolveContext!: (context: BrowserContext) => void;
            let rejectContext!: (error: unknown) => void;
            const context = new Promise<BrowserContext>((resolve, reject) => {
                resolveContext = resolve;
                rejectContext = reject;
            });
            const createdEntry: ContextEntry = {
                key,
                context,
                activeUses: 0,
                lastUsedAt: this.now(),
                evicted: false,
                closing: false,
                expiryTimer: undefined,
                closed,
                resolveClosed
            };
            entry = createdEntry;
            this.contexts.set(key, createdEntry);
            void this.createContext(proxy).then(
                resolveContext,
                (error: unknown) => {
                    createdEntry.evicted = true;
                    if (this.contexts.get(key) === createdEntry) {
                        this.contexts.delete(key);
                    }
                    rejectContext(error);
                }
            );
        }

        entry.activeUses += 1;
        entry.lastUsedAt = this.now();
        if (entry.expiryTimer) {
            clearTimeout(entry.expiryTimer);
            entry.expiryTimer = undefined;
        }
        this.evictExcess();

        try {
            const context = await entry.context;
            let released = false;
            return {
                context,
                release: () => {
                    if (!released) {
                        released = true;
                        this.release(entry);
                    }
                }
            };
        } catch (error) {
            this.release(entry);
            throw error;
        }
    }

    async close(): Promise<void> {
        if (this.shutdown) {
            return this.shutdown;
        }

        this.closing = true;
        const pending = [...this.contexts.values()];
        for (const entry of pending) {
            this.evict(entry);
        }
        this.shutdown = Promise.all(pending.map((entry) => entry.closed)).then(
            () => undefined
        );
        return this.shutdown;
    }

    private async createContext(
        proxy: Proxy | undefined
    ): Promise<BrowserContext> {
        const browser = await this.browsers.getBrowser();
        // An explicit USER_AGENT wins; otherwise headless sessions get the
        // browser's own UA with the "HeadlessChrome" marker removed.
        const userAgent =
            this.options.userAgent ?? this.browsers.getStealthUserAgent();
        const context = await browser.newContext({
            locale: this.options.locale,
            timezoneId: this.options.timezone,
            viewport: this.options.viewport,
            ...(userAgent ? { userAgent } : {}),
            ...(proxy ? { proxy } : {})
        });
        try {
            await context.addInitScript(STEALTH_INIT_SCRIPT);
            return context;
        } catch (error) {
            await context.close().catch(() => undefined);
            throw error;
        }
    }

    private release(entry: ContextEntry): void {
        entry.activeUses -= 1;
        if (entry.activeUses > 0) {
            return;
        }

        entry.lastUsedAt = this.now();
        if (entry.evicted || this.closing) {
            this.dispose(entry);
            return;
        }

        this.scheduleExpiry(entry);
        this.evictExcess();
    }

    private scheduleExpiry(entry: ContextEntry): void {
        if (entry.activeUses > 0 || entry.evicted || entry.closing) {
            return;
        }

        entry.expiryTimer = setTimeout(() => {
            entry.expiryTimer = undefined;
            if (
                entry.activeUses === 0 &&
                entry.lastUsedAt + this.contextCache.idleTtlMs <= this.now()
            ) {
                this.evict(entry);
            } else {
                this.scheduleExpiry(entry);
            }
        }, this.contextCache.idleTtlMs);
        entry.expiryTimer.unref();
    }

    private evictExcess(): void {
        while (this.contexts.size > this.contextCache.maxSize) {
            const oldestIdle = [...this.contexts.values()]
                .filter((entry) => entry.activeUses === 0)
                .sort((left, right) => left.lastUsedAt - right.lastUsedAt)[0];
            if (!oldestIdle) {
                return;
            }
            this.evict(oldestIdle);
        }
    }

    private evict(entry: ContextEntry): void {
        entry.evicted = true;
        if (entry.expiryTimer) {
            clearTimeout(entry.expiryTimer);
            entry.expiryTimer = undefined;
        }
        if (this.contexts.get(entry.key) === entry) {
            this.contexts.delete(entry.key);
        }
        this.dispose(entry);
    }

    private dispose(entry: ContextEntry): void {
        if (entry.activeUses > 0 || entry.closing) {
            return;
        }
        entry.closing = true;
        void entry.context
            .then((context) => context.close())
            .catch(() => undefined)
            .finally(entry.resolveClosed);
    }
}

/**
 * `h2`, `http/1.1`, or `` when the navigation timing is unavailable.
 *
 * An absent navigation entry is normal and yields ``; a *failed* evaluate is
 * not, and must not be flattened into the same empty string. rebrowser's
 * patched `frames._context` builds the isolated world lazily and, when
 * `Page.addScriptToEvaluateOnNewDocument` fails, logs `cannot get world` and
 * resolves `undefined` instead of rejecting -- so the evaluate fails in a way
 * that used to land here and be swallowed. The caller then defaulted the
 * protocol to `h2`, and the handoff went out asserting a protocol nothing ever
 * negotiated. Replaying that mismatch is exactly the kind of inconsistency an
 * edge closes the connection on, so the failure is surfaced instead.
 */
async function negotiatedProtocol(page: Page): Promise<NegotiatedProtocol> {
    const protocol = await page.evaluate(() => {
        const [navigation] = performance.getEntriesByType("navigation");
        return (navigation as PerformanceNavigationTiming | undefined)
            ?.nextHopProtocol;
    });

    return protocol === "h2" || protocol === "http/1.1" ? protocol : "unknown";
}

function stripPseudoHeaders(
    headers: Record<string, string>
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(headers).filter(([name]) => !name.startsWith(":"))
    );
}
