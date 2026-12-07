/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// What's new on this repository's main, and what the daily job did last.

export interface Commit {
    hash: string;
    date: string;
    subject: string;
    body: string;
}

const FIELD = "\x1f";
const RECORD = "\x1e";

/** Format for `git log`, parsed by parseLog. */
export const LOG_FORMAT = `--format=%H${FIELD}%cI${FIELD}%s${FIELD}%b${RECORD}`;

export function parseLog(output: string): Commit[] {
    return output.split(RECORD)
        .map(entry => entry.replace(/^\s+/, ""))
        .filter(Boolean)
        .map(entry => {
            const [hash, date, subject, body = ""] = entry.split(FIELD);
            return { hash, date, subject, body: body.trim() };
        })
        .filter(commit => /^[0-9a-f]{40}$/.test(commit.hash));
}

export type RunOutcome = "published" | "nothing-new" | "blocked";

/** The record the daily job publishes outside main after every run. */
export interface RunRecord {
    ranAt: string;
    outcome: RunOutcome;
    /** The commit it published, for "published". */
    commit?: string;
    /** The step that failed, for "blocked". */
    step?: string;
    /** The agent's summary, or its explanation of a block. */
    summary?: string;
}

const OUTCOMES: RunOutcome[] = ["published", "nothing-new", "blocked"];

export function parseRunRecord(value: unknown): RunRecord | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.ranAt !== "string" || Number.isNaN(Date.parse(record.ranAt))) return null;
    if (!OUTCOMES.includes(record.outcome as RunOutcome)) return null;

    const text = (key: string) => typeof record[key] === "string" ? record[key] as string : undefined;
    return { ranAt: record.ranAt, outcome: record.outcome as RunOutcome, commit: text("commit"), step: text("step"), summary: text("summary") };
}
