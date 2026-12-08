/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Builds this repository's main on the PC and switches Discord to it, following AGENTS.md:
// fetch, install, apply the bundle, type check, every suite, build with --disable-updater.
// Runs in Discord's main process. Commands go through an injected `exec`, so tests run it on Linux.
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "original-fs";
import { basename, dirname, join } from "path";

import { acquireLock, buildName, BuildRecord, buildsToRemove, builtAtOf, isProcessAlive, Layout, layoutOf, listBuilds, readRecord, readState, releaseLock, removeBuild, writeRecord, writeState } from "./layout";
import { buildOfTarget, loaderFolders, patchStockResources, readLoader, retarget, rewriteLoader } from "./loader";
import { Commit, LOG_FORMAT, parseLog } from "./updates";
import { Pinned, pinnedIn } from "./versions";

export interface ExecOptions {
    cwd?: string;
    onOutput?(text: string): void;
    signal?: AbortSignal;
}

export interface ExecResult {
    code: number;
    stdout: string;
    stderr: string;
}

export type Exec = (command: string, args: string[], options?: ExecOptions) => Promise<ExecResult>;

export interface UpdaterOptions {
    /** The managed folder. */
    root: string;
    /** The build folder Discord is running from. */
    runningBuild: string;
    /** The `resources` folder of the running Discord. */
    runningResources: string;
    bundleUrl: string;
    exec: Exec;
    node?: string;
    now?(): Date;
    pid?: number;
    isAlive?(pid: number): boolean;
}

export type StepState = "waiting" | "running" | "passed" | "failed" | "skipped";

export interface Step {
    id: string;
    label: string;
    state: StepState;
}

export interface Job {
    state: "running" | "failed" | "ready";
    steps: Step[];
    build?: string;
    failure?: { step: string; output: string; };
    log?: string;
    startedAt: string;
}

export interface BuildInfo {
    name: string;
    record: BuildRecord | null;
}

export interface BuildEntry extends BuildInfo {
    builtAt: string;
    /** Complete, so Discord can load it: it has a record, or every file a build makes. */
    switchable: boolean;
}

export interface Status {
    running: BuildInfo;
    /** The build the loader points to: Discord runs it after a restart. */
    active: BuildInfo | null;
    previous: BuildInfo | null;
    /** Every build on the PC, newest first. */
    builds: BuildEntry[];
    job: Job | null;
}

export interface CheckResult {
    checkedAt: string;
    mainCommit: string;
    runningBundleCommit: string | null;
    commits: Commit[];
    /** The versions main pins. */
    mainPins: Pinned | null;
    /** The versions the running build was made from. */
    runningPins: Pinned | null;
}

const DIST_FILES = ["patcher.js", "renderer.js", "preload.js", "package.json"];
const TAIL_LINES = 40;

/**
 * How to run the pnpm installed in a prefix, from its package.json `bin`: pnpm 11 and newer ship a native
 * executable, older ones a script for node. Null when it isn't installed there.
 */
export function pnpmIn(prefix: string, node = "node"): { command: string; args: string[]; } | null {
    const pkg = join(prefix, "node_modules", "pnpm");
    let bin: unknown;
    try {
        bin = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).bin;
    } catch {
        return null;
    }
    const entry = typeof bin === "string" ? bin : (bin as Record<string, string> | undefined)?.pnpm;
    if (!entry) return null;

    const path = join(pkg, entry);
    if (!existsSync(path)) return null;
    return /\.[cm]?js$/.test(path) ? { command: node, args: [path] } : { command: path, args: [] };
}

class StepFailed extends Error {
    constructor(readonly step: string, message: string) {
        super(message);
    }
}

export class Updater {
    readonly layout: Layout;
    private job: Job | null = null;
    private abort: AbortController | null = null;
    private tail: string[] = [];

    constructor(private readonly options: UpdaterOptions) {
        this.layout = layoutOf(options.root);
    }

    private get node() { return this.options.node ?? "node"; }
    private now() { return this.options.now?.() ?? new Date(); }

