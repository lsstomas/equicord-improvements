/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const load = async path => {
    const result = await build({
        entryPoints: [fileURLToPath(new URL(`../src/userplugins/improvementsUpdater/${path}`, import.meta.url))],
        bundle: true, write: false, format: "cjs", platform: "node", external: ["electron"], alias: { "original-fs": "fs" }
    });
    const module = { exports: {} };
    new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
};

const { readAsar, writeAsar } = await load("engine/asar.ts");
const { buildOfTarget, loaderFolders, parseLoaderTarget, patchStockResources, readLoader, retarget, rewriteLoader } = await load("engine/loader.ts");
const { acquireLock, buildName, buildsToRemove, layoutOf, readRecord, releaseLock } = await load("engine/layout.ts");
const { LOG_FORMAT, parseLog, parseRunRecord } = await load("engine/updates.ts");
const { pnpmIn, Updater } = await load("engine/updater.ts");

const temp = mkdtempSync(join(tmpdir(), "improvements-updater-"));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));
let tempCount = 0;
const folder = name => {
    const path = join(temp, `${tempCount++}-${name}`);
    mkdirSync(path, { recursive: true });
    return path;
};

const EQ = "d4c6a3be8a2b40db5ff4342148aaa5912efce903";
const BUNDLE_OLD = "947531ac".padEnd(40, "0");
const BUNDLE_NEW = "771e2e9f".padEnd(40, "1");
const RUNNING = "d4c6a3be-947531ac";

// Equilotl's stub, byte for byte except the path: the index is padded with ASCII "0".
function equilotlStub(target) {
    const index = Buffer.from(`require(${JSON.stringify(target)})`);
    const pkg = Buffer.from('{\n\t"name": "discord",\n\t"main": "index.js"\n}');
    const json = Buffer.from(JSON.stringify({ files: { "index.js": { size: index.length, offset: "0" }, "package.json": { size: pkg.length, offset: String(index.length) } } }));
    const padded = json.length + (4 - json.length % 4) % 4;
    const header = Buffer.alloc(16 + padded, "0");
    header.writeUInt32LE(4, 0);
    header.writeUInt32LE(8 + padded, 4);
    header.writeUInt32LE(4 + padded, 8);
    header.writeUInt32LE(json.length, 12);
    json.copy(header, 16);
    return Buffer.concat([header, index, pkg]);
}

