/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// What the header icon and the modal show, shared by both: the last check, the local update, the job on the
// VPS and the builds. Status is polled while something runs or the modal is open.
import { plugins } from "@api/PluginManager";
import { Settings, SettingsStore } from "@api/Settings";
import { relaunch } from "@utils/native";
import { PluginNative } from "@utils/types";
import { Alerts, SelectedChannelStore, useEffect, useReducer } from "@webpack/common";

import type { BuildInfo, Status } from "./engine/updater";
import { AllNeeds, needsOf, Overview } from "./engine/versions";
import { isVpsJobRunning, VpsJob } from "./engine/vps";
import { settings } from "./settings";

export const Native = VencordNative.pluginHelpers.ImprovementsUpdater as PluginNative<typeof import("./native")>;

export type FullStatus = Status & { vps: VpsJob | null; };

export interface UpdaterState {
    supported: boolean;
    overview: Overview | null;
    status: FullStatus | null;
    checking: boolean;
    checkError: string | null;
    actionError: string | null;
}

let state: UpdaterState = { supported: false, overview: null, status: null, checking: false, checkError: null, actionError: null };
const listeners = new Set<() => void>();
let modalsOpen = 0;
let poll: ReturnType<typeof setTimeout> | null = null;

function set(patch: Partial<UpdaterState>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
}

export function useUpdaterState() {
    const [, update] = useReducer((count: number) => count + 1, 0);
    useEffect(() => {
        listeners.add(update);
        return () => void listeners.delete(update);
    }, []);
    return state;
}

export const isBusy = (status: FullStatus | null) => status?.job?.state === "running" || isVpsJobRunning(status?.vps ?? null);

/** The build Discord loads after a restart, when it isn't the one running. */
export const pendingRestart = (status: FullStatus | null) =>
    status?.active && status.active.name !== status.running.name ? status.active : null;

export const needsOfState = ({ overview }: UpdaterState): AllNeeds | null => overview && needsOf(overview);

export type Tone = "idle" | "pending" | "busy" | "alert";

export function toneOf(current: UpdaterState): Tone {
    const { status, overview } = current;
    if (isBusy(status)) return "busy";
    const vps = status?.vps?.state;
    if (status?.job?.state === "failed" || vps === "blocked" || vps === "failed" || vps === "stopped") return "alert";
    if (!vps && overview?.lastRun?.outcome === "blocked") return "alert";
    const needs = needsOfState(current);
    if (pendingRestart(status) || needs?.update || needs?.equicord.implement || needs?.goLiveBypass.implement) return "pending";
    return "idle";
}

function schedule() {
    if (poll) clearTimeout(poll);
    poll = null;
    const busy = isBusy(state.status);
    if (busy || modalsOpen) poll = setTimeout(refreshStatus, busy ? 1500 : 5000);
}

export async function refreshStatus() {
    const before = state.status?.vps;
    const result = await Native.getStatus();
    if (result.ok) set({ status: result.value });
    const after = state.status?.vps;
    // A port just landed on main: what's there changed.
    if (isVpsJobRunning(before ?? null) && after?.state === "published") void check();
    schedule();
}

export async function check() {
    if (state.checking) return;
    set({ checking: true, checkError: null });
    const result = await Native.check();
    set(result.ok ? { checking: false, overview: result.value } : { checking: false, checkError: result.error });
    await refreshStatus();
}

async function act(work: () => Promise<{ ok: boolean; error?: string; }>) {
    set({ actionError: null });
    const result = await work();
    if (!result.ok) set({ actionError: result.error ?? "Something went wrong" });
    await refreshStatus();
    return result.ok;
}

export const implement = () => act(() => Native.implement(settings.store.vpsHost));
export const update = () => act(() => Native.startUpdate());
export const dismissVpsJob = () => act(async () => { await Native.dismissVpsJob(); return { ok: true }; });
export const openLog = () => Native.openLog();

export async function init() {
    set({ supported: await Native.supported() });
    await refreshStatus();
}

export function modalOpened() {
    modalsOpen++;
    void Native.attach(settings.store.vpsHost).then(refreshStatus);
    const stale = !state.overview || Date.now() - Date.parse(state.overview.checkedAt) > 5 * 60 * 1000;
    if (stale && state.status?.job?.state !== "running") void check();
    else void refreshStatus();
}

export function modalClosed() {
    modalsOpen = Math.max(0, modalsOpen - 1);
    schedule();
}

export function stopPolling() {
    if (poll) clearTimeout(poll);
    poll = null;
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

export function restartInto(build: BuildInfo | null) {
    const restart = async () => {
        await enableNewPlugins(build);
        relaunch();
    };
    if (!SelectedChannelStore.getVoiceChannelId()) return void restart();
    Alerts.show({
        title: "Restart Discord?",
        body: "You're in a call. Restarting quits Discord completely and leaves the call.",
        confirmText: "Restart",
        cancelText: "Not now",
        onConfirm: restart
    });
}

/** Points Discord to another build and restarts into it; the running build needs no restart. */
export async function switchBuild(name: string) {
    let target: BuildInfo | null = null;
    const ok = await act(async () => {
        const result = await Native.switchTo(name);
        if (result.ok) target = result.value.builds.find(build => build.name === name) ?? null;
        return result;
    });
    if (ok && state.status && name !== state.status.running.name) restartInto(target);
}
