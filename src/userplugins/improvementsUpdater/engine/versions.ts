/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Where each project stands in three places: upstream, this repository's main (its upstream.json) and the
// build Discord runs. Implement ports upstream into main on the VPS; Update builds main on this PC.
import type { Commit, RunRecord } from "./updates";

export interface VersionRef {
    /** Equicord's package.json version, or GoLiveBypass's release tag. Null when unknown. */
    version: string | null;
    /** The Equicord commit. Null for GoLiveBypass, whose releases are tags. */
    commit: string | null;
}

export interface Project {
    upstream: VersionRef | null;
    main: VersionRef | null;
    running: VersionRef | null;
}

export interface Overview {
    checkedAt: string;
    equicord: Project & {
        /** How many commits upstream is ahead of the commit pinned on main, when GitHub said. */
        upstreamAhead: number | null;
    };
    goLiveBypass: Project;
    mainCommit: string;
    /** Commits on main that the running build doesn't have. */
    commits: Commit[];
    lastRun: RunRecord | null;
}

/** The versions a bundle commit pins in its upstream.json. */
export interface Pinned {
    equicord: VersionRef;
    goLiveBypass: VersionRef;
}

const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

export const isStableRelease = (tag: string | null | undefined): tag is string => !!tag && RELEASE.test(tag);

/** Compares two stable release tags, as server/decide.mjs does: negative, zero or positive. */
export function compareReleases(a: string, b: string) {
    const left = RELEASE.exec(a), right = RELEASE.exec(b);
    if (!left || !right) throw new Error(`Not a stable release tag: ${left ? b : a}`);
    for (let i = 1; i <= 3; i++) {
        const difference = Number(left[i]) - Number(right[i]);
        if (difference) return difference;
    }
    return 0;
}

/** `git ls-remote` output as ref → commit. Peeled tags (`^{}`) win over the tag object. */
export function parseLsRemote(output: string): Map<string, string> {
    const refs = new Map<string, string>();
    for (const line of output.split(/\r?\n/)) {
        const [commit, ref] = line.trim().split(/\s+/);
        if (!/^[0-9a-f]{40}$/.test(commit ?? "") || !ref) continue;
        if (ref.endsWith("^{}")) refs.set(ref.slice(0, -3), commit);
        else if (!refs.has(ref)) refs.set(ref, commit);
    }
    return refs;
}

/** The newest stable release among `refs/tags/...` refs: betas and other tags don't count. */
export function latestStableRelease(refs: Iterable<string>): string | null {
    let latest: string | null = null;
    for (const ref of refs) {
        const tag = ref.replace(/^refs\/tags\//, "");
        if (isStableRelease(tag) && (!latest || compareReleases(tag, latest) > 0)) latest = tag;
    }
    return latest;
}

/** The versions in an upstream.json, or null when it isn't one. */
export function pinnedIn(upstreamJson: unknown): Pinned | null {
    const pins = upstreamJson as any;
    const commit = pins?.equicord?.commit, version = pins?.equicord?.version, release = pins?.goLiveBypass?.release;
    if (typeof commit !== "string" || typeof release !== "string") return null;
    return {
        equicord: { version: typeof version === "string" ? version : null, commit },
        goLiveBypass: { version: release, commit: null }
    };
}

export interface Needs {
    /** Upstream has something main doesn't: Implement ports it. */
    implement: boolean;
    /** Main pins something other than what Discord runs. */
    behind: boolean;
}

function equicordNeeds({ upstream, main, running }: Project): Needs {
    return {
        implement: !!upstream?.commit && !!main?.commit && upstream.commit !== main.commit,
        behind: !!main?.commit && !!running?.commit && main.commit !== running.commit
    };
}

function goLiveBypassNeeds({ upstream, main, running }: Project): Needs {
    const newer = (a: string | null | undefined, b: string | null | undefined) => isStableRelease(a) && isStableRelease(b) && compareReleases(a, b) > 0;
    return {
        implement: newer(upstream?.version, main?.version),
        behind: !!main?.version && !!running?.version && main.version !== running.version
    };
}

export interface AllNeeds {
    equicord: Needs;
    goLiveBypass: Needs;
    /** Main has commits the running build doesn't: Update builds them. */
    update: boolean;
}

export function needsOf(overview: Overview): AllNeeds {
    return {
        equicord: equicordNeeds(overview.equicord),
        goLiveBypass: goLiveBypassNeeds(overview.goLiveBypass),
        update: overview.commits.length > 0
    };
}
