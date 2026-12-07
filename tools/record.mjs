// Writes a build's improvements-build.json, the record ImprovementsUpdater reads, once every check passed.
// A build without it is never loaded by the plugin. Written from Node, because Windows PowerShell 5.1
// adds a BOM and wraps arrays.
//
// Usage: node tools/record.mjs <build folder>
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readUpstream } from "./upstream.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST_FILES = ["patcher.js", "renderer.js", "preload.js", "package.json"];

export function buildRecord(build, root = ROOT, { now = new Date(), bundleCommit } = {}) {
    const missing = DIST_FILES.filter(file => !existsSync(join(build, "dist", "desktop", file)));
    if (missing.length) throw new Error(`${build} has no ${missing.join(", ")} in dist/desktop: build it first`);

    const pins = readUpstream(root);
    const commit = bundleCommit ?? execFileSync("git", ["-C", root, "rev-parse", "HEAD"]).toString().trim();
    const name = `${pins.equicord.commit.slice(0, 8)}-${commit.slice(0, 8)}`;
    if (basename(build) !== name) throw new Error(`${build} should be named ${name}, after the pinned Equicord commit and this bundle's commit`);

    const tests = readdirSync(join(root, "tests")).filter(file => /^test.+\.mjs$/.test(file)).sort();
    return {
        name,
        equicordCommit: pins.equicord.commit,
        equicordVersion: pins.equicord.version,
        bundleCommit: commit,
        goLiveBypassRelease: pins.goLiveBypass.release,
        plugins: JSON.parse(readFileSync(join(root, "settings", "bundle-plugins.json"), "utf8")),
        builtAt: now.toISOString(),
        checks: ["typecheck", ...tests.map(test => `test:${test}`), "build"]
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const build = process.argv[2];
    if (!build) {
        console.error("Usage: node tools/record.mjs <build folder>");
        process.exit(1);
    }
    try {
        const record = buildRecord(resolve(build));
        writeFileSync(join(resolve(build), "improvements-build.json"), `${JSON.stringify(record, null, 4)}\n`);
        console.log(`Recorded ${record.name}: Equicord ${record.equicordVersion}, GoLiveBypass ${record.goLiveBypassRelease}`);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