// Asar: Equilotl's stub reads, and what we write reads back here and in Electron's own reader.
{
    const target = "D:\\Apps\\Discord\\Mods\\Local\\EquicordImprovements\\builds\\d4c6a3be-947531ac\\dist\\desktop";
    const stub = equilotlStub(target);
    const files = readAsar(stub);
    assert.equal(parseLoaderTarget(files.get("index.js").toString()), target);
    assert.match(stub.toString("latin1"), /00require\(/, "The fixture keeps Equilotl's padding");

    const rewritten = writeAsar(new Map([["index.js", Buffer.from("require(\"x\");")], ["package.json", Buffer.from("{}")]]));
    assert.equal(readAsar(rewritten).get("index.js").toString(), "require(\"x\");");
    assert.throws(() => readAsar(Buffer.from("not an archive at all")), /Not an asar/);

    let asar = null;
    try {
        asar = createRequire(import.meta.url)("@electron/asar");
    } catch {
        console.log("@electron/asar isn't installed here, so Electron's reader is skipped");
    }
    if (asar) {
        // @electron/asar caches each archive's index by path, so each archive gets its own.
        const ours = join(folder("asar"), "app.asar");
        writeFileSync(ours, rewritten);
        assert.equal(asar.extractFile(ours, "index.js").toString(), "require(\"x\");");
        const equilotl = join(folder("asar"), "app.asar");
        writeFileSync(equilotl, stub);
        assert.equal(asar.extractFile(equilotl, "package.json").toString(), '{\n\t"name": "discord",\n\t"main": "index.js"\n}');
    }
}

// Loader targets: both shapes Equicord writes, and stock Discord.
{
    assert.equal(parseLoaderTarget("00require(\"C:\\\\a\\\\dist\\\\desktop\")"), "C:\\a\\dist\\desktop");
    assert.equal(parseLoaderTarget("module.exports = require('./app');"), null);
    assert.equal(buildOfTarget("C:\\m\\builds\\abc\\dist\\desktop"), "C:\\m\\builds\\abc");
    assert.equal(buildOfTarget("C:\\m\\builds\\abc\\dist\\desktop\\patcher.js"), "C:\\m\\builds\\abc");
    assert.equal(buildOfTarget("D:\\Equicord\\equicord.asar"), null);
    const next = join(temp, "builds", "b");
    assert.equal(retarget(join(temp, "builds", "a", "dist", "desktop", "patcher.js"), next), join(next, "dist", "desktop", "patcher.js"));
    assert.equal(retarget(join(temp, "builds", "a", "dist", "desktop"), next), join(next, "dist", "desktop"));
}

function discordInstall(loaderTarget, { form = "asar", siblings = [] } = {}) {
    const discord = folder("Discord");
    const resources = join(discord, "app-1.0.9271", "resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "_app.asar"), "original discord");
    if (form === "asar") writeFileSync(join(resources, "app.asar"), equilotlStub(loaderTarget));
    else {
        mkdirSync(join(resources, "app.asar"));
        writeFileSync(join(resources, "app.asar", "index.js"), `require(${JSON.stringify(loaderTarget)});`);
        writeFileSync(join(resources, "app.asar", "package.json"), "{}");
    }
    for (const sibling of siblings) {
        const other = join(discord, sibling.name, "resources");
        mkdirSync(other, { recursive: true });
        sibling.write(other);
    }
    return resources;
}

// Rewriting the loader in place, in both forms, and patching a stock sibling.
{
    const old = join(temp, "m", "builds", "a", "dist", "desktop");
    const next = join(temp, "m", "builds", "b", "dist", "desktop", "patcher.js");

    const asarResources = discordInstall(old);
    const { before, after } = rewriteLoader(asarResources, next);
    assert.equal(before.target, old);
    assert.equal(after.form, "asar");
    assert.equal(after.target, next);

    const folderResources = discordInstall(old, { form: "folder" });
    assert.equal(rewriteLoader(folderResources, next).after.target, next);
    assert.equal(readLoader(folderResources).form, "folder");

    const stock = folder("stock");
    assert.throws(() => rewriteLoader(stock, next), /No Equicord loader/);
    writeFileSync(join(stock, "app.asar"), Buffer.alloc(64 * 1024, 7));
    assert.equal(readLoader(stock).target, null, "Discord's own app.asar is stock");
    assert.ok(patchStockResources(stock, next));
    assert.equal(readLoader(stock).target, next);
    assert.equal(readFileSync(join(stock, "_app.asar")).length, 64 * 1024);
    assert.equal(patchStockResources(stock, next), false, "Already patched");

    const withUpdate = discordInstall(old, { siblings: [{ name: "app-1.0.9300", write: () => { } }, { name: "app-1.0.900", write: () => { } }] });
    assert.deepEqual(loaderFolders(withUpdate).map(path => path.split(/[\\/]/).at(-2)), ["app-1.0.9271", "app-1.0.9300"]);
}

// Records, cleanup choices and the lock.
{
    assert.equal(buildName(EQ, BUNDLE_NEW), "d4c6a3be-771e2e9f");
    const unfinished = folder("unfinished");
    writeFileSync(join(unfinished, "improvements-build.json"), JSON.stringify({ name: "x" }));
    assert.equal(readRecord(unfinished), null, "A partial record isn't complete");
    const record = { name: "x", equicordCommit: EQ, equicordVersion: "1.15.20.0", bundleCommit: BUNDLE_NEW, goLiveBypassRelease: "v2.0.21", plugins: ["GoLiveBypass"], builtAt: "2026-12-07T22:23:50Z", checks: ["build"] };
    writeFileSync(join(unfinished, "improvements-build.json"), `\uFEFF${JSON.stringify(record)}`);
    assert.deepEqual(readRecord(unfinished), record, "A BOM from Windows PowerShell is ignored");
    writeFileSync(join(unfinished, "improvements-build.json"), JSON.stringify({ ...record, plugins: [{ value: ["GoLiveBypass"], Count: 1 }] }));
    assert.equal(readRecord(unfinished), null, "PowerShell's wrapped array isn't a plugin list");
    assert.deepEqual(buildsToRemove(["a", "b", "c", "d"], ["b", null, "d", undefined]), ["a", "c"]);

    const layout = layoutOf(folder("lock"));
    const now = new Date("2026-12-07T12:00:00Z");
    assert.ok(acquireLock(layout, 100, now, () => true));
    assert.equal(acquireLock(layout, 200, now, () => true), false, "A second update is refused");
    assert.ok(acquireLock(layout, 200, now, pid => pid !== 100), "A lock whose Discord is gone is taken over");
    assert.ok(acquireLock(layout, 300, new Date("2026-12-07T16:00:00Z"), () => true), "A lock older than any build is taken over");
    releaseLock(layout);
    assert.ok(acquireLock(layout, 400, now, () => true));
}

// What's new and the daily run record.
{
    const output = [
        `${"a".repeat(40)}\x1f2026-12-07T10:00:00-03:00\x1fport: Equicord 1.15.21.0\x1fPorted:\n- a fix\n\x1e`,
        `\n${"b".repeat(40)}\x1f2026-12-06T10:00:00-03:00\x1fdocs: readme\x1f\x1e\n`
    ].join("");
    const commits = parseLog(output);
    assert.equal(commits.length, 2);
    assert.equal(commits[0].subject, "port: Equicord 1.15.21.0");
    assert.equal(commits[0].body, "Ported:\n- a fix");
    assert.equal(commits[1].body, "");
    assert.match(LOG_FORMAT, /^--format=%H/);

    assert.deepEqual(parseRunRecord({ ranAt: "2026-12-07T06:00:00Z", outcome: "blocked", step: "Type check", summary: "Equicord renamed Button" }),
        { ranAt: "2026-12-07T06:00:00Z", outcome: "blocked", commit: undefined, step: "Type check", summary: "Equicord renamed Button" });
    assert.equal(parseRunRecord({ ranAt: "yesterday", outcome: "blocked" }), null);
    assert.equal(parseRunRecord({ ranAt: "2026-12-07T06:00:00Z", outcome: "exploded" }), null);
    assert.equal(parseRunRecord("nope"), null);
}

// pnpm runs from its package.json bin: a native executable, or a script for node in older versions.
{
    const prefix = folder("pnpm");
    assert.equal(pnpmIn(prefix), null, "Not installed");
    const pkg = join(prefix, "node_modules", "pnpm");
    mkdirSync(join(pkg, "bin"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ bin: { pnpm: "bin/pnpm.cjs" } }));
    assert.equal(pnpmIn(prefix), null, "The bin it names is missing");
    writeFileSync(join(pkg, "bin", "pnpm.cjs"), "");
    assert.deepEqual(pnpmIn(prefix, "node"), { command: "node", args: [join(pkg, "bin", "pnpm.cjs")] });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ bin: { pnpm: "pnpm.exe" } }));
    writeFileSync(join(pkg, "pnpm.exe"), "");
    assert.deepEqual(pnpmIn(prefix), { command: join(pkg, "pnpm.exe"), args: [] });
}