    private async git(args: string[], cwd?: string) {
        const result = await this.options.exec("git", args, { cwd, signal: this.abort?.signal, onOutput: text => this.output(text) });
        if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${(result.stderr || result.stdout).trim().split("\n").slice(-3).join(" ")}`);
        return result.stdout.trim();
    }

    // ── Status ──────────────────────────────────────────────────────────────

    private info(name: string | null | undefined): BuildInfo | null {
        if (!name) return null;
        return { name, record: readRecord(join(this.layout.builds, name)) };
    }

    private activeBuild() {
        const build = buildOfTarget(readLoader(this.options.runningResources)?.target ?? null);
        return build ? basename(build) : null;
    }

    /** A build Discord can load: it has a record, it is the one running, or a hand install left every dist file. */
    private isComplete(name: string) {
        const build = join(this.layout.builds, name);
        if (readRecord(build) || name === basename(this.options.runningBuild)) return true;
        return DIST_FILES.every(file => existsSync(join(build, "dist", "desktop", file)));
    }

    status(): Status {
        const building = this.job?.state === "running" ? this.job.build : null;
        const builds = listBuilds(this.layout)
            .filter(name => name !== building)
            .map(name => ({ ...this.info(name)!, builtAt: builtAtOf(this.layout, name), switchable: this.isComplete(name) }))
            .sort((a, b) => b.builtAt.localeCompare(a.builtAt));
        return {
            running: this.info(basename(this.options.runningBuild))!,
            active: this.info(this.activeBuild()),
            previous: this.info(readState(this.layout).previous),
            builds,
            job: this.job && { ...this.job, steps: this.job.steps.map(step => ({ ...step })) }
        };
    }

    // ── Check ───────────────────────────────────────────────────────────────

    private async syncBundle() {
        if (!existsSync(join(this.layout.bundle, ".git"))) {
            mkdirSync(this.layout.root, { recursive: true });
            await this.git(["clone", "--no-checkout", this.options.bundleUrl, this.layout.bundle]);
        } else {
            await this.git(["-C", this.layout.bundle, "fetch", "--quiet", "origin", "main"]);
        }
        return this.git(["-C", this.layout.bundle, "rev-parse", "origin/main"]);
    }

    /** The bundle commit of the running build: from its record, or from its name for a build installed by hand. */
    private async runningBundleCommit(): Promise<string | null> {
        const { running } = this.status();
        if (running.record) return running.record.bundleCommit;
        const short = /^[0-9a-f]{8}-([0-9a-f]{8})$/.exec(running.name)?.[1];
        if (!short) return null;
        try {
            return await this.git(["-C", this.layout.bundle, "rev-parse", "--verify", `${short}^{commit}`]);
        } catch {
            return null;
        }
    }

    private async pinsAt(commit: string): Promise<Pinned | null> {
        try {
            return pinnedIn(JSON.parse(await this.git(["-C", this.layout.bundle, "show", `${commit}:upstream.json`])));
        } catch {
            return null;
        }
    }

    /** What the running build was made from: its record, else the pins of its bundle commit, else its name. */
    private async runningPins(bundleCommit: string | null): Promise<Pinned | null> {
        const { record, name } = this.status().running;
        if (record) return { equicord: { version: record.equicordVersion, commit: record.equicordCommit }, goLiveBypass: { version: record.goLiveBypassRelease, commit: null } };
        const pinned = bundleCommit ? await this.pinsAt(bundleCommit) : null;
        if (pinned) return pinned;
        const short = /^([0-9a-f]{8})-[0-9a-f]{8}$/.exec(name)?.[1];
        return short ? { equicord: { version: null, commit: short }, goLiveBypass: { version: null, commit: null } } : null;
    }

    async check(): Promise<CheckResult> {
        // The update checks the bundle out; a fetch beside it would fight over Git's lock.
        if (this.job?.state === "running") throw new Error("An update is running. Check again when it ends.");
        const mainCommit = await this.syncBundle();
        const running = await this.runningBundleCommit();
        const range = running ? [`${running}..${mainCommit}`] : ["-20", mainCommit];
        const output = await this.git(["-C", this.layout.bundle, "log", LOG_FORMAT, ...range]);
        return {
            checkedAt: this.now().toISOString(),
            mainCommit,
            runningBundleCommit: running,
            commits: parseLog(output),
            mainPins: await this.pinsAt(mainCommit),
            runningPins: await this.runningPins(running)
        };
    }

    // ── Update ──────────────────────────────────────────────────────────────

    private output(text: string) {
        if (this.job?.state !== "running") return;
        if (this.job.log) appendFileSync(this.job.log, text);
        this.tail.push(...text.split(/\r?\n/));
        if (this.tail.length > TAIL_LINES * 4) this.tail = this.tail.slice(-TAIL_LINES);
    }

    private async step<T>(id: string, work: () => Promise<T>): Promise<T> {
        const step = this.job!.steps.find(candidate => candidate.id === id)!;
        step.state = "running";
        this.tail = [];
        this.output(`\n=== ${step.label} ===\n`);
        try {
            const result = await work();
            step.state = "passed";
            return result;
        } catch (error: any) {
            step.state = "failed";
            throw new StepFailed(step.label, error?.message ?? String(error));
        }
    }

    private async run(command: string, args: string[], cwd: string) {
        const result = await this.options.exec(command, args, { cwd, signal: this.abort?.signal, onOutput: text => this.output(text) });
        if (result.code !== 0) throw new Error(`${basename(command)} ${args.join(" ")} exited with ${result.code}`);
        return result;
    }

    private async pnpm(build: string) {
        const manager = JSON.parse(readFileSync(join(build, "package.json"), "utf8")).packageManager ?? "";
        const version = /^pnpm@([^+]+)/.exec(manager)?.[1];
        if (!version) throw new Error(`Equicord's package.json names no pnpm version: ${manager || "nothing"}`);

        const prefix = join(this.layout.tools, `pnpm-${version}`);
        const installed = pnpmIn(prefix, this.node);
        if (installed) return installed;

        // npm's own script, beside node, so no .cmd file goes through Windows PowerShell 5.1 or cmd.exe.
        const node = (await this.run(this.node, ["-p", "process.execPath"], this.layout.root)).stdout.trim();
        const npm = join(dirname(node), "node_modules", "npm", "bin", "npm-cli.js");
        if (!existsSync(npm)) throw new Error(`npm wasn't found next to ${node}`);
        mkdirSync(prefix, { recursive: true });
        await this.run(this.node, [npm, "install", "--prefix", prefix, "--no-save", "--no-package-lock", `pnpm@${version}`], prefix);
        const pnpm = pnpmIn(prefix, this.node);
        if (!pnpm) throw new Error(`pnpm ${version} didn't install into ${prefix}`);
        return pnpm;
    }

