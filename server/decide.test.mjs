import assert from "node:assert/strict";

import { commitSubject, compareReleases, decide, helperFromRelease, mergePlan, nextPins, PHASES, progressOf, readVerdict, runRecord } from "./decide.mjs";

const pins = {
    equicord: { repository: "https://github.com/Equicord/Equicord.git", commit: "a".repeat(40), version: "1.15.20.0" },
    goLiveBypass: {
        repository: "https://github.com/bezumiya/GoLiveBypass.git",
        release: "v2.0.21",
        olderMergeBases: { "v2.0.13": ["native.ts", "index.tsx"] },
        protonHelper: { url: "https://github.com/bezumiya/GoLiveBypass/releases/download/v2.0.21/proton-confgen-2.0.21-win-x64.exe", sha256: "c".repeat(64) }
    }
};

// Releases compare as numbers, and a beta is never a release.
assert.ok(compareReleases("v2.0.22", "v2.0.21") > 0);
assert.ok(compareReleases("v2.0.100", "v2.0.21") > 0);
assert.equal(compareReleases("v2.0.21", "v2.0.21"), 0);
assert.throws(() => compareReleases("v2.0.22-beta-5", "v2.0.21"), /stable release/);

// Nothing upstream moved.
assert.deepEqual(decide(pins, { equicordHead: pins.equicord.commit, goLiveBypassLatest: "v2.0.21" }), { equicord: null, goLiveBypass: null, nothingNew: true });

// Equicord's main moved; GoLiveBypass only has a beta, which doesn't count, or an older release.
{
    const state = decide(pins, { equicordHead: "b".repeat(40), goLiveBypassLatest: "v2.0.22-beta-5" });
    assert.deepEqual(state.equicord, { from: pins.equicord.commit, to: "b".repeat(40) });
    assert.equal(state.goLiveBypass, null);
    assert.equal(state.nothingNew, false);
    assert.equal(decide(pins, { equicordHead: pins.equicord.commit, goLiveBypassLatest: "v2.0.20" }).nothingNew, true);
}

// A new GoLiveBypass release alone.
assert.deepEqual(decide(pins, { equicordHead: pins.equicord.commit, goLiveBypassLatest: "v2.0.22" }).goLiveBypass, { from: "v2.0.21", to: "v2.0.22" });

// Merge plan: each file from its own base; local-only files are never "removed"; docs and bin stay out.
{
    const plan = mergePlan(pins, {
        previousFiles: ["index.tsx", "native.ts", "vpn-windows.ts", "old-helper.ts", "docs/a.md", "bin/x.exe"],
        upstreamFiles: ["index.tsx", "native.ts", "vpn-windows.ts", "new-feature.ts", "docs/a.md", "docs/b.md"],
        localFiles: ["index.tsx", "native.ts", "vpn-windows.ts", "old-helper.ts", "go-live.ts", "control-panel.tsx"]
    });
    assert.deepEqual(plan.merge, [
        { file: "index.tsx", base: "v2.0.13" },
        { file: "native.ts", base: "v2.0.13" },
        { file: "vpn-windows.ts", base: "v2.0.21" }
    ]);
    assert.deepEqual(plan.added, ["new-feature.ts"]);
    assert.deepEqual(plan.removed, ["old-helper.ts"]);
}

// Pins after a port: merged files leave the older base, and an emptied base disappears.
{
    const next = nextPins(pins, {
        equicord: { commit: "b".repeat(40), version: "1.15.21.0" },
        goLiveBypass: { release: "v2.0.22", helper: { url: "https://example.test/v2.0.22/proton-confgen-2.0.22-win-x64.exe", sha256: "d".repeat(64) } },
        merged: ["native.ts"]
    });
    assert.equal(next.equicord.commit, "b".repeat(40));
    assert.equal(next.equicord.version, "1.15.21.0");
    assert.equal(next.equicord.repository, pins.equicord.repository);
    assert.equal(next.goLiveBypass.release, "v2.0.22");
    assert.deepEqual(next.goLiveBypass.olderMergeBases, { "v2.0.13": ["index.tsx"] });
    assert.equal(next.goLiveBypass.protonHelper.sha256, "d".repeat(64));
    assert.deepEqual(nextPins(pins, { goLiveBypass: { release: "v2.0.22", helper: pins.goLiveBypass.protonHelper }, merged: ["native.ts", "index.tsx"] }).goLiveBypass.olderMergeBases, {});
    assert.deepEqual(pins.goLiveBypass.olderMergeBases, { "v2.0.13": ["native.ts", "index.tsx"] }, "The original pins stay as they were");
}

