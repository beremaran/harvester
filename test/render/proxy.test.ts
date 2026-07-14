import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    InvalidProxyError,
    parseProxy,
    describeProxy,
    proxyKey
} from "../../src/render/proxy.js";

describe("parseProxy", () => {
    it("keeps a full proxy URL and its separate credentials", () => {
        assert.deepEqual(
            parseProxy({
                server: "http://proxy.example:3128",
                username: "scout",
                password: "hunter2",
                bypass: ".internal, localhost"
            }),
            {
                server: "http://proxy.example:3128",
                username: "scout",
                password: "hunter2",
                bypass: ".internal, localhost"
            }
        );
    });

    it("reads a scheme-less server as an HTTP proxy", () => {
        assert.equal(
            parseProxy({ server: " proxy.example:3128 " }).server,
            "http://proxy.example:3128"
        );
    });

    it("lifts credentials out of the URL, since Chrome ignores them there", () => {
        assert.deepEqual(
            parseProxy({
                server: "http://scout:p%40ss@proxy.example:3128"
            }),
            {
                server: "http://proxy.example:3128",
                username: "scout",
                password: "p@ss"
            }
        );
    });

    it("supports socks proxies without credentials", () => {
        assert.equal(
            parseProxy({ server: "socks5://proxy.example:1080" }).server,
            "socks5://proxy.example:1080"
        );
        assert.throws(
            () =>
                parseProxy({
                    server: "socks5://scout:hunter2@proxy.example:1080"
                }),
            InvalidProxyError
        );
    });

    it("rejects a blank, unparseable, or unsupported server", () => {
        assert.throws(
            () => parseProxy({ server: "  " }),
            /enter a proxy server/
        );
        assert.throws(
            () => parseProxy({ server: "http://" }),
            InvalidProxyError
        );
        assert.throws(
            () => parseProxy({ server: "ftp://proxy.example:21" }),
            /only http, https, socks4, and socks5 proxies are supported/
        );
    });
});

describe("describeProxy", () => {
    it("reports the egress without leaking credentials", () => {
        const settings = parseProxy({
            server: "http://scout:hunter2@proxy.example:3128"
        });

        const description = describeProxy(settings, "request");
        assert.deepEqual(description, {
            server: "http://proxy.example:3128",
            source: "request",
            authenticated: true
        });
        assert.ok(!JSON.stringify(description).includes("hunter2"));
    });
});

describe("proxyKey", () => {
    it("separates direct traffic from each proxy identity", () => {
        const one = parseProxy({ server: "http://a.example:3128" });
        const two = parseProxy({ server: "http://b.example:3128" });
        const asOther = parseProxy({ server: "http://scout@a.example:3128" });

        assert.equal(proxyKey(undefined), "direct");
        assert.notEqual(proxyKey(one), proxyKey(two));
        assert.notEqual(proxyKey(one), proxyKey(asOther));
        assert.equal(
            proxyKey(one),
            proxyKey(parseProxy({ server: "a.example:3128" }))
        );
    });

    it("separates callers with different proxy passwords", () => {
        assert.notEqual(
            proxyKey(
                parseProxy({
                    server: "http://scout:one@a.example:3128"
                })
            ),
            proxyKey(
                parseProxy({
                    server: "http://scout:two@a.example:3128"
                })
            )
        );
    });
});