    /** Starts an update in the background. Returns false when another one holds the lock. */
    start(): boolean {
        if (this.job?.state === "running") return false;
        if (!acquireLock(this.layout, this.options.pid ?? process.pid, this.now(), this.options.isAlive ?? isProcessAlive)) return false;

        this.abort = new AbortController();
        this.job = {
            state: "running",
            startedAt: this.now().toISOString(),
            steps: [
                { id: "fetch", label: "Fetch", state: "waiting" },
                { id: "prepare", label: "Prepare the build", state: "waiting" },
                { id: "install", label: "Install dependencies", state: "waiting" },
                { id: "apply", label: "Apply the bundle", state: "waiting" },
                { id: "typecheck", label: "Type check", state: "waiting" },
                { id: "build", label: "Build", state: "waiting" },
                { id: "switch", label: "Switch Discord to the new build", state: "waiting" }
            ]
        };

        void this.runJob().finally(() => {
            releaseLock(this.layout);
            this.abort = null;
        });
        return true;
    }

    /** Waits for the update in progress, for tests. */
    async settle() {
        while (this.job?.state === "running") await new Promise(resolve => setTimeout(resolve, 5));
    }

    cancel() {
        this.abort?.abort();
    }

    private async runJob() {
        const job = this.job!;
        const { layout } = this;
        try {
            mkdirSync(layout.logs, { recursive: true });

            const { target, pins, plugins, tests } = await this.step("fetch", async () => {
                const target = await this.syncBundle();
                await this.git(["-C", layout.bundle, "checkout", "--quiet", "--detach", "--force", target]);
                const pins = JSON.parse(readFileSync(join(layout.bundle, "upstream.json"), "utf8"));
                const plugins: string[] = JSON.parse(readFileSync(join(layout.bundle, "settings", "bundle-plugins.json"), "utf8"));
                const tests = readdirSync(join(layout.bundle, "tests")).filter(name => /^test.+\.mjs$/.test(name)).sort();

                if (!existsSync(join(layout.upstream, ".git"))) {
                    await this.git(["clone", "--quiet", "--no-checkout", "--depth", "1", pins.equicord.repository, layout.upstream]);
                }
                await this.git(["-C", layout.upstream, "fetch", "--quiet", "--depth", "1", "origin", pins.equicord.commit]);
                return { target, pins, plugins, tests };
            });

            const name = buildName(pins.equicord.commit, target);
            const build = join(layout.builds, name);
            job.build = name;
            job.log = join(layout.logs, `${name}.log`);
            writeFileSync(job.log, `Update to ${name}, started ${job.startedAt}\n`);

            // The suites are only known once the bundle is fetched.
            const buildIndex = job.steps.findIndex(step => step.id === "build");
            job.steps.splice(buildIndex, 0, ...tests.map(test => ({ id: `test:${test}`, label: `Test ${test.replace(/^test|\.mjs$/g, "")}`, state: "waiting" as StepState })));

            if (name === basename(this.options.runningBuild) && this.activeBuild() === name) throw new Error("Discord already runs this build");
            const alreadyBuilt = readRecord(build) !== null;
            if (alreadyBuilt) {
                for (const step of job.steps) if (step.state === "waiting" && step.id !== "switch") step.state = "skipped";
            } else {
                const pnpm = await this.step("prepare", async () => {
                    // Unfinished builds left by a Discord closed mid-update go first.
                    this.cleanUp();
                    if (existsSync(build)) removeBuild(layout, name);
                    await this.git(["-C", layout.upstream, "worktree", "prune"]);
                    await this.git(["-C", layout.upstream, "worktree", "add", "--detach", build, pins.equicord.commit]);
                    return this.pnpm(build);
                });

                await this.step("install", () => this.run(pnpm.command, [...pnpm.args, "install", "--frozen-lockfile"], build));
                await this.step("apply", () => this.run(this.node, [join(layout.bundle, "install.mjs"), build], build));
                await this.step("typecheck", () => this.run(pnpm.command, [...pnpm.args, "exec", "tsc", "--noEmit"], build));
                for (const test of tests) await this.step(`test:${test}`, () => this.run(this.node, [join("scripts", test)], build));
                await this.step("build", async () => {
                    await this.run(pnpm.command, [...pnpm.args, "build", "--disable-updater"], build);
                    const missing = DIST_FILES.filter(file => !existsSync(join(build, "dist", "desktop", file)));
                    if (missing.length) throw new Error(`The build has no ${missing.join(", ")} in dist\\desktop`);
                });

                writeRecord(build, {
                    name,
                    equicordCommit: pins.equicord.commit,
                    equicordVersion: pins.equicord.version,
                    bundleCommit: target,
                    goLiveBypassRelease: pins.goLiveBypass.release,
                    plugins,
                    builtAt: this.now().toISOString(),
                    checks: job.steps.filter(step => step.state === "passed").map(step => step.id)
                });
            }

            await this.step("switch", async () => this.switchTo(name));
            job.state = "ready";
        } catch (error: any) {
            const step = error instanceof StepFailed ? error.step : "Update";
            const message = error?.message ?? String(error);
            const output = [...this.tail.slice(-TAIL_LINES), message].join("\n").trim();
            this.output(`\nFailed: ${step}\n${message}\n`);
            job.failure = { step, output };
            job.state = "failed";
        }
    }

