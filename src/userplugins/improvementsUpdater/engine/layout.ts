/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The managed folder, %LOCALAPPDATA%\EquicordImprovements on Windows:
//   bundle\              clone of this repository, checked out at the commit being built
//   upstream\            shallow clone of Equicord; every build is a worktree of it
//   builds\<eq 8>-<bundle 8>\  one build, with improvements-build.json once every check passed
//   tools\pnpm-<version>\      pnpm at the version Equicord asks for
//   backups\<timestamp>\       loaders saved before each switch
//   logs\<build>.log           output of the last update of that build
//   state.json                 the build Discord ran before the last switch
//   update.lock                held while an update runs
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "original-fs";
import { join } from "path";

export const RECORD_FILE = "improvements-build.json";

export interface BuildRecord {
    name: string;
    equicordCommit: string;
    equicordVersion: string;
    bundleCommit: string;
    goLiveBypassRelease: string;
    /** The bundle's plugins in this build, so the ones new to Discord can be turned on. */
    plugins: string[];
    builtAt: string;
    checks: string[];
}

export interface Layout {
    root: string;
    bundle: string;
    upstream: string;
    builds: string;
    tools: string;
    backups: string;
    logs: string;
    state: string;
    lock: string;
}

export function layoutOf(root: string): Layout {
    return {
        root,
        bundle: join(root, "bundle"),
        upstream: join(root, "upstream"),
        builds: join(root, "builds"),
        tools: join(root, "tools"),
        backups: join(root, "backups"),
        logs: join(root, "logs"),
        state: join(root, "state.json"),
        lock: join(root, "update.lock")
    };
}

export const buildName = (equicordCommit: string, bundleCommit: string) => `${equicordCommit.slice(0, 8)}-${bundleCommit.slice(0, 8)}`;

const readJson = (path: string) => {
    try {
        // A BOM, as Windows PowerShell 5.1 writes, isn't JSON.
        return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    } catch {
        return null;
    }
};

const isRecord = (value: any): value is BuildRecord =>
    value && typeof value === "object"
    && ["name", "equicordCommit", "equicordVersion", "bundleCommit", "goLiveBypassRelease", "builtAt"].every(key => typeof value[key] === "string" && value[key])
    && Array.isArray(value.plugins) && value.plugins.every((name: unknown) => typeof name === "string")
    && Array.isArray(value.checks);

/** A build's record, or null while it is unfinished. A build without one is never loaded. */
export function readRecord(build: string): BuildRecord | null {
    const record = readJson(join(build, RECORD_FILE));
    return isRecord(record) ? record : null;
}

export function writeRecord(build: string, record: BuildRecord) {
    writeFileSync(join(build, RECORD_FILE), JSON.stringify(record, null, 4));
}

export function listBuilds(layout: Layout): string[] {
    if (!existsSync(layout.builds)) return [];
    return readdirSync(layout.builds, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
}

export interface State {
    /** The build **Go back** switches to. */
    previous?: string;
}

export const readState = (layout: Layout): State => readJson(layout.state) ?? {};

export function writeState(layout: Layout, state: State) {
    mkdirSync(layout.root, { recursive: true });
    writeFileSync(layout.state, JSON.stringify(state, null, 4));
}

/** How many builds stay on the PC, so Builds can switch back to any of them. */
export const MAX_BUILDS = 3;

/** When a build was made: its record's date, or its folder's for a build installed by hand. */
export function builtAtOf(layout: Layout, name: string): string {
    const record = readRecord(join(layout.builds, name));
    if (record) return record.builtAt;
    try {
        return statSync(join(layout.builds, name)).mtime.toISOString();
    } catch {
        return new Date(0).toISOString();
    }
}

/**
 * The builds to remove: the ones always kept (active, running, the one being built) stay, then the newest
 * complete others until there are `max`. Unfinished builds go.
 */
export function buildsToRemove(builds: Array<{ name: string; builtAt: string; complete: boolean; }>, keep: Array<string | null | undefined>, max = MAX_BUILDS) {
    const kept = new Set(keep.filter((name): name is string => !!name && builds.some(build => build.name === name)));
    const newestFirst = builds.filter(build => build.complete).sort((a, b) => b.builtAt.localeCompare(a.builtAt));
    for (const { name } of newestFirst) if (kept.size < max) kept.add(name);
    return builds.map(build => build.name).filter(name => !kept.has(name));
}

/** Node's fs handles paths past Windows' 260-character limit, which pnpm's node_modules exceeds. */
export function removeBuild(layout: Layout, name: string) {
    rmSync(join(layout.builds, name), { recursive: true, force: true, maxRetries: 3 });
}

interface LockOwner {
    pid: number;
    startedAt: string;
}

const LOCK_MAX_AGE_MS = 3 * 60 * 60 * 1000;

/**
 * One update at a time across Discord windows and clicks. A lock whose process is gone, or that is older
 * than any build takes, is stale and taken over.
 */
export function acquireLock(layout: Layout, pid: number, now: Date, isAlive: (pid: number) => boolean): boolean {
    mkdirSync(layout.root, { recursive: true });
    const owner: LockOwner = { pid, startedAt: now.toISOString() };

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            writeFileSync(layout.lock, JSON.stringify(owner), { flag: "wx" });
            return true;
        } catch (error: any) {
            if (error?.code !== "EEXIST") throw error;
        }

        const current: LockOwner | null = readJson(layout.lock);
        const age = current ? now.getTime() - Date.parse(current.startedAt) : Infinity;
        const stale = !current || !(age < LOCK_MAX_AGE_MS) || !isAlive(current.pid);
        if (!stale) return false;
        rmSync(layout.lock, { force: true });
    }
    return false;
}

export const releaseLock = (layout: Layout) => rmSync(layout.lock, { force: true });

export function isProcessAlive(pid: number) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error: any) {
        return error?.code === "EPERM";
    }
}