// The helper asset and its digest, as `gh release view --json assets` gives them.
{
    const release = { tagName: "v2.0.21", assets: [
        { name: "proton-confgen-2.0.21-win-x64.exe.sha256", url: "https://x/sha", digest: `sha256:${"e".repeat(64)}` },
        { name: "proton-confgen-2.0.21-win-x64.exe", url: "https://x/exe", digest: `sha256:${"f".repeat(64)}` }
    ] };
    assert.deepEqual(helperFromRelease(release), { url: "https://x/exe", sha256: "f".repeat(64) });
    assert.throws(() => helperFromRelease({ tagName: "v2.0.22", assets: [] }), /no proton-confgen/);
    assert.throws(() => helperFromRelease({ tagName: "v2.0.22", assets: [{ name: "proton-confgen-2.0.22-win-x64.exe", url: "u" }] }), /no SHA-256/);
}

// The agent's verdict: anything short of a clean, complete report blocks the run.
{
    const good = { ok: true, summary: "Ported the toast fix.", powershell: { parsed: 3, failures: [] } };
    assert.deepEqual(readVerdict(JSON.stringify(good)), { ok: true, problems: [], summary: "Ported the toast fix." });
    assert.equal(readVerdict("not json").ok, false);
    assert.match(readVerdict(JSON.stringify({ ...good, powershell: { parsed: 3, failures: ["vpn-windows.ts:180 unexpected token '&&'"] } })).problems.join(), /doesn't parse: vpn-windows\.ts:180/);
    assert.match(readVerdict(JSON.stringify({ ...good, ok: false, reason: "conflict in native.ts" })).problems.join(), /isn't done: conflict in native\.ts/);
    assert.match(readVerdict(JSON.stringify({ ok: true, powershell: { failures: [] } })).problems.join(), /no "summary"/);
}

// Commit subject and run record.
assert.equal(commitSubject({ equicord: { commit: "b".repeat(40), version: "1.15.21.0" } }), "port: Equicord 1.15.21.0 (bbbbbbbb)");
assert.equal(commitSubject({ equicord: { commit: "b".repeat(40), version: "1.15.21.0" }, goLiveBypass: { release: "v2.0.22" } }), "port: Equicord 1.15.21.0 (bbbbbbbb), GoLiveBypass v2.0.22");
assert.deepEqual(runRecord({ ranAt: "2026-12-08T06:00:00Z", outcome: "nothing-new" }), { ranAt: "2026-12-08T06:00:00Z", outcome: "nothing-new" });
assert.equal(runRecord({ ranAt: "t", outcome: "blocked", step: "Type check", summary: "x".repeat(5000) }).summary.length, 3991);
assert.throws(() => runRecord({ ranAt: "t", outcome: "maybe" }), /Unknown outcome/);

// The progress file: the phase while running, the outcome once the record is written.
assert.deepEqual(progressOf({ ranAt: "t", phase: 1, detail: "Round 1 of 2" }), { ranAt: "t", phases: PHASES, state: "running", phase: 1, detail: "Round 1 of 2" });
assert.deepEqual(progressOf({ ranAt: "t" }), { ranAt: "t", phases: PHASES, state: "running", phase: 0 });
assert.throws(() => progressOf({ ranAt: "t", phase: PHASES.length }), /Unknown phase/);
assert.deepEqual(progressOf({ ranAt: "t", record: runRecord({ ranAt: "t", outcome: "blocked", step: "Type check", summary: "tsc failed" }) }),
    { ranAt: "t", phases: PHASES, state: "done", outcome: "blocked", step: "Type check", summary: "tsc failed" });
assert.deepEqual(progressOf({ ranAt: "t", record: runRecord({ ranAt: "t", outcome: "published", commit: "c".repeat(40) }) }),
    { ranAt: "t", phases: PHASES, state: "done", outcome: "published", commit: "c".repeat(40) });

console.log("Job decision tests passed");
