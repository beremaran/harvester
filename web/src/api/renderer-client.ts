import type { BotCheckId, BotCheckResult } from "@domain/bot-checks.js";
import type { RenderResult } from "@domain/rendering.js";
import type { RenderOptions } from "@/domain/rendering";

export async function checkRendererHealth(): Promise<boolean> {
    try {
        const response = await fetch("/health");
        return response.ok;
    } catch {
        return false;
    }
}

export async function requestRender(
    options: RenderOptions,
    apiKey?: string
): Promise<RenderResult> {
    return requestJson<RenderResult>(
        "/render",
        {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(options)
        },
        "The render failed.",
        apiKey
    );
}

export async function requestBotCheck(
    id: BotCheckId,
    apiKey?: string
): Promise<BotCheckResult> {
    return requestJson<BotCheckResult>(
        `/bot-check/${id}`,
        { method: "POST" },
        "The bot check failed.",
        apiKey
    );
}

async function requestJson<T extends object>(
    input: RequestInfo | URL,
    init: RequestInit,
    fallbackError: string,
    apiKey?: string
): Promise<T> {
    const headers = new Headers(init.headers);
    if (apiKey) headers.set("authorization", `Bearer ${apiKey}`);
    const response = await fetch(input, { ...init, headers });
    const body = (await response.json()) as T | { error?: string };

    if (!response.ok) {
        const message =
            "error" in body && body.error ? body.error : fallbackError;
        throw new Error(message);
    }

    return body as T;
}
