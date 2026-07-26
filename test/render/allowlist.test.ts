import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, it } from "node:test";
import { chromium, type Browser } from "playwright";

import { RenderHostNotAllowedError } from "../../src/render/rendering.js";
import { PlaywrightPageRenderer } from "../../src/render/page-renderer.js";

let browser: Browser;
let server: Server | undefined;
let origin: string;
const requests: string[] = [];
let renderer: PlaywrightPageRenderer;
let port: number;

before(async () => {
    server = createServer((request, response) => {
        requests.push(`${request.headers.host}${request.url}`);
        if (request.url === "/redirect-denied") {
            response.writeHead(302, {
                location: `http://localhost:${port}/private`
            });
            response.end();
            return;
        }
        if (request.url === "/redirect-allowed") {
            response.writeHead(302, { location: `${origin}/final` });
            response.end();
            return;
        }
        if (request.url === "/private") {
            response.writeHead(200, { "content-type": "text/html" });
            response.end("private");
            return;
        }
        if (request.url === "/image") {
            response.writeHead(200, { "content-type": "image/png" });
            response.end(
                Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/k6sAAAAASUVORK5CYII=",
                    "base64"
                )
            );
            return;
        }
        if (request.url === "/external-image") {
            response.writeHead(200, { "content-type": "text/html" });
            response.end(`<img src="http://localhost:${port}/image">`);
            return;
        }
        if (request.url === "/external-frame") {
            response.writeHead(200, { "content-type": "text/html" });
            response.end(
                `<iframe src="http://localhost:${port}/private"></iframe>`
            );
            return;
        }
        response.writeHead(200, { "content-type": "text/html" });
        response.end("<html><title>Allowed</title><img src='/image'></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "::", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    port = address.port;
    origin = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true, channel: "chrome" });
    renderer = new PlaywrightPageRenderer(
        {
            getBrowser: async () => browser,
            getStealthUserAgent: () => undefined
        },
        { allowedHosts: ["127.0.0.1"] },
        Date.now
    );
});

after(async () => {
    await renderer?.close();
    await browser?.close();
    if (server?.listening) {
        await new Promise<void>((resolve, reject) => {
            server?.close((error) => (error ? reject(error) : resolve()));
        });
    }
});

it("rejects a disallowed redirect before requesting it", async () => {
    await assert.rejects(
        renderer.render({
            url: `${origin}/redirect-denied`,
            timeoutMs: 5_000,
            screenshot: false,
            waitForSelector: undefined,
            proxy: undefined,
            extraHeaders: undefined
        }),
        (error: unknown) =>
            error instanceof RenderHostNotAllowedError &&
            error.hostname === "localhost"
    );
    assert.equal(
        requests.some((request) =>
            request.startsWith(`localhost:${port}/private`)
        ),
        false
    );
});

it("allows same-host redirects and their resources", async () => {
    const result = await renderer.render({
        url: `${origin}/redirect-allowed`,
        timeoutMs: 5_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(result.finalUrl, `${origin}/final`);
    assert.equal(requests.includes(`127.0.0.1:${port}/image`), true);
});

it("blocks disallowed subresources while returning the allowed document", async () => {
    const result = await renderer.render({
        url: `${origin}/external-image`,
        timeoutMs: 5_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(result.finalUrl, `${origin}/external-image`);
    assert.equal(
        requests.some((request) =>
            request.startsWith(`localhost:${port}/image`)
        ),
        false
    );
});

it("blocks disallowed iframe navigations", async () => {
    await renderer.render({
        url: `${origin}/external-frame`,
        timeoutMs: 5_000,
        screenshot: false,
        waitForSelector: undefined,
        proxy: undefined,
        extraHeaders: undefined
    });

    assert.equal(
        requests.some((request) =>
            request.startsWith(`localhost:${port}/private`)
        ),
        false
    );
});
