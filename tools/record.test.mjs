import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildRecord } from "./record.mjs";
import { readUpstream } from "./upstream.mjs";

const pins = readUpstream();
const commit = "1652aeed3e2c44ee72342d6f4294fdd33b88f1a6";
const temp = mkdtempSync(join(tmpdir(), "record-"));
const build = join(temp, `${pins.equicord.commit.slice(0, 8)}-${commit.slice(0, 8)}`);

try {
    assert.throws(() => buildRecord(build, undefined, { bundleCommit: commit }), /build it first/);

    mkdirSync(join(build, "dist", "desktop"), { recursive: true });
    for (const file of ["patcher.js", "renderer.js", "preload.js", "package.json"]) writeFileSync(join(build, "dist", "desktop", file), "");

    const record = buildRecord(build, undefined, { bundleCommit: commit, now: new Date("2026-12-07T22:00:00Z") });
    assert.equal(record.name, `${pins.equicord.commit.slice(0, 8)}-1652aeed`);
    assert.equal(record.equicordCommit, pins.equicord.commit);
    assert.equal(record.bundleCommit, commit);
    assert.equal(record.goLiveBypassRelease, pins.goLiveBypass.release);
    assert.ok(record.plugins.includes("ImprovementsUpdater") && record.plugins.every(name => typeof name === "string"));
    assert.equal(record.builtAt, "2026-12-07T22:00:00.000Z");
    assert.ok(record.checks.includes("test:testImprovementsUpdater.mjs") && record.checks.at(-1) === "build");

    const misnamed = join(temp, "something-else");
    mkdirSync(join(misnamed, "dist"), { recursive: true });
    mkdirSync(join(misnamed, "dist", "desktop"));
    for (const file of ["patcher.js", "renderer.js", "preload.js", "package.json"]) writeFileSync(join(misnamed, "dist", "desktop", file), "");
    assert.throws(() => buildRecord(misnamed, undefined, { bundleCommit: commit }), /should be named/);
} finally {
    rmSync(temp, { recursive: true, force: true });
}

console.log("Record tests passed");