// The whole update, against a fake git, node and pnpm.
function fakeMachine({ failAt, loaderForm = "asar", siblings = [] } = {}) {
    const root = folder("EquicordImprovements");
    const layout = layoutOf(root);
    const runningBuild = join(layout.builds, RUNNING);
    mkdirSync(join(runningBuild, "dist", "desktop"), { recursive: true });
    const resources = discordInstall(join(runningBuild, "dist", "desktop"), { form: loaderForm, siblings });
    const pnpmPackage = join(layout.tools, "pnpm-12.18.0", "node_modules", "pnpm");
    const pnpmExe = join(pnpmPackage, "pnpm.exe");
    const calls = [];

    const exec = async (command, args, options = {}) => {
        calls.push([command, ...args].join(" "));
        const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
        const line = args.join(" ");

        if (command === "git") {
            if (args[0] === "clone" && line.includes("equicord-improvements")) {
                const into = args.at(-1);
                mkdirSync(join(into, ".git"), { recursive: true });
                mkdirSync(join(into, "settings"), { recursive: true });
                mkdirSync(join(into, "tests"), { recursive: true });
                writeFileSync(join(into, "upstream.json"), JSON.stringify({ equicord: { repository: "https://github.com/Equicord/Equicord.git", commit: EQ, version: "1.15.20.0" }, goLiveBypass: { release: "v2.0.21" } }));
                writeFileSync(join(into, "settings", "bundle-plugins.json"), JSON.stringify(["GoLiveBypass", "ImprovementsUpdater"]));
                for (const test of ["testGoLive.mjs", "testUserplugins.mjs", "benchVoiceChannelLog.mjs"]) writeFileSync(join(into, "tests", test), "");
                return ok();
            }
            if (args[0] === "clone") return mkdirSync(join(args.at(-1), ".git"), { recursive: true }), ok();
            if (line.includes("rev-parse origin/main")) return ok(`${BUNDLE_NEW}\n`);
            if (line.includes("rev-parse --verify 947531ac")) return ok(`${BUNDLE_OLD}\n`);
            if (line.includes(" log ")) return ok(`${BUNDLE_NEW}\x1f2026-12-07T10:00:00-03:00\x1fport: Equicord 1.15.21.0\x1fPorted: a fix\x1e`);
            if (line.includes("worktree add")) {
                const build = args[args.indexOf("--detach") + 1];
                mkdirSync(build, { recursive: true });
                writeFileSync(join(build, "package.json"), JSON.stringify({ packageManager: "pnpm@12.18.0+sha512.abc" }));
                return ok();
            }
            return ok();
        }

        if (command === "node" || command === pnpmExe) {
            const step = command === pnpmExe ? args.join(" ") : args[0];
            if (failAt && step.includes(failAt)) {
                options.onOutput?.("src/plugins/x.ts(1,1): error TS2304: Cannot find name 'Button'.\n");
                return { code: 2, stdout: "", stderr: "" };
            }
            if (step.startsWith("build")) {
                for (const file of ["patcher.js", "renderer.js", "preload.js", "package.json"]) {
                    mkdirSync(join(options.cwd, "dist", "desktop"), { recursive: true });
                    writeFileSync(join(options.cwd, "dist", "desktop", file), "");
                }
            }
            return ok();
        }
        return { code: 127, stdout: "", stderr: `${command}: not found` };
    };

    // pnpm 12 as installed by npm: package.json#bin points at a native executable.
    mkdirSync(pnpmPackage, { recursive: true });
    writeFileSync(join(pnpmPackage, "package.json"), JSON.stringify({ bin: { pnpm: "pnpm.exe", pnpx: "pnpx.exe" } }));
    writeFileSync(pnpmExe, "");
    const updater = new Updater({ root, runningBuild, runningResources: resources, bundleUrl: "https://github.com/lsstomas/equicord-improvements.git", exec, pid: 1, isAlive: () => true });
    return { root, layout, runningBuild, resources, updater, calls };
}

