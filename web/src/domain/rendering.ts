import type { RenderResult } from "@domain/rendering.js";

export interface RenderOptions {
    url: string;
    timeoutMs: number;
    screenshot: boolean;
    proxy?: { server: string };
}
export interface RenderHistoryItem {
    url: string;
    title: string;
    status: number;
    durationMs: number;
    renderedAt: Date;
}

export function validateRenderUrl(value: string): void {
    let url: URL;

    try {
        url = new URL(value);
    } catch {
        throw new Error("Enter a valid URL.");
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("Use an HTTP or HTTPS address.");
    }
}

export function buildPreviewHtml(result: RenderResult): string {
    const finalUrl = result.finalUrl.replaceAll('"', "&quot;");
    return result.html.replace(
        /<head([^>]*)>/i,
        `<head$1><base href="${finalUrl}">`
    );
}

export function addToRenderHistory(
    history: RenderHistoryItem[],
    result: RenderResult,
    renderedAt = new Date()
): RenderHistoryItem[] {
    const item = {
        url: result.finalUrl,
        title: result.title || new URL(result.finalUrl).hostname,
        status: result.status,
        durationMs: result.durationMs,
        renderedAt
    };

    return [
        item,
        ...history.filter((previous) => previous.url !== item.url)
    ].slice(0, 5);
}

export function formatDocumentSize(value: string): string {
    const bytes = new Blob([value]).size;
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
}

export function formatHistoryTime(date: Date): string {
    return new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit"
    }).format(date);
}
