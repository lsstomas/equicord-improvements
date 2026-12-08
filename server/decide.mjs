// The daily job's decisions, apart from the commands that run them, so server/decide.test.mjs covers them
// on fake upstream states.
const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

/** Compares two stable release tags: negative, zero or positive. Throws on anything else, such as a beta. */
export function compareReleases(a, b) {
    const left = RELEASE.exec(a), right = RELEASE.exec(b);
    if (!left || !right) throw new Error(`Not a stable release tag: ${left ? b : a}`);
    for (let i = 1; i <= 3; i++) {
        const difference = Number(left[i]) - Number(right[i]);
        if (difference) return difference;
    }
    return 0;
}

/**
 * What moved upstream since the pins. Equicord counts when main is at another commit; GoLiveBypass when its
 * newest stable release is newer than the pinned one.
 */
export function decide(pins, { equicordHead, goLiveBypassLatest }) {
    const equicord = equicordHead && equicordHead !== pins.equicord.commit
        ? { from: pins.equicord.commit, to: equicordHead }
        : null;
    const goLiveBypass = goLiveBypassLatest && RELEASE.test(goLiveBypassLatest) && compareReleases(goLiveBypassLatest, pins.goLiveBypass.release) > 0
        ? { from: pins.goLiveBypass.release, to: goLiveBypassLatest }
        : null;
    return { equicord, goLiveBypass, nothingNew: !equicord && !goLiveBypass };
}

// Upstream's docs and the prebuilt helper never enter the bundle (see docs/porting.md).
const OUTSIDE = /^(docs|bin)\//;

export function mergeBaseOf(pins, file) {
    for (const [tag, files] of Object.entries(pins.goLiveBypass.olderMergeBases ?? {})) {
        if (files.includes(file)) return tag;
    }
    return pins.goLiveBypass.release;
}

/**
 * How each GoLiveBypass file meets the new release: a 3-way merge from its own base, a file new upstream,
 * or a file upstream removed. The last two are the agent's to decide. `previousFiles` is upstream at the
 * pinned release, so files that only exist here, such as go-live.ts, never count as removed.
 */
export function mergePlan(pins, { upstreamFiles, previousFiles, localFiles }) {
    const inside = file => !OUTSIDE.test(file);
    const upstream = upstreamFiles.filter(inside);
    const local = new Set(localFiles);
    const now = new Set(upstream);

    return {
        merge: upstream.filter(file => local.has(file)).map(file => ({ file, base: mergeBaseOf(pins, file) })),
        added: upstream.filter(file => !local.has(file)),
        removed: previousFiles.filter(inside).filter(file => !now.has(file) && local.has(file))
    };
}

/** The pins after a port. Merged files move to the new release, so they leave olderMergeBases. */
export function nextPins(pins, { equicord, goLiveBypass, merged = [] }) {
    const next = structuredClone(pins);
    if (equicord) next.equicord = { ...next.equicord, commit: equicord.commit, version: equicord.version };
    if (goLiveBypass) {
        next.goLiveBypass.release = goLiveBypass.release;
        next.goLiveBypass.protonHelper = { url: goLiveBypass.helper.url, sha256: goLiveBypass.helper.sha256 };
        const olderBases = {};
        for (const [tag, files] of Object.entries(next.goLiveBypass.olderMergeBases ?? {})) {
            const left = files.filter(file => !merged.includes(file));
            if (left.length) olderBases[tag] = left;
        }
        next.goLiveBypass.olderMergeBases = olderBases;
    }
    return next;
}

/** The release asset GoLiveBypass's Windows helper comes from, with its SHA-256 from GitHub's digest. */
export function helperFromRelease(release) {
    const asset = release.assets?.find(candidate => /^proton-confgen-.*-win-x64\.exe$/.test(candidate.name));
    if (!asset) throw new Error(`${release.tagName} has no proton-confgen win-x64 asset`);
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "")?.[1];
    if (!sha256) throw new Error(`${asset.name} has no SHA-256 digest on GitHub`);
    return { url: asset.url, sha256 };
}

const RESULT_KEYS = ["ok", "summary", "powershell"];

/**
 * The agent's verdict, from .port/result.json. A missing or malformed file, a script that didn't parse, or
 * an agent that says it isn't done all block the run.
 */
export function readVerdict(raw) {
    let result;
    try {
        result = JSON.parse(raw);
    } catch {
        return { ok: false, problems: ["The agent wrote no valid .port/result.json"] };
    }
    const problems = [];
    for (const key of RESULT_KEYS) if (!(key in (result ?? {}))) problems.push(`.port/result.json has no "${key}"`);
    if (result?.ok !== true) problems.push(`The agent reports the port isn't done: ${result?.reason ?? "no reason given"}`);
    const failures = result?.powershell?.failures ?? [];
    if (!Array.isArray(failures)) problems.push("powershell.failures must be a list");
    else for (const failure of failures) problems.push(`A PowerShell script doesn't parse: ${typeof failure === "string" ? failure : JSON.stringify(failure)}`);
    if (typeof result?.summary !== "string" || !result.summary.trim()) problems.push("The agent wrote no summary");
    return { ok: problems.length === 0, problems, summary: typeof result?.summary === "string" ? result.summary.trim() : "" };
}

/** The commit message's subject names only the upstreams that moved. */
export function commitSubject({ equicord, goLiveBypass }) {
    const parts = [];
    if (equicord) parts.push(`Equicord ${equicord.version} (${equicord.commit.slice(0, 8)})`);
    if (goLiveBypass) parts.push(`GoLiveBypass ${goLiveBypass.release}`);
    return `port: ${parts.join(", ")}`;
}

/** The record ImprovementsUpdater reads from the updater-status branch. */
/** The phases of a run, as ImprovementsUpdater shows them while it follows the job over SSH. */
export const PHASES = ["Fetch upstream", "Port with Neon", "Run checks", "Publish"];

/**
 * The progress file ImprovementsUpdater reads while a run goes: the phase it's in, or, once a record is given,
 * how it ended.
 */
export function progressOf({ ranAt, phase = 0, detail, record }) {
    if (record) {
        const done = { ranAt, phases: PHASES, state: "done", outcome: record.outcome };
        if (record.step) done.step = record.step;
        if (record.commit) done.commit = record.commit;
        if (record.summary) done.summary = record.summary;
        return done;
    }
    if (!Number.isInteger(phase) || phase < 0 || phase >= PHASES.length) throw new Error(`Unknown phase ${phase}`);
    const running = { ranAt, phases: PHASES, state: "running", phase };
    if (detail) running.detail = detail;
    return running;
}

export function runRecord({ ranAt, outcome, commit, step, summary }) {
    if (!["published", "nothing-new", "blocked"].includes(outcome)) throw new Error(`Unknown outcome ${outcome}`);
    const record = { ranAt, outcome };
    if (commit) record.commit = commit;
    if (step) record.step = step;
    if (summary) record.summary = summary.length > 4000 ? `${summary.slice(0, 3990)}…` : summary;
    return record;
}

