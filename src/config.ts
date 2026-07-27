import { parseProxy, type Proxy } from "./render/proxy.js";

export interface AppConfig {
    port: number;
    renderConcurrency: number;
    browserChannel: string;
    /**
     * Browser binary to launch instead of a channel. The arm64 image sets it
     * because Google publishes Chrome for Linux on x86-64 only.
     */
    browserExecutablePath: string | undefined;
    headless: boolean;
    locale: string;
    timezone: string;
    viewport: { width: number; height: number };
    userAgent: string | undefined;
    /** Proxy every render leaves through unless the request overrides it. */
    proxy: Proxy | undefined;
    /** When set, /render and /bot-check require this bearer token. */
    apiKey: string | undefined;
    /**
     * Hostnames /render may target, lowercased. Empty allows any host;
     * set it so the service cannot be used as an open render proxy.
     */
    allowedHosts: string[];
}

export function loadConfig(
    environment: NodeJS.ProcessEnv = process.env
): AppConfig {
    return {
        port: readPositiveInteger(environment.PORT, 8082, "PORT"),
        renderConcurrency: readPositiveInteger(
            environment.RENDER_CONCURRENCY,
            3,
            "RENDER_CONCURRENCY"
        ),
        browserChannel: environment.BROWSER_CHANNEL ?? "chrome",
        browserExecutablePath:
            environment.BROWSER_EXECUTABLE_PATH?.trim() || undefined,
        headless: environment.HEADLESS !== "false",
        locale: environment.LOCALE ?? "en-US",
        timezone: environment.TIMEZONE ?? "UTC",
        viewport: {
            width: readPositiveInteger(
                environment.VIEWPORT_WIDTH,
                1440,
                "VIEWPORT_WIDTH"
            ),
            height: readPositiveInteger(
                environment.VIEWPORT_HEIGHT,
                900,
                "VIEWPORT_HEIGHT"
            )
        },
        userAgent: environment.USER_AGENT || undefined,
        proxy: readProxy(environment),
        apiKey: environment.API_KEY?.trim() || undefined,
        allowedHosts: (environment.ALLOWED_HOSTS ?? "")
            .split(",")
            .map((host) => host.trim().toLowerCase())
            .filter((host) => host.length > 0)
    };
}

function readProxy(environment: NodeJS.ProcessEnv): Proxy | undefined {
    const server = environment.PROXY_SERVER?.trim();

    if (!server) {
        return undefined;
    }

    return parseProxy({
        server,
        ...(environment.PROXY_USERNAME
            ? {
                  username: environment.PROXY_USERNAME
              }
            : {}),
        ...(environment.PROXY_PASSWORD
            ? {
                  password: environment.PROXY_PASSWORD
              }
            : {}),
        ...(environment.PROXY_BYPASS
            ? {
                  bypass: environment.PROXY_BYPASS
              }
            : {})
    });
}

function readPositiveInteger(
    value: string | undefined,
    defaultValue: number,
    name: string
): number {
    if (value === undefined) {
        return defaultValue;
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(`${name} must be a positive integer`);
    }

    return parsed;
}
