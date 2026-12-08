/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Implement: starts the job of server/ on the VPS over SSH and follows it through the progress file it writes
// (server/decide.mjs progressOf). The script below runs on the VPS through `ssh <host> sh -s`.
import type { RunOutcome } from "./updates";

export const JOB_SERVICE = "equicord-improvements-daily.service";
const PROGRESS_FILE = "$HOME/.local/share/equicord-improvements-job/progress.json";
/** How long a started job may take to write its first progress before the watch gives up on it. */
const START_GRACE_SECONDS = 45;

/**
 * Prints `<systemd state>\t<fresh>\t<progress json>` every 3 seconds until the job ends. `fresh` is 1 once the
 * progress file was written by the run this watch started, or always when it only attaches to a running one.
 */
export function watchScript(start: boolean) {
    return [
        `svc=${JOB_SERVICE}`,
        `f="${PROGRESS_FILE}"`,
        "t0=$(date +%s)",
        start ? 'systemctl --user start --no-block "$svc" || exit 3' : ":",
        "while :; do",
        '  a=$(systemctl --user is-active "$svc" 2>/dev/null)',
        '  m=$(stat -c %Y "$f" 2>/dev/null || echo 0)',
        `  fresh=${start ? '$([ "$m" -ge "$t0" ] && echo 1 || echo 0)' : "1"}`,
        '  printf "%s\\t%s\\t" "$a" "$fresh"; cat "$f" 2>/dev/null | tr -d "\\n"; echo',
        '  case "$a" in activating|active|reloading|deactivating) ;;',
        `  *) if [ "$fresh" = 1 ] || [ $(( $(date +%s) - t0 )) -gt ${START_GRACE_SECONDS} ]; then break; fi ;;`,
        "  esac",
        "  sleep 3",
        "done",
        ""
    ].join("\n");
}

export interface Progress {
    ranAt: string;
    phases: string[];
    state: "running" | "done";
    phase?: number;
    detail?: string;
    outcome?: RunOutcome;
    step?: string;
    commit?: string;
    summary?: string;
}

export interface WatchLine {
    active: string;
    fresh: boolean;
    progress: Progress | null;
}

export function parseProgress(text: string): Progress | null {
    try {
        const value = JSON.parse(text);
        if (!value || typeof value.ranAt !== "string" || !Array.isArray(value.phases) || !["running", "done"].includes(value.state)) return null;
        return value as Progress;
    } catch {
        return null;
    }
}

export function parseWatchLine(line: string): WatchLine | null {
    const [active, fresh, ...rest] = line.replace(/\r$/, "").split("\t");
    if (!active || (fresh !== "0" && fresh !== "1")) return null;
    return { active: active.trim(), fresh: fresh === "1", progress: parseProgress(rest.join("\t")) };
}

const RUNNING = new Set(["activating", "active", "reloading", "deactivating"]);

/** systemd says the job is going. */
export const isServiceRunning = (active: string) => RUNNING.has(active);

export type PhaseState = "waiting" | "running" | "passed" | "failed" | "skipped";
export type VpsState = "starting" | "running" | RunOutcome | "stopped" | "failed";

export interface VpsJob {
    state: VpsState;
    startedAt: string;
    phases: Array<{ label: string; state: PhaseState; }>;
    detail?: string;
    step?: string;
    summary?: string;
    /** What went wrong outside the job: SSH, or a job that stopped without a record. */
    error?: string;
}

export const DEFAULT_PHASES = ["Fetch upstream", "Port with Neon", "Run checks", "Publish"];

function phasesAt(labels: string[], current: number, last: PhaseState): VpsJob["phases"] {
    return labels.map((label, index) => ({ label, state: index < current ? "passed" : index === current ? last : "waiting" }));
}

/** The job as the watch last saw it. `previous` keeps the phase a run was in when it ended blocked. */
export function vpsJobOf(line: WatchLine, startedAt: string, previous: VpsJob | null = null): VpsJob {
    const progress = line.fresh ? line.progress : null;
    const labels = progress?.phases?.length ? progress.phases : DEFAULT_PHASES;

    if (!progress) {
        if (RUNNING.has(line.active)) return { state: "starting", startedAt, phases: phasesAt(labels, 0, "running") };
        return { state: "starting", startedAt, phases: phasesAt(labels, 0, "waiting") };
    }

    if (progress.state === "running") {
        const phase = Math.min(Math.max(progress.phase ?? 0, 0), labels.length - 1);
        if (RUNNING.has(line.active)) return { state: "running", startedAt, phases: phasesAt(labels, phase, "running"), detail: progress.detail };
        return { state: "stopped", startedAt, phases: phasesAt(labels, phase, "failed"), error: "The job stopped without finishing. Its log is in runs/ on the VPS." };
    }

    const { outcome, step, summary } = progress;
    if (outcome === "published") return { state: "published", startedAt, phases: phasesAt(labels, labels.length, "passed"), summary };
    if (outcome === "nothing-new") return { state: "nothing-new", startedAt, phases: labels.map((label, index) => ({ label, state: index === 0 ? "passed" : "skipped" })) };

    const lastPhase = previous?.phases.findIndex(phase => phase.state === "running") ?? -1;
    return { state: "blocked", startedAt, phases: phasesAt(labels, lastPhase >= 0 ? lastPhase : 0, "failed"), step, summary };
}

export const isVpsJobRunning = (job: VpsJob | null) => job?.state === "starting" || job?.state === "running";
