import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
    checkRendererHealth,
    requestBotCheck,
    requestRender
} from "@/api/renderer-client";
import { BotCheckView } from "@/components/BotCheckView";
import { RenderControls } from "@/components/RenderControls";
import { ResultView, type ResultTab } from "@/components/ResultView";
import { TopBar } from "@/components/TopBar";
import { BOT_CHECKS } from "@/domain/bot-checks";
import type { BotCheckId, BotCheckResult } from "@domain/bot-checks.js";
import {
    addToRenderHistory,
    buildPreviewHtml,
    validateRenderUrl,
    type RenderHistoryItem
} from "@/domain/rendering";
import type { RenderOptions } from "@/domain/rendering";
import type { RenderResult } from "@domain/rendering.js";

type RenderState =
    | { status: "idle"; result: null }
    | { status: "loading"; result: RenderResult | null }
    | { status: "ready"; result: RenderResult }
    | { status: "error"; result: RenderResult | null; message: string };

type RequestSettings = Pick<
    RenderOptions,
    "url" | "timeoutMs" | "screenshot"
> & {
    proxyServer: string;
};

interface BotCheckPanelState {
    activeId: BotCheckId | null;
    loadingId: BotCheckId | null;
    results: Partial<Record<BotCheckId, BotCheckResult>>;
    errors: Partial<Record<BotCheckId, string>>;
}

