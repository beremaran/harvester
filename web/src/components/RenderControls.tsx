import type { FormEvent } from "react";
import {
    Globe2,
    History,
    Image as ImageIcon,
    LoaderCircle,
    Network,
    Play,
    TerminalSquare,
    Trash2
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatHistoryTime, type RenderHistoryItem } from "@/domain/rendering";

const SAMPLE_URLS = [
    { label: "Example", url: "https://example.com" },
    { label: "GitHub", url: "https://github.com" },
    { label: "MDN", url: "https://developer.mozilla.org" }
];

interface RenderControlsProps {
    url: string;
    apiKey: string;
    timeoutMs: number;
    includeScreenshot: boolean;
    proxyServer: string;
    isLoading: boolean;
    error: string | null;
    history: RenderHistoryItem[];
    onUrlChange: (value: string) => void;
    onApiKeyChange: (value: string) => void;
    onTimeoutChange: (value: number) => void;
    onScreenshotChange: (value: boolean) => void;
    onProxyChange: (value: string) => void;
    onSubmit: (event: FormEvent<HTMLFormElement>) => void;
    onHistorySelect: (item: RenderHistoryItem) => void;
    onHistoryClear: () => void;
}

export function RenderControls({
    url,
    apiKey,
    timeoutMs,
    includeScreenshot,
    proxyServer,
    isLoading,
    error,
    history,
    onUrlChange,
    onApiKeyChange,
    onTimeoutChange,
    onScreenshotChange,
    onProxyChange,
    onSubmit,
    onHistorySelect,
    onHistoryClear
}: RenderControlsProps) {
    return (
        <aside className="control-panel">
            <div className="panel-heading">
                <h1>Render a page</h1>
                <p>Load a page in a clean browser session.</p>
            </div>

            <form onSubmit={onSubmit} className="render-form">
                <div className="field-group">
                    <label htmlFor="api-key">API key</label>
                    <Input
                        id="api-key"
                        type="password"
                        value={apiKey}
                        onChange={(event) => onApiKeyChange(event.target.value)}
                        placeholder="Enter key when required"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                    />
                </div>

                <div className="field-group">
                    <label htmlFor="url">Page URL</label>
                    <div className="url-input-wrap">
                        <Globe2 size={16} aria-hidden="true" />
                        <Input
                            id="url"
                            type="url"
                            value={url}
                            onChange={(event) =>
                                onUrlChange(event.target.value)
                            }
                            placeholder="https://example.com"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            required
                        />
                    </div>
                    <div className="sample-list" aria-label="Sample sites">
                        {SAMPLE_URLS.map((sample) => (
                            <button
                                type="button"
                                key={sample.url}
                                onClick={() => onUrlChange(sample.url)}
                            >
                                {sample.label}
                            </button>
                        ))}
                    </div>
                </div>

                <fieldset className="field-group option-fieldset">
                    <legend>Timeout</legend>
                    <div className="timeout-options">
                        {[10_000, 30_000, 60_000].map((value) => (
                            <button
                                type="button"
                                key={value}
                                className={
                                    timeoutMs === value ? "selected" : undefined
                                }
                                aria-pressed={timeoutMs === value}
                                onClick={() => onTimeoutChange(value)}
                            >
                                {value / 1000}s
                            </button>
                        ))}
                    </div>
                </fieldset>

                <div className="field-group">
                    <label htmlFor="proxy">Proxy</label>
                    <div className="url-input-wrap">
                        <Network size={16} aria-hidden="true" />
                        <Input
                            id="proxy"
                            value={proxyServer}
                            onChange={(event) =>
                                onProxyChange(event.target.value)
                            }
                            placeholder="Server default"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                        />
                    </div>
                </div>

                <div className="option-card">
                    <ImageIcon size={18} aria-hidden="true" />
                    <label htmlFor="screenshot-switch">
                        Full-page screenshot
                    </label>
                    <Switch
                        id="screenshot-switch"
                        checked={includeScreenshot}
                        onCheckedChange={onScreenshotChange}
                        aria-label="Include full-page screenshot"
                    />
                </div>

                {error && (
                    <div className="error-message" role="alert">
                        <TerminalSquare size={16} aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <Button
                    className="render-button"
                    type="submit"
                    disabled={isLoading}
                >
                    {isLoading ? (
                        <LoaderCircle className="spin" size={17} />
                    ) : (
                        <Play size={16} fill="currentColor" />
                    )}
                    {isLoading ? "Rendering page" : "Run render"}
                </Button>
            </form>

            {history.length > 0 && (
                <section
                    className="history-section"
                    aria-label="Recent renders"
                >
                    <div className="history-title">
                        <span>
                            <History size={15} aria-hidden="true" /> Recent
                            renders
                        </span>
                        <button
                            type="button"
                            onClick={onHistoryClear}
                            aria-label="Clear render history"
                        >
                            <Trash2 size={13} aria-hidden="true" /> Clear
                        </button>
                    </div>
                    <div className="history-list">
                        {history.map((item) => (
                            <button
                                type="button"
                                key={item.url}
                                className="history-item"
                                onClick={() => onHistorySelect(item)}
                            >
                                <span className="history-copy">
                                    <strong>{item.title}</strong>
                                    <small>
                                        {formatHistoryTime(item.renderedAt)} ·{" "}
                                        {item.durationMs} ms
                                    </small>
                                </span>
                            </button>
                        ))}
                    </div>
                </section>
            )}
        </aside>
    );
}