const NEW_BUILD = "d4c6a3be-771e2e9f";

// A passing update builds main's pins, runs every suite, records the build, switches the loader and keeps two builds.
{
    const machine = fakeMachine();
    const { layout, resources, updater, calls } = machine;
    mkdirSync(join(layout.builds, "0badf00d-0badf00d", "node_modules"), { recursive: true });

    const check = await updater.check();
    assert.equal(check.runningBundleCommit, BUNDLE_OLD, "A build installed by hand is found from its name");
    assert.equal(check.commits[0].subject, "port: Equicord 1.15.21.0");
    assert.ok(calls.some(call => call.includes(`log ${LOG_FORMAT} ${BUNDLE_OLD}..${BUNDLE_NEW}`)));

    assert.ok(updater.start());
    assert.equal(updater.start(), false, "A second Update while one runs is refused");
    await updater.settle();

    const { job, active, previous, running } = updater.status();
    assert.equal(job.state, "ready", JSON.stringify(job.failure));
    assert.deepEqual(job.steps.map(step => step.id), ["fetch", "prepare", "install", "apply", "typecheck", "test:testGoLive.mjs", "test:testUserplugins.mjs", "build", "switch"]);
    assert.ok(job.steps.every(step => step.state === "passed"));
    assert.ok(calls.includes(`git -C ${layout.upstream} fetch --quiet --depth 1 origin ${EQ}`), "Builds the pinned Equicord commit");
    assert.ok(calls.some(call => call.endsWith("build --disable-updater")), "Equicord's own updater is built out");
    assert.ok(calls.some(call => call.endsWith("install --frozen-lockfile")));

    const record = readRecord(join(layout.builds, NEW_BUILD));
    assert.equal(record.bundleCommit, BUNDLE_NEW);
    assert.equal(record.equicordCommit, EQ);
    assert.deepEqual(record.plugins, ["GoLiveBypass", "ImprovementsUpdater"]);

    assert.equal(readLoader(resources).form, "asar");
    assert.equal(readLoader(resources).target, join(layout.builds, NEW_BUILD, "dist", "desktop"));
    assert.equal(active.name, NEW_BUILD);
    assert.equal(running.name, RUNNING);
    assert.equal(previous.name, RUNNING);
    assert.deepEqual(readdirSync(layout.builds).sort(), [RUNNING, NEW_BUILD].sort(), "Only the active and the previous build remain");
    assert.ok(calls.includes(`git -C ${layout.upstream} worktree prune`));
    assert.ok(existsSync(join(layout.logs, `${NEW_BUILD}.log`)));
    assert.equal(existsSync(layout.lock), false, "The lock is released");

    // Go back points the loader to the build that ran before, then back again.
    updater.goBack();
    assert.equal(readLoader(resources).target, join(machine.runningBuild, "dist", "desktop"));
    assert.equal(updater.status().previous.name, NEW_BUILD);
    updater.goBack();
    assert.equal(updater.status().active.name, NEW_BUILD);
}