function App() {
    const [settings, setSettings] = useState<RequestSettings>({
        url: "https://example.com",
        timeoutMs: 30_000,
        screenshot: true,
        proxyServer: ""
    });
    const [apiKey, setApiKey] = useState("");
    const [renderState, setRenderState] = useState<RenderState>({
        status: "idle",
        result: null
    });
    const [activeTab, setActiveTab] = useState<ResultTab>("preview");
    const [copied, setCopied] = useState(false);
    const [apiOnline, setApiOnline] = useState<boolean | null>(null);
    const [history, setHistory] = useState<RenderHistoryItem[]>([]);
    const [botPanel, setBotPanel] = useState<BotCheckPanelState>({
        activeId: null,
        loadingId: null,
        results: {},
        errors: {}
    });
    const result = renderState.result;
    const isLoading = renderState.status === "loading";
    const error = renderState.status === "error" ? renderState.message : null;
    const activeBotCheck = botPanel.activeId;
    const previewHtml = useMemo(
        () => (result ? buildPreviewHtml(result) : ""),
        [result]
    );

    useEffect(() => {
        void checkRendererHealth().then(setApiOnline);
    }, []);

    async function render(options: RenderOptions) {
        setBotPanel((state) => ({ ...state, activeId: null }));
        try {
            validateRenderUrl(options.url);
        } catch (validationError) {
            setRenderState({
                status: "error",
                result,
                message:
                    validationError instanceof Error
                        ? validationError.message
                        : "Enter a valid URL."
            });
            return;
        }

        setRenderState({ status: "loading", result });
        try {
            const next = await requestRender(options, apiKey);
            setRenderState({ status: "ready", result: next });
            setActiveTab("preview");
            setApiOnline(true);
            setHistory((items) => addToRenderHistory(items, next));
        } catch (renderError) {
            setRenderState({
                status: "error",
                result,
                message:
                    renderError instanceof Error
                        ? renderError.message
                        : "Could not reach the renderer."
            });
            void checkRendererHealth().then(setApiOnline);
        }
    }

    async function copyHtml() {
        if (!result) return;
        await navigator.clipboard.writeText(result.html);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1_500);
    }

    async function runBotCheck(id: BotCheckId) {
        setBotPanel((state) => ({
            ...state,
            loadingId: id,
            errors: { ...state.errors, [id]: undefined }
        }));
        try {
            const next = await requestBotCheck(id, apiKey);
            setBotPanel((state) => ({
                ...state,
                results: { ...state.results, [id]: next }
            }));
            setApiOnline(true);
        } catch (checkError) {
            setBotPanel((state) => ({
                ...state,
                errors: {
                    ...state.errors,
                    [id]:
                        checkError instanceof Error
                            ? checkError.message
                            : "Could not run this bot check."
                }
            }));
            void checkRendererHealth().then(setApiOnline);
        } finally {
            setBotPanel((state) =>
                state.loadingId === id ? { ...state, loadingId: null } : state
            );
        }
    }

    function selectPreset(id: BotCheckId) {
        setBotPanel((state) => ({ ...state, activeId: id }));
        const preset = BOT_CHECKS.find((check) => check.id === id);
        if (preset) {
            setSettings((state) => ({ ...state, url: preset.url }));
            setRenderState((state) => {
                if (state.status !== "error") return state;
                return state.result
                    ? { status: "ready", result: state.result }
                    : { status: "idle", result: null };
            });
        }
        if (!botPanel.results[id] && botPanel.loadingId !== id)
            void runBotCheck(id);
    }

    function getRenderOptions(): RenderOptions {
        const proxy = settings.proxyServer.trim();
        return {
            url: settings.url,
            timeoutMs: settings.timeoutMs,
            screenshot: settings.screenshot,
            ...(proxy ? { proxy: { server: proxy } } : {})
        };
    }

    function handleRenderSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void render(getRenderOptions());
    }

    return (
        <div className="app-shell">
            <TopBar
                apiOnline={apiOnline}
                activePreset={botPanel.activeId}
                loadingBotCheck={botPanel.loadingId}
                onSelectPreset={selectPreset}
            />
            <main className="workspace">
                <RenderControls
                    url={settings.url}
                    apiKey={apiKey}
                    timeoutMs={settings.timeoutMs}
                    includeScreenshot={settings.screenshot}
                    proxyServer={settings.proxyServer}
                    isLoading={isLoading}
                    error={error}
                    history={history}
                    onUrlChange={(url) =>
                        setSettings((state) => ({ ...state, url }))
                    }
                    onApiKeyChange={setApiKey}
                    onTimeoutChange={(timeoutMs) =>
                        setSettings((state) => ({ ...state, timeoutMs }))
                    }
                    onScreenshotChange={(screenshot) =>
                        setSettings((state) => ({ ...state, screenshot }))
                    }
                    onProxyChange={(proxyServer) =>
                        setSettings((state) => ({ ...state, proxyServer }))
                    }
                    onSubmit={handleRenderSubmit}
                    onHistorySelect={(item) =>
                        setSettings((state) => ({ ...state, url: item.url }))
                    }
                    onHistoryClear={() => setHistory([])}
                />
                <section className="result-panel" aria-label="Render output">
                    {activeBotCheck ? (
                        <BotCheckView
                            definition={
                                BOT_CHECKS.find(
                                    (check) => check.id === activeBotCheck
                                ) ?? BOT_CHECKS[0]
                            }
                            result={botPanel.results[activeBotCheck]}
                            error={botPanel.errors[activeBotCheck]}
                            isLoading={botPanel.loadingId === activeBotCheck}
                            onRun={() => void runBotCheck(activeBotCheck)}
                        />
                    ) : result ? (
                        <ResultView
                            result={result}
                            previewHtml={previewHtml}
                            activeTab={activeTab}
                            setActiveTab={setActiveTab}
                            onCopy={() => void copyHtml()}
                            copied={copied}
                            onRerun={() => void render(getRenderOptions())}
                            isLoading={isLoading}
                        />
                    ) : (
                        <EmptyState isLoading={isLoading} />
                    )}
                </section>
            </main>
        </div>
    );
}

function EmptyState({ isLoading }: { isLoading: boolean }) {
    return (
        <div className="empty-state" role="status">
            <h2>{isLoading ? "Rendering page…" : "Render output"}</h2>
            <p>
                {isLoading
                    ? "Waiting for the page to finish loading."
                    : "Rendered page details will appear here."}
            </p>
        </div>
    );
}

export default App;
