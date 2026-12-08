/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./updater.css";

import { Button } from "@components/Button";
import type { ModalAction, RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, useEffect, useState } from "@webpack/common";
import type { ReactNode } from "react";

import type { BuildEntry } from "./engine/updater";
import type { Needs, Project, VersionRef } from "./engine/versions";
import { isVpsJobRunning } from "./engine/vps";
import { check, dismissVpsJob, implement, modalClosed, modalOpened, needsOfState, openLog, pendingRestart, restartInto, switchBuild, update, UpdaterState, useUpdaterState } from "./store";

type Tab = "equicord" | "goLiveBypass" | "builds";
const NAMES = { equicord: "Equicord", goLiveBypass: "GoLiveBypass" };

const short = (commit?: string | null) => commit ? commit.slice(0, 8) : null;
const versionOf = (ref: VersionRef | null) => ref?.version ?? short(ref?.commit) ?? "Unknown";

function ago(iso?: string) {
    if (!iso) return "";
    const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ── Track: upstream → your main → this PC ───────────────────────────────────

type Tone = "neutral" | "warn" | "good" | "brand";

function Card({ label, version, sub, badge, tone }: { label: string; version: string; sub: string | null; badge: string; tone: Tone; }) {
    return (
        <div className={`vc-iu-card vc-iu-card-${tone}`}>
            <div className="vc-iu-card-label">{label}</div>
            <div className="vc-iu-card-version">{version}</div>
            <div className="vc-iu-card-sub">{sub ?? " "}</div>
            <span className={`vc-iu-badge vc-iu-badge-${tone}`}>{badge}</span>
        </div>
    );
}

const Arrow = ({ active }: { active: boolean; }) => (
    <div className={`vc-iu-arrow${active ? " vc-iu-arrow-active" : ""}`} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </div>
);

function Track({ which, project, needs, ahead, restart }: { which: "equicord" | "goLiveBypass"; project: Project; needs: Needs; ahead: number | null; restart: boolean; }) {
    const isEquicord = which === "equicord";
    const upstreamSub = isEquicord
        ? [short(project.upstream?.commit), ahead ? `${ahead} commit${ahead === 1 ? "" : "s"} ahead` : null].filter(Boolean).join(" · ")
        : "stable release";
    const runningBadge = restart ? "Restart pending" : needs.behind ? "Update ready" : "Current";
    return (
        <div className="vc-iu-track">
            <Card label={isEquicord ? "Equicord upstream" : "Latest release"} version={project.upstream ? versionOf(project.upstream) : "Unreachable"} sub={project.upstream ? upstreamSub : "GitHub didn't answer"} badge="Source" tone="neutral" />
            <Arrow active={needs.implement} />
            <Card label="Your main" version={versionOf(project.main)} sub={isEquicord ? short(project.main?.commit) : "pinned in upstream.json"} badge={needs.implement ? "Behind upstream" : "Ported"} tone={needs.implement ? "warn" : "good"} />
            <Arrow active={needs.behind || restart} />
            <Card label="This PC" version={versionOf(project.running)} sub={isEquicord ? short(project.running?.commit) : "running now"} badge={runningBadge} tone={needs.behind || restart ? "brand" : "good"} />
        </div>
    );
}

// ── The panel under the track ───────────────────────────────────────────────

type StepState = "waiting" | "running" | "passed" | "failed" | "skipped";

function Steps({ title, where, steps }: { title: string; where: string; steps: Array<{ label: string; state: StepState; }>; }) {
    const current = steps.findIndex(step => step.state === "running");
    const done = steps.filter(step => step.state === "passed" || step.state === "skipped").length;
    return (
        <div className="vc-iu-box vc-iu-enter" role="status" aria-live="polite">
            <div className="vc-iu-box-head"><span>{title}</span><span className="vc-iu-muted">{where} · {current >= 0 ? `step ${current + 1} of ${steps.length}` : `${done} of ${steps.length}`}</span></div>
            <ol className="vc-iu-steps">
                {steps.map((step, index) => <li key={`${index}-${step.label}`} className={`vc-iu-step vc-iu-step-${step.state}`}><span className="vc-iu-step-dot" />{step.label}</li>)}
            </ol>
        </div>
    );
}

function Note({ title, children, tone = "plain" }: { title: string; children?: ReactNode; tone?: "plain" | "warn" | "good"; }) {
    return (
        <div className={`vc-iu-box vc-iu-box-${tone} vc-iu-enter`}>
            <div className="vc-iu-box-title">{title}</div>
            {children && <div className="vc-iu-box-body">{children}</div>}
        </div>
    );
}

function Panel({ state, which }: { state: UpdaterState; which: "equicord" | "goLiveBypass"; }) {
    const { status, overview } = state;
    const job = status?.job, vps = status?.vps;
    const needs = needsOfState(state);
    const restart = pendingRestart(status);

    if (job?.state === "running") return <Steps title="Building on this PC" where="Discord keeps running" steps={job.steps} />;
    if (vps && isVpsJobRunning(vps)) return <Steps title="Implementing on the VPS" where={vps.detail ?? "Neon ports, every check runs"} steps={vps.phases} />;
    if (job?.state === "failed") {
        return (
            <Note title={`The update stopped at ${job.failure?.step ?? "a step"}`} tone="warn">
                <p>Discord still runs the build it had. Nothing was switched.</p>
                {job.failure?.output && <pre className="vc-iu-pre">{job.failure.output}</pre>}
                {job.log && <Button size="small" variant="secondary" onClick={openLog}>Show the log</Button>}
            </Note>
        );
    }
    if (vps && (vps.state === "blocked" || vps.state === "failed" || vps.state === "stopped")) {
        return (
            <Note title={vps.state === "blocked" ? `Implement was blocked${vps.step ? ` at ${vps.step}` : ""}` : "Implement didn't finish"} tone="warn">
                <p>Your main stayed as it was.</p>
                {(vps.summary || vps.error) && <pre className="vc-iu-pre">{vps.error ?? vps.summary}</pre>}
                <Button size="small" variant="secondary" onClick={dismissVpsJob}>Dismiss</Button>
            </Note>
        );
    }
    if (vps?.state === "published") return <Note title="Published to your main" tone="good">{vps.summary && <p className="vc-iu-summary">{vps.summary}</p>}<p>Update builds it on this PC.</p></Note>;
    if (vps?.state === "nothing-new") return <Note title="Nothing new upstream">The VPS found nothing to port. <Button size="small" variant="secondary" onClick={dismissVpsJob}>OK</Button></Note>;
    if (restart) return <Note title="The new build is ready" tone="good">Restart Discord to start using it. The build you run now stays in Builds, so you can go back.</Note>;
    if (!overview) return <Note title={state.checking ? "Checking GitHub…" : "Not checked yet"}>{state.checkError}</Note>;

    const project = overview[which], own = needs![which];
    if (own.implement) {
        return (
            <Note title={`${NAMES[which]} ${versionOf(project.upstream)} isn't on your main yet`}>
                Implement starts the job on the VPS: Neon ports it, every check runs, and it's published to main. It takes about 5 minutes, and you can close this window meanwhile.
            </Note>
        );
    }
    if (needs!.update) {
        const { lastRun, mainCommit, commits } = overview;
        const fromJob = lastRun?.outcome === "published" && lastRun.commit === mainCommit && lastRun.summary;
        return (
            <Note title={`What's new on your main (${commits.length} commit${commits.length === 1 ? "" : "s"})`}>
                {fromJob
                    ? <p className="vc-iu-summary">{fromJob}</p>
                    : <ul className="vc-iu-commits">{commits.slice(0, 6).map(commit => <li key={commit.hash}><code>{commit.hash.slice(0, 7)}</code> {commit.subject}</li>)}</ul>}
            </Note>
        );
    }
    const blocked = overview.lastRun?.outcome === "blocked" ? overview.lastRun : null;
    if (blocked) {
        return (
            <Note title={`The last port was blocked${blocked.step ? ` at ${blocked.step}` : ""}`} tone="warn">
                <p>{when(blocked.ranAt)}. Your main stayed as it was.</p>
                {blocked.summary && <pre className="vc-iu-pre">{blocked.summary}</pre>}
            </Note>
        );
    }
    return <Note title="Nothing new">{NAMES[which]} {versionOf(project.running)} runs on this PC and matches your main and upstream.</Note>;
}

// ── Builds ──────────────────────────────────────────────────────────────────

function Builds({ state }: { state: UpdaterState; }) {
    const [confirm, setConfirm] = useState<string | null>(null);
    const { status } = state;
    if (!status) return null;
    const loads = (status.active ?? status.running).name;
    const busy = status.job?.state === "running";

    return (
        <div className="vc-iu-builds vc-iu-enter">
            <p className="vc-iu-muted">Up to three builds stay on this PC. Switching restarts Discord on the build you pick.</p>
            {status.builds.map((build: BuildEntry) => {
                const { record } = build;
                return (
                    <div key={build.name} className="vc-iu-build">
                        <div className="vc-iu-build-text">
                            <div className="vc-iu-build-name">{build.name}</div>
                            <div className="vc-iu-muted">
                                {record ? `Equicord ${record.equicordVersion} · GoLiveBypass ${record.goLiveBypassRelease} · ${when(record.builtAt)}` : `Installed by hand · ${when(build.builtAt)}`}
                            </div>
                        </div>
                        {build.name === status.running.name && <span className="vc-iu-badge vc-iu-badge-good">Running</span>}
                        {build.name === loads && build.name !== status.running.name && <span className="vc-iu-badge vc-iu-badge-brand">After restart</span>}
                        {build.name !== loads && build.switchable && !busy && (
                            <Button size="small" variant="secondary" onClick={() => setConfirm(build.name)}>{build.name === status.running.name ? "Keep this build" : "Switch to this build"}</Button>
                        )}
                    </div>
                );
            })}
            {confirm && (
                <div className="vc-iu-confirm vc-iu-enter">
                    <span>{confirm === status.running.name ? <>Discord keeps <code>{confirm}</code> after the next restart.</> : <>Discord restarts on <code>{confirm}</code>. Leave any call first.</>}</span>
                    <Button size="small" variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
                    <Button size="small" onClick={() => { const name = confirm; setConfirm(null); void switchBuild(name); }}>{confirm === status.running.name ? "Keep" : "Switch and restart"}</Button>
                </div>
            )}
        </div>
    );
}

// ── The modal ───────────────────────────────────────────────────────────────

function primaryAction(state: UpdaterState, tab: Tab): ModalAction {
    const { status, overview } = state;
    const needs = needsOfState(state);
    const restart = pendingRestart(status);
    if (status?.job?.state === "running") return { text: "Building…", variant: "primary", loading: true, disabled: true, onClick() { } };
    if (isVpsJobRunning(status?.vps ?? null)) return { text: "Implementing…", variant: "primary", loading: true, disabled: true, onClick() { } };
    if (restart) return { text: "Restart Discord", variant: "primary", onClick: () => restartInto(restart) };
    if (needs && overview && tab !== "builds" && needs[tab].implement) return { text: `Implement ${versionOf(overview[tab].upstream)}`, variant: "primary", onClick: () => void implement() };
    if (needs?.update) return { text: `Update to ${versionOf(overview!.equicord.main)}`, variant: "primary", onClick: () => void update() };
    if (needs && (needs.equicord.implement || needs.goLiveBypass.implement)) return { text: "Implement", variant: "primary", onClick: () => void implement() };
    return { text: "Up to date", variant: "primary", disabled: true, onClick() { } };
}

function UpdatesModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const state = useUpdaterState();
    const [tab, setTab] = useState<Tab>("equicord");
    useEffect(() => {
        modalOpened();
        return modalClosed;
    }, []);

    const { status, overview } = state;
    const needs = needsOfState(state);
    const running = status?.running.record;
    const subtitle = running
        ? `Running Equicord ${running.equicordVersion} with GoLiveBypass ${running.goLiveBypassRelease}`
        : overview ? `Running Equicord ${versionOf(overview.equicord.running)}` : "Equicord Improvements";
    const tabs: Array<{ id: Tab; label: string; dot: boolean; }> = [
        { id: "equicord", label: "Equicord", dot: !!needs && (needs.equicord.implement || needs.equicord.behind) },
        { id: "goLiveBypass", label: "GoLiveBypass", dot: !!needs && (needs.goLiveBypass.implement || needs.goLiveBypass.behind) },
        { id: "builds", label: "Builds", dot: false }
    ];
    const job = status?.job, vps = status?.vps;
    const progress = job?.state === "running"
        ? job.steps.filter(step => step.state === "passed" || step.state === "skipped").length / job.steps.length
        : vps && isVpsJobRunning(vps) ? vps.phases.filter(phase => phase.state === "passed").length / vps.phases.length : 0;

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Updates"
            subtitle={subtitle}
            actions={[primaryAction(state, tab)]}
            actionBarInput={
                <div className="vc-iu-checkbar">
                    <Button size="small" variant="secondary" disabled={state.checking || job?.state === "running"} onClick={() => void check()}>{state.checking ? "Checking…" : "Check for updates"}</Button>
                    <span className="vc-iu-muted">{state.checking ? "Asking GitHub…" : state.checkError ? `Check failed: ${state.checkError}` : overview ? `Checked ${ago(overview.checkedAt)}` : ""}</span>
                </div>
            }
        >
            <div className="vc-iu-panel">
                <div className="vc-iu-progress" aria-hidden="true"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
                <div className="vc-iu-tabs" role="tablist" aria-label="Updates">
                    {tabs.map(({ id, label, dot }) => (
                        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                            {label}{dot && <span className="vc-iu-tab-dot" aria-label="needs attention" />}
                        </button>
                    ))}
                </div>
                {state.actionError && <div className="vc-iu-error" role="alert">{state.actionError}</div>}
                {!state.supported && <div className="vc-iu-error">Updates run on Windows only. This Discord can still check.</div>}
                <div key={tab} className="vc-iu-content">
                    {tab === "builds"
                        ? <Builds state={state} />
                        : (
                            <>
                                {overview && needs && <Track which={tab} project={overview[tab]} needs={needs[tab]} ahead={tab === "equicord" ? overview.equicord.upstreamAhead : null} restart={!!pendingRestart(status)} />}
                                <Panel state={state} which={tab} />
                            </>
                        )}
                </div>
            </div>
        </Modal>
    );
}

export function openUpdates() {
    openModal(props => <UpdatesModal modalProps={props} />);
}
