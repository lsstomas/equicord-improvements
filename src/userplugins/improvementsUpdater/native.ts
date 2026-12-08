/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChildProcess, spawn } from "child_process";
import { app, IpcMainInvokeEvent, shell } from "electron";
import { existsSync } from "original-fs";
import { basename, dirname, join, resolve } from "path";

import { Exec, Status, Updater } from "./engine/updater";
import { parseRunRecord, RunRecord } from "./engine/updates";
import { latestStableRelease, Overview, parseLsRemote, VersionRef } from "./engine/versions";
import { DEFAULT_PHASES, isServiceRunning, isVpsJobRunning, parseWatchLine, VpsJob, vpsJobOf, watchScript } from "./engine/vps";

const BUNDLE_URL = "https://github.com/lsstomas/equicord-improvements.git";
const EQUICORD_URL = "https://github.com/Equicord/Equicord.git";
const EQUICORD_REPO = "Equicord/Equicord";
const GO_LIVE_BYPASS_URL = "https://github.com/bezumiya/GoLiveBypass.git";
const GO_LIVE_BYPASS_REPO = "bezumiya/GoLiveBypass";
// The job publishes its last run on this branch, apart from main.
const RUN_RECORD_URL = "https://raw.githubusercontent.com/lsstomas/equicord-improvements/updater-status/last-run.json";
const GITHUB_HEADERS = { "User-Agent": "equicord-improvements-updater", "Accept": "application/vnd.github+json" };

const children = new Set<ChildProcess>();

function killTree(pid: number | undefined) {
    if (!pid) return;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else try { process.kill(pid); } catch { }
}

function childEnv() {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    return env;
}

