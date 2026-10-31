import { ArrowUpRight, Bot, LoaderCircle, PanelTop } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { BOT_CHECKS } from "@/domain/bot-checks";
import type { BotCheckId } from "@domain/bot-checks.js";

interface TopBarProps {
    apiOnline: boolean | null;
    activePreset: BotCheckId | null;
    loadingBotCheck: BotCheckId | null;
    onSelectPreset: (id: BotCheckId) => void;
}

export function TopBar({
    apiOnline,
    activePreset,
    loadingBotCheck,
    onSelectPreset
}: TopBarProps) {
    return (
        <header className="topbar">
            <a className="brand" href="/" aria-label="Harvester home">
                <PanelTop size={18} aria-hidden="true" />
                <span>Harvester</span>
            </a>
            <nav className="preset-bar" aria-label="Bot check presets">
                <span className="preset-label">
                    <Bot size={14} aria-hidden="true" /> Checks
                </span>
                {BOT_CHECKS.map((check) => (
                    <button
                        type="button"
                        key={check.id}
                        className={
                            activePreset === check.id
                                ? "preset-button selected"
                                : "preset-button"
                        }
                        aria-pressed={activePreset === check.id}
                        title={check.description}
                        onClick={() => onSelectPreset(check.id)}
                    >
                        {loadingBotCheck === check.id && (
                            <LoaderCircle
                                className="spin"
                                size={13}
                                aria-label="Running"
                            />
                        )}
                        {check.shortLabel}
                    </button>
                ))}
            </nav>
            <div className="topbar-actions">
                <Badge
                    variant={
                        apiOnline === null
                            ? "outline"
                            : apiOnline
                              ? "success"
                              : "danger"
                    }
                >
                    <span className="status-dot" aria-hidden="true" />
                    {apiOnline === null
                        ? "Checking"
                        : apiOnline
                          ? "Online"
                          : "Offline"}
                </Badge>
                <a
                    className="docs-link"
                    href="/health"
                    target="_blank"
                    rel="noreferrer"
                >
                    Health <ArrowUpRight size={14} aria-hidden="true" />
                </a>
            </div>
        </header>
    );
}
