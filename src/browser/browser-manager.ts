import { chromium, type Browser } from "playwright";

import type { Metrics } from "../metrics/metrics.js";
import { STEALTH_IGNORED_ARGS, STEALTH_LAUNCH_ARGS } from "./stealth.js";

export interface BrowserProvider {
    getBrowser(): Promise<Browser>;
    /**
     * The launched browser's own user agent with Chrome's "HeadlessChrome"
     * marker rewritten to "Chrome", or undefined when the browser does not
     * report a headless UA. Detectors key off that token (deviceandbrowserinfo
     * fails the whole session on it), while the client hints already present
     * as plain "Google Chrome", so the rewrite removes the one remaining
     * headless tell without breaking UA / client-hint consistency.
     */
    getStealthUserAgent(): string | undefined;
}

export interface BrowserOptions {
    channel: string;
    /** Takes precedence over the channel when set. */
    executablePath: string | undefined;
    headless: boolean;
    viewport: { width: number; height: number };
}

const DEFAULT_OPTIONS: BrowserOptions = {
    channel: "chrome",
    executablePath: undefined,
    headless: true,
    viewport: { width: 1440, height: 900 }
};

export class BrowserManager implements BrowserProvider {
    private browserPromise: Promise<Browser> | undefined;
    private stealthUserAgent: string | undefined;
    private readonly options: BrowserOptions;

    constructor(
        options: Partial<BrowserOptions> = {},
        private readonly metrics:
            | Pick<Metrics, "browserLaunched" | "browserUp">
            | undefined = undefined
    ) {
        this.options = { ...DEFAULT_OPTIONS, ...options };
    }

    getBrowser(): Promise<Browser> {
        if (!this.browserPromise) {
            const { channel, executablePath, headless, viewport } =
                this.options;

            this.browserPromise = chromium
                .launch({
                    // Playwright refuses both at once, so a path wins over a
                    // channel: the arm64 image has no Google Chrome to name.
                    ...(executablePath
                        ? { executablePath }
                        : channel
                          ? { channel }
                          : {}),
                    headless,
                    // Suppress the automation banner so `navigator.webdriver` and
                    // the headless heuristics that key off it stay quiet.
                    ignoreDefaultArgs: STEALTH_IGNORED_ARGS,
                    // Chrome sizes the window to the viewport so screenshots and
                    // any width-sensitive layout match a real desktop session.
                    args: [
                        `--window-size=${viewport.width},${viewport.height}`,
                        ...STEALTH_LAUNCH_ARGS
                    ]
                })
                .catch((error: unknown) => {
                    this.browserPromise = undefined;
                    this.metrics?.browserLaunched("failure");
                    this.metrics?.browserUp(false);
                    throw error;
                })
                .then(async (browser) => {
                    this.metrics?.browserLaunched("success");
                    this.metrics?.browserUp(true);
                    // Chrome dying is otherwise silent: the resolved promise is
                    // cached, so every later render is handed a corpse and fails
                    // somewhere far from the cause. Dropping the promise makes the
                    // next caller relaunch, and the gauge says how often that is
                    // happening.
                    browser.on("disconnected", () => {
                        this.browserPromise = undefined;
                        this.metrics?.browserUp(false);
                    });

                    this.stealthUserAgent = await this.probeUserAgent(browser);
                    return browser;
                });
        }

        return this.browserPromise;
    }

    getStealthUserAgent(): string | undefined {
        return this.stealthUserAgent;
    }

    /**
     * Reads the browser's native UA once through a throwaway page and drops
     * the "HeadlessChrome" marker. A probe that fails leaves the UA alone —
     * the browser keeps whatever it launched with, as before.
     */
    private async probeUserAgent(
        browser: Browser
    ): Promise<string | undefined> {
        let page: Awaited<ReturnType<Browser["newPage"]>> | undefined;
        try {
            page = await browser.newPage();
            const native = await page.evaluate(() => navigator.userAgent);
            return native.includes("HeadlessChrome")
                ? native.replace("HeadlessChrome", "Chrome")
                : undefined;
        } catch {
            return undefined;
        } finally {
            await page?.close().catch(() => undefined);
        }
    }

    async close(): Promise<void> {
        if (!this.browserPromise) {
            return;
        }

        const browser = await this.browserPromise.catch(() => undefined);
        this.browserPromise = undefined;
        await browser?.close();
    }
}