const exec: Exec = (command, args, options = {}) => new Promise(done => {
    let stdout = "", stderr = "";
    const child = spawn(command, args, { cwd: options.cwd, env: childEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);

    const abort = () => killTree(child.pid);
    options.signal?.addEventListener("abort", abort, { once: true });

    child.stdout!.on("data", (chunk: Buffer) => { stdout += chunk; options.onOutput?.(chunk.toString()); });
    child.stderr!.on("data", (chunk: Buffer) => { stderr += chunk; options.onOutput?.(chunk.toString()); });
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

// ── Implement: the job on the VPS, over SSH ─────────────────────────────────

let vps: VpsJob | null = null;
let watcher: ChildProcess | null = null;

/** Windows' own OpenSSH client, which reads %USERPROFILE%\.ssh\config like the terminal does. */
function sshCommand() {
    if (process.platform !== "win32") return "ssh";
    const bundled = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", "ssh.exe");
    return existsSync(bundled) ? bundled : "ssh";
}

const validHost = (host: string) => /^[A-Za-z0-9._@-]+$/.test(host);

/**
 * Follows the job on the VPS, starting it first when `start`. Without `start` it only attaches to a run already
 * going, so a run started by hand or from another Discord shows here too.
 */
function watch(host: string, start: boolean) {
    if (watcher) return;
    const startedAt = new Date().toISOString();
    if (start) vps = { state: "starting", startedAt, phases: DEFAULT_PHASES.map((label, index) => ({ label, state: index ? "waiting" : "running" })) };
    let followed = start, stderr = "", buffer = "";

    const child = spawn(sshCommand(), ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=20", host, "sh", "-s"], { env: childEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    watcher = child;
    children.add(child);
    child.stdin!.end(watchScript(start));

    child.stdout!.on("data", (chunk: Buffer) => {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const text of lines) {
            const line = parseWatchLine(text);
            if (!line) continue;
            if (!followed && !isServiceRunning(line.active)) continue;
            if (!followed) vps = null;
            followed = true;
            vps = vpsJobOf(line, vps?.startedAt ?? startedAt, vps);
        }
    });
    child.stderr!.on("data", (chunk: Buffer) => { stderr += chunk; });
    child.on("error", error => { stderr += `${error.message}\n`; });
    child.on("close", code => {
        children.delete(child);
        watcher = null;
        if (!followed || !isVpsJobRunning(vps)) return;
        const reason = stderr.trim().split(/\r?\n/).pop();
        const error = code === 255 ? `Couldn't reach ${host} over SSH${reason ? `: ${reason}` : ""}`
            : code === 3 ? `The VPS didn't start ${reason ? `the job: ${reason}` : "the job"}`
                : "The job didn't start on the VPS. Its log is in runs/ there.";
        vps = { ...vps!, state: "failed", error };
    });
}

export function implement(_: IpcMainInvokeEvent, host: string) {
    return attempt(() => {
        if (!validHost(host)) throw new Error(`"${host}" isn't an SSH host name`);
        if (watcher || isVpsJobRunning(vps)) throw new Error("The job is already running on the VPS");
        watch(host, true);
        return vps;
    });
}

/** Shows a run already going on the VPS, if there is one. */
export function attach(_: IpcMainInvokeEvent, host: string) {
    return attempt(() => {
        if (validHost(host) && !watcher && isSupported()) watch(host, false);
        return vps;
    });
}

export function dismissVpsJob(_: IpcMainInvokeEvent) {
    if (!isVpsJobRunning(vps)) vps = null;
}

// ── Status and check ────────────────────────────────────────────────────────

export function getStatus(_: IpcMainInvokeEvent): Promise<Result<Status & { vps: VpsJob | null; }>> {
    return attempt(() => ({ ...getUpdater().status(), vps }));
}

async function fetchJson(url: string, headers: Record<string, string> = {}) {
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response.json();
}

async function lsRemote(url: string, ...refs: string[]) {
    const result = await exec("git", ["ls-remote", url, ...refs]);
    if (result.code !== 0) throw new Error(`git ls-remote ${url} failed: ${result.stderr.trim().split("\n").pop()}`);
    return parseLsRemote(result.stdout);
}

async function equicordUpstream(pinned: string | null): Promise<{ ref: VersionRef; ahead: number | null; }> {
    const commit = (await lsRemote(EQUICORD_URL, "refs/heads/main")).get("refs/heads/main");
    if (!commit) throw new Error("Equicord has no main branch");
    const [pkg, compare] = await Promise.all([
        fetchJson(`https://raw.githubusercontent.com/${EQUICORD_REPO}/${commit}/package.json`).catch(() => null),
        pinned && pinned !== commit ? fetchJson(`https://api.github.com/repos/${EQUICORD_REPO}/compare/${pinned}...${commit}`, GITHUB_HEADERS).catch(() => null) : null
    ]);
    const ahead = pinned === commit ? 0 : typeof compare?.ahead_by === "number" ? compare.ahead_by : null;
    return { ref: { version: typeof pkg?.version === "string" ? pkg.version : null, commit }, ahead };
}

/** GoLiveBypass's newest stable release: GitHub's "latest", else the highest release tag. */
async function goLiveBypassLatest(): Promise<string | null> {
    try {
        const latest = await fetchJson(`https://api.github.com/repos/${GO_LIVE_BYPASS_REPO}/releases/latest`, GITHUB_HEADERS);
        const fromApi = latestStableRelease([String(latest?.tag_name ?? "")]);
        if (fromApi) return fromApi;
    } catch { }
    return latestStableRelease((await lsRemote(GO_LIVE_BYPASS_URL, "--tags", "refs/tags/v*")).keys());
}

async function fetchLastRun(): Promise<RunRecord | null> {
    const response = await fetch(RUN_RECORD_URL, { cache: "no-store" } as RequestInit);
    if (!response.ok) return null;
    return parseRunRecord(await response.json());
}

export function check(_: IpcMainInvokeEvent): Promise<Result<Overview>> {
    return attempt(async () => {
        const local = await getUpdater().check();
        const [equicord, goLiveBypass, lastRun] = await Promise.all([
            equicordUpstream(local.mainPins?.equicord.commit ?? null).catch(() => null),
            goLiveBypassLatest().catch(() => null),
            fetchLastRun().catch(() => null)
        ]);
        return {
            checkedAt: local.checkedAt,
            mainCommit: local.mainCommit,
            commits: local.commits,
            lastRun,
            equicord: { upstream: equicord?.ref ?? null, main: local.mainPins?.equicord ?? null, running: local.runningPins?.equicord ?? null, upstreamAhead: equicord?.ahead ?? null },
            goLiveBypass: { upstream: goLiveBypass ? { version: goLiveBypass, commit: null } : null, main: local.mainPins?.goLiveBypass ?? null, running: local.runningPins?.goLiveBypass ?? null }
        };
    });
}

// ── Update, switch ──────────────────────────────────────────────────────────

export function startUpdate(_: IpcMainInvokeEvent) {
    return attempt(() => {
        if (!isSupported()) throw new Error("Updates run on Windows only");
        if (!getUpdater().start()) throw new Error("An update is already running, in this or another Discord window");
        return true;
    });
}

export function switchTo(_: IpcMainInvokeEvent, name: string) {
    return attempt(() => {
        if (!isSupported()) throw new Error("Switching builds works on Windows only");
        if (getUpdater().status().job?.state === "running") throw new Error("An update is running");
        if (!/^[0-9a-f]{8}-[0-9a-f]{8}$/.test(name)) throw new Error(`${name} isn't a build name`);
        getUpdater().switchTo(name);
        return getUpdater().status();
    });
}

export function openLog(_: IpcMainInvokeEvent) {
    const log = updater?.status().job?.log;
    if (log) shell.showItemInFolder(log);
}

export const supported = (_: IpcMainInvokeEvent) => isSupported();