// A failing step shows where and why, leaves the loader alone, and the next update removes the unfinished build.
{
    const { layout, resources, updater } = fakeMachine({ failAt: "tsc" });
    const loaderBefore = readFileSync(join(resources, "app.asar"));
    updater.start();
    await updater.settle();

    const { job } = updater.status();
    assert.equal(job.state, "failed");
    assert.equal(job.failure.step, "Type check");
    assert.match(job.failure.output, /Cannot find name 'Button'/);
    assert.equal(job.steps.find(step => step.id === "typecheck").state, "failed");
    assert.equal(job.steps.find(step => step.id === "build").state, "waiting");
    assert.ok(readFileSync(join(resources, "app.asar")).equals(loaderBefore), "Discord keeps loading the running build");
    assert.equal(readRecord(join(layout.builds, NEW_BUILD)), null, "An unfinished build has no record");
    assert.throws(() => updater.switchTo(NEW_BUILD), /no complete record/);
    assert.match(readFileSync(job.log, "utf8"), /Failed: Type check/);
}

// Folder-form loaders, and a Discord that updated itself: the newer app-* folder is switched too.
{
    const { layout, resources, updater } = fakeMachine({
        loaderForm: "folder",
        siblings: [{ name: "app-1.0.9300", write: other => writeFileSync(join(other, "app.asar"), Buffer.alloc(1024, 1)) }]
    });
    updater.start();
    await updater.settle();
    assert.equal(updater.status().job.state, "ready", JSON.stringify(updater.status().job.failure));

    const expected = join(layout.builds, NEW_BUILD, "dist", "desktop");
    assert.equal(readLoader(resources).form, "folder");
    assert.equal(readLoader(resources).target, expected);
    const sibling = join(resources, "..", "..", "app-1.0.9300", "resources");
    assert.equal(readLoader(sibling).target, expected, "The newer Discord starts on the new build");
    assert.ok(existsSync(join(sibling, "_app.asar")));
    assert.ok(readdirSync(layout.backups).length > 0, "Loaders are backed up before the switch");
}

console.log("ImprovementsUpdater tests passed");
