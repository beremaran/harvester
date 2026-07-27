import path from "node:path";
import { fileURLToPath } from "node:url";

import { PlaywrightBotCheckRunner } from "./bot-check/playwright-bot-check-runner.js";
import { BrowserManager } from "./browser/browser-manager.js";
import { loadConfig } from "./config.js";
import { createHttpServer } from "./http/create-http-server.js";
import { createMetricsRegistry } from "./metrics/registry.js";
import { PlaywrightPageRenderer } from "./render/page-renderer.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(currentDir, "../web-dist");
const config = loadConfig();
const metrics = createMetricsRegistry();
const browsers = new BrowserManager(
    {
        channel: config.browserChannel,
        executablePath: config.browserExecutablePath,
        headless: config.headless,
        viewport: config.viewport
    },
    metrics
);
const renderer = new PlaywrightPageRenderer(
    browsers,
    {
        locale: config.locale,
        timezone: config.timezone,
        viewport: config.viewport,
        userAgent: config.userAgent,
        proxy: config.proxy,
        allowedHosts: config.allowedHosts
    },
    Date.now,
    metrics
);
const botCheckRunner = new PlaywrightBotCheckRunner(browsers, {
    viewport: config.viewport,
    proxy: config.proxy
});
const app = await createHttpServer({
    renderer,
    botCheckRunner,
    concurrency: config.renderConcurrency,
    webRoot,
    metrics,
    ...(config.apiKey ? { apiKey: config.apiKey } : {}),
    allowedHosts: config.allowedHosts
});
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;

    app.log.info({ signal }, "shutting down");

    await app.close();
    await renderer.close();
    await browsers.close();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({
    host: "0.0.0.0",
    port: config.port
});