    // ── Switch, go back and clean up ────────────────────────────────────────

    private backupLoaders(folders: string[]) {
        const stamp = this.now().toISOString().replace(/[:.]/g, "-");
        const target = join(this.layout.backups, `${stamp}-switch`);
        folders.forEach((resources, index) => {
            const app = join(resources, "app.asar");
            if (!existsSync(app)) return;
            const into = join(target, String(index));
            mkdirSync(into, { recursive: true });
            writeFileSync(join(into, "resources.txt"), resources);
            cpSync(app, join(into, "app.asar"), { recursive: true });
        });
    }

    /**
     * Points every loader of this Discord to a complete build, then keeps it, the running one and the newest others, up to three.
     * A build without a record counts as complete when Discord runs it or a hand install left every dist file.
     */
    switchTo(name: string) {
        const build = join(this.layout.builds, name);
        if (!this.isComplete(name)) throw new Error(`${name} isn't a complete build, so Discord won't load it`);

        const running = readLoader(this.options.runningResources);
        const current = buildOfTarget(running?.target ?? null);
        if (!running?.target || !current) throw new Error("This Discord doesn't load a build from the managed folder. Install through AGENTS.md first.");

        const folders = loaderFolders(this.options.runningResources);
        this.backupLoaders(folders);

        for (const resources of folders) {
            const loader = readLoader(resources);
            const target = retarget(loader?.target ?? running.target, build);
            if (buildOfTarget(loader?.target ?? null)) rewriteLoader(resources, target);
            else if (resources !== this.options.runningResources) patchStockResources(resources, target);
        }

        const before = basename(current);
        if (before !== name) writeState(this.layout, { previous: before });
        this.cleanUp();
    }

    goBack() {
        if (this.job?.state === "running") throw new Error("An update is running");
        const { previous } = readState(this.layout);
        if (!previous) throw new Error("There is no previous build");
        this.switchTo(previous);
    }

    cleanUp() {
        const { layout } = this;
        const keep: Array<string | null | undefined> = [this.activeBuild(), basename(this.options.runningBuild)];
        if (this.job?.state === "running") keep.push(this.job.build);
        const builds = listBuilds(layout).map(name => ({ name, builtAt: builtAtOf(layout, name), complete: this.isComplete(name) }));
        for (const name of buildsToRemove(builds, keep)) removeBuild(layout, name);
        void this.options.exec("git", ["-C", layout.upstream, "worktree", "prune"], {}).catch(() => { });
    }
}
