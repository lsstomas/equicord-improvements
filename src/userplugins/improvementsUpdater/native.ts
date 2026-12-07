/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawn } from "child_process";
import { app, IpcMainInvokeEvent, shell } from "electron";
import { basename, dirname, join, resolve } from "path";

import { Exec, Status, Updater } from "./engine/updater";
import { parseRunRecord, RunRecord } from "./engine/updates";

const BUNDLE_URL = "https://github.com/lsstomas/equicord-improvements.git";
// The daily job publishes its last run on this branch, apart from main.
const RUN_RECORD_URL = "https://raw.githubusercontent.com/lsstomas/equicord-improvements/updater-status/last-run.json";

const children = new Set<ReturnType<typeof spawn>>();

function killTree(pid: number | undefined) {
    if (!pid) return;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else try { process.kill(pid); } catch { }
}

const exec: Exec = (command, args, options = {}) => new Promise(done => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;

    let stdout = "", stderr = "";
    const child = spawn(command, args, { cwd: options.cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);

    const abort = () => killTree(child.pid);
    options.signal?.addEventListener("abort", abort, { once: true });

    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk; options.onOutput?.(chunk.toString()); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk; options.onOutput?.(chunk.toString()); });
    child.on("error", error => { stderr += `${error.message}\n`; });
    child.on("close", code => {
        children.delete(child);
        options.signal?.removeEventListener("abort", abort);
        done({ code: code ?? 1, stdout, stderr });
    });
});

// Plugin natives are bundled into the build's dist\desktop\patcher.js, so the build is two folders up.
const runningBuild = resolve(__dirname, "..", "..");
const root = basename(dirname(runningBuild)) === "builds"
    ? dirname(dirname(runningBuild))
    : join(process.env.LOCALAPPDATA ?? app.getPath("userData"), "EquicordImprovements");

let updater: Updater | null = null;
const getUpdater = () => updater ??= new Updater({ root, runningBuild, runningResources: process.resourcesPath, bundleUrl: BUNDLE_URL, exec });

app.on("before-quit", () => {
    updater?.cancel();
    for (const child of children) killTree(child.pid);
});

const isSupported = () => process.platform === "win32";

type Result<T> = { ok: true; value: T; } | { ok: false; error: string; };

async function attempt<T>(work: () => T | Promise<T>): Promise<Result<T>> {
    try {
        return { ok: true, value: await work() };
    } catch (error: any) {
        return { ok: false, error: error?.message ?? String(error) };
    }
}

export function getStatus(_: IpcMainInvokeEvent): Promise<Result<Status>> {
    return attempt(() => getUpdater().status());
}

async function fetchLastRun(): Promise<RunRecord | null> {
    const response = await fetch(RUN_RECORD_URL);
    if (!response.ok) return null;
    return parseRunRecord(await response.json());
}

export function check(_: IpcMainInvokeEvent) {
    return attempt(async () => {
        const [result, lastRun] = await Promise.all([getUpdater().check(), fetchLastRun().catch(() => null)]);
        return { ...result, lastRun };
    });
}

export function startUpdate(_: IpcMainInvokeEvent) {
    return attempt(() => {
        if (!isSupported()) throw new Error("Updates run on Windows only");
        if (!getUpdater().start()) throw new Error("An update is already running, in this or another Discord window");
        return true;
    });
}

export function goBack(_: IpcMainInvokeEvent) {
    return attempt(() => {
        if (!isSupported()) throw new Error("Updates run on Windows only");
        getUpdater().goBack();
        return getUpdater().status();
    });
}

export function openLog(_: IpcMainInvokeEvent) {
    const log = updater?.status().job?.log;
    if (log) shell.showItemInFolder(log);
}

export const supported = (_: IpcMainInvokeEvent) => isSupported();
