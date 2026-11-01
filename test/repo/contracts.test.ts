import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { createMetricsRegistry } from "../../src/metrics/registry.js";

const repositoryRoot = resolve(
    fileURLToPath(import.meta.url),
    "..",
    "..",
    ".."
);

function sourceFiles(directory: string, extensions: string[]): string[] {
    return readdirSync(directory).flatMap((entry) => {
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) {
            return sourceFiles(path, extensions);
        }
        return extensions.some((extension) => path.endsWith(extension))
            ? [path]
            : [];
    });
}

function importSpecifiers(file: string): string[] {
    const source = readFileSync(file, "utf8");
    const specifiers = [
        ...source.matchAll(/\bfrom\s*["']([^"']+)["']/g),
        ...source.matchAll(/\bimport\s*[(]\s*["']([^"']+)["']/g),
        ...source.matchAll(/\bimport\s+["']([^"']+)["']/g)
    ].map((match) => match[1]);
    return [...new Set(specifiers)];
}

test("the metrics contract keeps a bounded, reviewed label set", async () => {
    const contract: Record<string, string[]> = {
        harvester_bot_check_duration_seconds: ["check"],
        harvester_bot_checks_total: ["check", "status"],
        harvester_browser_launches_total: ["outcome"],
        harvester_browser_up: [],
        harvester_build_info: ["version"],
        harvester_render_blocking_total: ["outcome", "vendor"],
        harvester_render_concurrency_limit: [],
        harvester_render_duration_seconds: ["outcome"],
        harvester_render_queue_active: [],
        harvester_render_queue_pending: [],
        harvester_renders_rejected_total: ["reason"],
        harvester_renders_total: ["outcome"]
    };

    const metrics = createMetricsRegistry();
    metrics.renderClassified("served", "Akamai Bot Manager");
    metrics.browserLaunched("success");
    metrics.browserUp(true);
    metrics.botCheckVerdict("rebrowser", "pass");
    metrics.botCheckDuration("rebrowser", 12.5);
    metrics.renderCompleted("served", 1.5);
    metrics.renderRejected("unauthorized");
    metrics.trackRenderQueue({
        activeCount: 1,
        pendingCount: 2,
        concurrency: 3
    });

    const observed: Record<string, Set<string>> = {};
    for (const line of (await metrics.scrape()).split("\n")) {
        if (line.startsWith("#")) {
            continue;
        }
        const sample = /^harvester_[a-z0-9_]+/.exec(line);
        if (!sample) {
            continue;
        }
        // Histograms render as _bucket/_count/_sum series; the contract is
        // the base metric, and the histogram's own `le` label is not ours.
        const name = sample[0].replace(/_(bucket|count|sum)$/, "");
        const labels = /\{([^}]*)\}/.exec(line);
        const names = observed[name] ?? new Set<string>();
        for (const label of labels?.[1].matchAll(/(?:^|,)\s*([a-z_]+)=/g) ??
            []) {
            if (label[1] !== "le") {
                names.add(label[1]);
            }
        }
        observed[name] = names;
    }

    assert.deepEqual(
        Object.fromEntries(
            Object.entries(observed)
                .map(([name, labels]) => [name, [...labels].sort()] as const)
                .sort(([a], [b]) => a.localeCompare(b))
        ),
        Object.fromEntries(
            Object.entries(contract)
                .map(([name, labels]) => [name, [...labels].sort()] as const)
                .sort(([a], [b]) => a.localeCompare(b))
        ),
        "the registered harvester_* metrics or their labels changed;" +
            " unbounded labels (URLs, hosts, tokens, session material) are" +
            " not allowed -- update the contract only with a bounded set"
    );

    for (const [name, labels] of Object.entries(observed)) {
        for (const label of labels) {
            assert.match(
                label,
                /^(outcome|vendor|reason|check|status|version)$/,
                `${name} gained unbounded label ${label}`
            );
        }
    }
});

test("server adapters are the only layers that touch Playwright", () => {
    const srcRoot = join(repositoryRoot, "src");
    const adapterRoots = new Set(["browser", "render", "bot-check"]);

    const offenders = sourceFiles(srcRoot, [".ts"]).filter((file) => {
        const topLevel = relative(srcRoot, file).split("/")[0];
        return (
            !adapterRoots.has(topLevel as string) &&
            importSpecifiers(file).includes("playwright")
        );
    });

    assert.deepEqual(
        offenders.map((file) => relative(srcRoot, file)),
        []
    );
});

test("the playground never imports Node runtime modules", () => {
    const offenders = sourceFiles(join(repositoryRoot, "web", "src"), [
        ".ts",
        ".tsx"
    ]).flatMap((file) =>
        importSpecifiers(file)
            .filter((specifier) => specifier.startsWith("node:"))
            .map(
                (specifier) =>
                    `${relative(repositoryRoot, file)} -> ${specifier}`
            )
    );

    assert.deepEqual(offenders, []);
});

test("playground domain rules stay pure: type-only imports, no values", () => {
    const domainRoot = join(repositoryRoot, "web", "src", "domain");
    const offenders = sourceFiles(domainRoot, [".ts", ".tsx"]).flatMap(
        (file) => {
            const source = readFileSync(file, "utf8");
            const valueImports = [
                ...source.matchAll(
                    /^(?!import type\b)\bimport\s+[^"']*["']([^"']+)["']/gm
                )
            ].map((match) => match[1]);
            return valueImports.map(
                (specifier) =>
                    `${relative(repositoryRoot, file)} -> ${specifier}`
            );
        }
    );

    assert.deepEqual(offenders, []);
});
