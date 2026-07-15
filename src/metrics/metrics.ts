import type { BlockOutcome } from "../render/blocking.js";
import type { BotCheckId, BotCheckStatus } from "../bot-check/bot-checks.js";

export type RenderOutcome =
    BlockOutcome | "invalid_target" | "invalid_proxy" | "error";

export type RenderRejection = "host_not_allowed" | "unauthorized";
export type BrowserLaunchOutcome = "success" | "failure";

export interface RenderQueue {
    readonly activeCount: number;
    readonly pendingCount: number;
    readonly concurrency: number;
}

export interface Metrics {
    renderClassified(outcome: BlockOutcome, vendor: string): void;
    browserLaunched(outcome: BrowserLaunchOutcome): void;
    browserUp(up: boolean): void;
    botCheckVerdict(check: BotCheckId, status: BotCheckStatus): void;
    botCheckDuration(check: BotCheckId, seconds: number): void;
    renderCompleted(outcome: RenderOutcome, seconds: number): void;
    renderRejected(reason: RenderRejection): void;
    trackRenderQueue(queue: RenderQueue): void;
    readonly contentType: string;
    scrape(): Promise<string>;
}
