/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { plugins } from "@api/PluginManager";
import { Settings, SettingsStore } from "@api/Settings";
import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { relaunch } from "@utils/native";
import { PluginNative } from "@utils/types";
import { Alerts, React, SelectedChannelStore, useEffect, useState } from "@webpack/common";

import type { BuildInfo, Status, Step } from "./engine/updater";
import type { Commit, RunRecord } from "./engine/updates";

export const Native = VencordNative.pluginHelpers.ImprovementsUpdater as PluginNative<typeof import("./native")>;

export interface CheckState {
    checkedAt: string;
    mainCommit: string;
    commits: Commit[];
    lastRun: RunRecord | null;
}

const short = (commit?: string | null) => commit?.slice(0, 8) ?? "unknown";
const when = (iso?: string) => iso ? new Date(iso).toLocaleString() : "unknown";

const STEP_MARK: Record<Step["state"], string> = { waiting: "○", running: "…", passed: "✓", failed: "✗", skipped: "–" };

const OUTCOME_TEXT = {
    "published": "published an update to main",
    "nothing-new": "found nothing new",
    "blocked": "was blocked"
};

const box: React.CSSProperties = { padding: "10px 12px", borderRadius: 8, background: "var(--background-base-lower, var(--background-secondary))", marginBottom: 12 };
const pre: React.CSSProperties = { whiteSpace: "pre-wrap", fontFamily: "var(--font-code)", fontSize: 12, maxHeight: 240, overflow: "auto", margin: "6px 0 0" };

function BuildSummary({ build }: { build: BuildInfo; }) {
    const { record } = build;
    if (!record) return <Paragraph>{build.name}, installed without a build record. Its details appear after the first update.</Paragraph>;
    return (
        <Paragraph>
            Equicord {record.equicordVersion} ({short(record.equicordCommit)}), bundle {short(record.bundleCommit)},
            GoLiveBypass {record.goLiveBypassRelease}. Built {when(record.builtAt)}.
        </Paragraph>
    );
}

/**
 * Turns on the bundle's plugins that the running Discord doesn't have yet, before the restart that loads them,
 * and waits for settings.json: a running Discord would overwrite a file written from outside.
 */
async function enableNewPlugins(build: BuildInfo | null) {
    for (const name of build?.record?.plugins ?? []) {
        if (name in plugins) continue;
        Settings.plugins[name] = { ...Settings.plugins[name], enabled: true };
    }
    Settings.autoUpdate = false;
    await VencordNative.settings.set(SettingsStore.plain, "plugins");
}

function restartInto(build: BuildInfo | null) {
    const restart = async () => {
        await enableNewPlugins(build);
        relaunch();
    };
    if (!SelectedChannelStore.getVoiceChannelId()) return restart();
    Alerts.show({
        title: "Restart Discord?",
        body: "You're in a call. Restarting quits Discord completely and leaves the call.",
        confirmText: "Restart",
        cancelText: "Not now",
        onConfirm: restart
    });
}

export function UpdaterPage({ initialCheck, onChecked }: { initialCheck: CheckState | null; onChecked(check: CheckState): void; }) {
    const [supported, setSupported] = useState<boolean | null>(null);
    const [status, setStatus] = useState<Status | null>(null);
    const [check, setCheck] = useState<CheckState | null>(initialCheck);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const refresh = async () => {
        const result = await Native.getStatus();
        if (result.ok) setStatus(result.value);
        else setError(result.error);
    };

    const runCheck = async () => {
        setBusy(true);
        const result = await Native.check();
        setBusy(false);
        if (!result.ok) return setError(result.error);
        setError(null);
        setCheck(result.value);
        onChecked(result.value);
    };

    useEffect(() => {
        Native.supported().then(setSupported);
        refresh();
        if (!initialCheck) runCheck();
    }, []);

    const running = status?.job?.state === "running";
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(refresh, 1000);
        return () => clearInterval(timer);
    }, [running]);

    if (supported === false) return <Paragraph>ImprovementsUpdater updates Discord on Windows only. On this system, follow AGENTS.md to update.</Paragraph>;
    if (!status) return <Paragraph>{error ?? "Loading…"}</Paragraph>;

    const pendingRestart = status.active !== null && status.active.name !== status.running.name;
    const { job } = status;

    const update = async () => {
        const result = await Native.startUpdate();
        if (!result.ok) setError(result.error);
        await refresh();
    };

    const goBack = async () => {
        const result = await Native.goBack();
        if (!result.ok) return setError(result.error);
        setError(null);
        setStatus(result.value);
    };

    return (
        <div>
            {error && <div style={{ ...box, color: "var(--text-feedback-critical, var(--text-danger))" }}>{error}</div>}

            <Heading tag="h5">Running build</Heading>
            <div style={box}><BuildSummary build={status.running} /></div>

            {pendingRestart && (
                <div style={box}>
                    <Paragraph>Discord loads {status.active!.name} after a restart. ActivityTracker and VoiceChannelLog need a full restart, so a reload isn't enough.</Paragraph>
                </div>
            )}

            <Heading tag="h5">What's new on main</Heading>
            <div style={box}>
                {!check && <Paragraph>{busy ? "Checking…" : "Not checked yet."}</Paragraph>}
                {check && check.commits.length === 0 && <Paragraph>Up to date. Checked {when(check.checkedAt)}.</Paragraph>}
                {check && check.commits.map(commit => (
                    <div key={commit.hash} style={{ marginBottom: 10 }}>
                        <Paragraph weight="semibold">{commit.subject}</Paragraph>
                        <Paragraph size="xs">{short(commit.hash)} · {when(commit.date)}</Paragraph>
                        {commit.body && <div style={pre}>{commit.body}</div>}
                    </div>
                ))}
            </div>

            <Heading tag="h5">Last daily run</Heading>
            <div style={box}>
                {!check?.lastRun && <Paragraph>No run recorded yet.</Paragraph>}
                {check?.lastRun && (
                    <>
                        <Paragraph>{when(check.lastRun.ranAt)}: the server {OUTCOME_TEXT[check.lastRun.outcome]}{check.lastRun.step ? ` at "${check.lastRun.step}"` : ""}.</Paragraph>
                        {check.lastRun.summary && <div style={pre}>{check.lastRun.summary}</div>}
                    </>
                )}
            </div>

            {job && (
                <>
                    <Heading tag="h5">{job.state === "running" ? "Updating" : job.state === "failed" ? "Update failed" : "Update ready"}{job.build ? `: ${job.build}` : ""}</Heading>
                    <div style={box}>
                        {job.steps.map(step => <Paragraph key={step.id}>{STEP_MARK[step.state]} {step.label}</Paragraph>)}
                        {job.failure && (
                            <>
                                <Paragraph weight="semibold" style={{ marginTop: 8 }}>{job.failure.step} failed. Discord keeps loading the running build.</Paragraph>
                                <div style={pre}>{job.failure.output}</div>
                            </>
                        )}
                        {job.log && <Button size="small" variant="secondary" style={{ marginTop: 8 }} onClick={() => Native.openLog()}>Open log</Button>}
                    </div>
                </>
            )}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button size="small" variant="secondary" disabled={busy || running} onClick={runCheck}>Check now</Button>
                <Button size="small" disabled={running || !check?.commits.length} onClick={update}>Update</Button>
                {pendingRestart && <Button size="small" variant="positive" disabled={running} onClick={() => restartInto(status.active)}>Restart to apply</Button>}
                <Button size="small" variant="dangerSecondary" disabled={running || !status.previous} onClick={goBack}>Go back to the previous build</Button>
            </div>
        </div>
    );
}
