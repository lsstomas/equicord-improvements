// The port job: checks Equicord's main and GoLiveBypass's newest stable release against upstream.json,
// prepares a candidate, has the agent review and adapt it following docs/porting.md, runs every gate and
// publishes to main. ImprovementsUpdater starts it over SSH (Implement). Every run ends in a record on the updater-status branch, which ImprovementsUpdater reads.
//
// Usage: node server/daily.mjs [--base <branch>] [--dry-run]
//   --base     the branch to port and publish to (default main)
//   --dry-run  does everything except pushing: the candidate and the record stay in the work folder
//
// Environment: EQI_JOB_HOME (work folder), EQI_REMOTE (push URL, a deploy key's alias), EQI_AGENT_MODEL.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { commitSubject, decide, helperFromRelease, mergePlan, nextPins, progressOf, readVerdict, runRecord } from "./decide.mjs";

const args = process.argv.slice(2);
const BASE = args.includes("--base") ? args[args.indexOf("--base") + 1] : "main";
const DRY_RUN = args.includes("--dry-run");
const HOME = process.env.EQI_JOB_HOME ?? join(homedir(), ".local", "share", "equicord-improvements-job");
const REMOTE = process.env.EQI_REMOTE ?? "git@github-eqi:lsstomas/equicord-improvements.git";
const MODEL = process.env.EQI_AGENT_MODEL ?? "gemini-4-neon-high";
const AGENT_ROUNDS = 2;
const PLUGIN_DIR = "src/userplugins/goLiveBypass";
const STATUS_BRANCH = "updater-status";
// The running job's own folder: the agent's instructions come from here, never from the candidate it edits.
const JOB_DIR = dirname(fileURLToPath(import.meta.url));

const paths = {
    repo: join(HOME, "repo"),
    candidate: join(HOME, "candidate"),
    status: join(HOME, "status"),
    equicord: join(HOME, "equicord"),
    build: join(HOME, "equicord-build"),
    goLiveBypass: join(HOME, "golivebypass"),
    tools: join(HOME, "tools")
};

const ranAt = new Date().toISOString();
const runDir = join(HOME, "runs", ranAt.replace(/[:.]/g, "-"));
mkdirSync(runDir, { recursive: true });
const logFile = join(runDir, "log.txt");
// Read over SSH by ImprovementsUpdater while it follows a run it started.
const progressFile = join(HOME, "progress.json");
const progress = (phase, detail) => writeFileSync(progressFile, JSON.stringify(progressOf({ ranAt, phase, detail })));

const log = text => {
    const line = `[${new Date().toISOString()}] ${text}\n`;
    process.stdout.write(line);
    appendFileSync(logFile, line);
};

class GateFailed extends Error {
    constructor(step, output) {
        super(`${step} failed`);
        this.step = step;
        this.output = output;
    }
}

/** Runs a command, logging its output. Resolves with the output; rejects with GateFailed unless allowFail. */
function run(command, commandArgs, { cwd, step = `${command} ${commandArgs[0] ?? ""}`, allowFail = false, input, quiet = false } = {}) {
    return new Promise((resolve, reject) => {
        if (!quiet) log(`$ ${command} ${commandArgs.join(" ")}${cwd ? `   (in ${cwd})` : ""}`);
        const child = spawn(command, commandArgs, { cwd, env: process.env, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
        let stdout = "", stderr = "";
        child.stdout.on("data", chunk => { stdout += chunk; if (!quiet) appendFileSync(logFile, chunk); });
        child.stderr.on("data", chunk => { stderr += chunk; if (!quiet) appendFileSync(logFile, chunk); });
        if (input !== undefined) child.stdin.end(input);
        child.on("error", error => reject(new GateFailed(step, error.message)));
        child.on("close", code => {
            if (code === 0 || allowFail) return resolve({ code, stdout, stderr });
            reject(new GateFailed(step, `${stdout}\n${stderr}`.trim().split("\n").slice(-40).join("\n")));
        });
    });
}

const git = (cwd, gitArgs, options) => run("git", ["-C", cwd, ...gitArgs], options).then(result => result.stdout.trim());

// ── Clones ──────────────────────────────────────────────────────────────────

async function sync() {
    if (!existsSync(join(paths.repo, ".git"))) await run("git", ["clone", "--quiet", REMOTE, paths.repo]);
    await git(paths.repo, ["fetch", "--quiet", "--prune", "origin"]);

    if (!existsSync(join(paths.equicord, ".git"))) await run("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", "https://github.com/Equicord/Equicord.git", paths.equicord]);
    await git(paths.equicord, ["fetch", "--quiet", "origin", "main"]);

    if (!existsSync(join(paths.goLiveBypass, ".git"))) await run("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", "https://github.com/bezumiya/GoLiveBypass.git", paths.goLiveBypass]);
    await git(paths.goLiveBypass, ["fetch", "--quiet", "--tags", "--force", "origin"]);
}

async function freshWorktree(repo, path, ref, branch) {
    if (existsSync(path)) await git(repo, ["worktree", "remove", "--force", path], { allowFail: true });
    rmSync(path, { recursive: true, force: true });
    await git(repo, ["worktree", "prune"]);
    await git(repo, branch ? ["worktree", "add", "--quiet", "-B", branch, path, ref] : ["worktree", "add", "--quiet", "--detach", path, ref]);
}

// ── Status record ───────────────────────────────────────────────────────────

async function publishRecord(record) {
    writeFileSync(join(runDir, "record.json"), JSON.stringify(record, null, 4));
    writeFileSync(progressFile, JSON.stringify(progressOf({ ranAt, record })));
    log(`Run record: ${record.outcome}${record.step ? ` at ${record.step}` : ""}`);
    if (DRY_RUN) return log("Dry run: the record stays in the run folder");

    const remoteHas = (await git(paths.repo, ["ls-remote", "--heads", "origin", STATUS_BRANCH])).length > 0;
    if (existsSync(paths.status)) await git(paths.repo, ["worktree", "remove", "--force", paths.status], { allowFail: true });
    rmSync(paths.status, { recursive: true, force: true });
    await git(paths.repo, ["worktree", "prune"]);
    if (remoteHas) {
        await git(paths.repo, ["fetch", "--quiet", "origin", STATUS_BRANCH]);
        await git(paths.repo, ["worktree", "add", "--quiet", "-B", STATUS_BRANCH, paths.status, `origin/${STATUS_BRANCH}`]);
    } else {
        await git(paths.repo, ["worktree", "add", "--quiet", "--orphan", "-b", STATUS_BRANCH, paths.status]);
    }

    mkdirSync(join(paths.status, "runs"), { recursive: true });
    writeFileSync(join(paths.status, "last-run.json"), `${JSON.stringify(record, null, 4)}\n`);
    writeFileSync(join(paths.status, "runs", `${record.ranAt.slice(0, 10)}.json`), `${JSON.stringify(record, null, 4)}\n`);
    await git(paths.status, ["add", "-A"]);
    await git(paths.status, ["-c", "user.name=equicord-improvements job", "-c", "user.email=job@equicord-improvements.invalid", "commit", "--quiet", "-m", `run: ${record.outcome} ${record.ranAt}`]);
    await git(paths.status, ["push", "--quiet", "origin", `${STATUS_BRANCH}:${STATUS_BRANCH}`]);
}

// ── Build tools ─────────────────────────────────────────────────────────────

async function pnpmFor(build) {
    const manager = JSON.parse(readFileSync(join(build, "package.json"), "utf8")).packageManager ?? "";
    const version = /^pnpm@([^+]+)/.exec(manager)?.[1];
    if (!version) throw new GateFailed("Prepare the build", `Equicord names no pnpm version: ${manager}`);
    const prefix = join(paths.tools, `pnpm-${version}`);
    const locate = () => {
        try {
            const pkg = join(prefix, "node_modules", "pnpm");
            const { bin } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
            const path = join(pkg, typeof bin === "string" ? bin : bin.pnpm);
            if (!existsSync(path)) return null;
            return /\.[cm]?js$/.test(path) ? ["node", [path]] : [path, []];
        } catch {
            return null;
        }
    };
    if (!locate()) {
        mkdirSync(prefix, { recursive: true });
        await run("npm", ["install", "--prefix", prefix, "--no-save", "--no-package-lock", `pnpm@${version}`], { step: "Prepare the build" });
    }
    const found = locate();
    if (!found) throw new GateFailed("Prepare the build", `pnpm ${version} didn't install into ${prefix}`);
    return found;
}

// ── Gates ───────────────────────────────────────────────────────────────────

/** Every gate of docs/porting.md. Returns null when all pass, or the first failure. */
async function gates(candidate, equicordCommit) {
    try {
        const marked = (await git(candidate, ["grep", "-l", "-E", "^(<{7}|>{7})( |$)", "--", "src", "tests", "tools", "server"], { allowFail: true, quiet: true }))
            .split("\n").filter(Boolean);
        if (marked.length) throw new GateFailed("Conflict markers", `Unresolved conflicts in:\n${marked.join("\n")}`);

        await run("node", ["tools/upstream.mjs"], { cwd: candidate, step: "Pins", quiet: true });
        const bundleTests = ["tools/upstream.test.mjs", "tools/settings.test.mjs", "tools/privacy.test.mjs", "tools/record.test.mjs", "server/decide.test.mjs"];
        for (const test of bundleTests.filter(test => existsSync(join(candidate, test)))) {
            await run("node", [test], { cwd: candidate, step: `Bundle test ${test}` });
        }
        await run("node", ["tools/check.mjs"], { cwd: candidate, step: "Privacy check" });

        await freshWorktree(paths.equicord, paths.build, equicordCommit);
        const [pnpm, pnpmArgs] = await pnpmFor(paths.build);
        await run(pnpm, [...pnpmArgs, "install", "--frozen-lockfile"], { cwd: paths.build, step: "Install dependencies" });
        await run("node", [join(candidate, "install.mjs"), paths.build], { cwd: paths.build, step: "Apply the bundle" });
        await run(pnpm, [...pnpmArgs, "exec", "tsc", "--noEmit"], { cwd: paths.build, step: "Type check" });
        for (const test of readdirSync(join(candidate, "tests")).filter(name => /^test.+\.mjs$/.test(name)).sort()) {
            await run("node", [join("scripts", test)], { cwd: paths.build, step: `Test ${test}` });
        }
        await run(pnpm, [...pnpmArgs, "build", "--disable-updater"], { cwd: paths.build, step: "Build" });
        return null;
    } catch (error) {
        if (error instanceof GateFailed) return error;
        return new GateFailed("Gates", error?.stack ?? String(error));
    }
}

// ── Agent ───────────────────────────────────────────────────────────────────

async function review(candidate, context, round, failure) {
    const instructions = readFileSync(join(JOB_DIR, "review.md"), "utf8");
    const prompt = [
        instructions,
        "",
        `This is round ${round} of ${AGENT_ROUNDS}. The run's context is in .port/context.json:`,
        "```json",
        JSON.stringify(context, null, 2),
        "```",
        failure ? `\nThe job's gates failed after the previous round, at "${failure.step}":\n\`\`\`\n${failure.output}\n\`\`\`\nFix the cause, then write .port/result.json again.` : ""
    ].join("\n");

    rmSync(join(candidate, ".port", "result.json"), { force: true });
    const result = await run("agy", [
        "--print", prompt,
        "--model", MODEL,
        "--dangerously-skip-permissions",
        "--print-timeout", "4h",
        "--add-dir", paths.equicord,
        "--add-dir", paths.goLiveBypass,
        "--add-dir", paths.build
    ], { cwd: candidate, step: "Agent review", allowFail: true, quiet: true });
    writeFileSync(join(runDir, `agent-round-${round}.txt`), `${result.stdout}\n--- stderr ---\n${result.stderr}`);
    log(`Agent round ${round} exited with ${result.code}`);

    const resultPath = join(candidate, ".port", "result.json");
    return readVerdict(existsSync(resultPath) ? readFileSync(resultPath, "utf8") : "");
}

// ── The run ─────────────────────────────────────────────────────────────────

async function main() {
    log(`Daily run on ${BASE}${DRY_RUN ? " (dry run)" : ""}`);
    progress(0);
    await sync();

    await freshWorktree(paths.repo, paths.candidate, `origin/${BASE}`, "candidate");
    const candidate = paths.candidate;
    const pins = JSON.parse(readFileSync(join(candidate, "upstream.json"), "utf8"));

    const equicordHead = await git(paths.equicord, ["rev-parse", "origin/main"]);
    const goLiveBypassLatest = (await run("gh", ["api", "repos/bezumiya/GoLiveBypass/releases/latest", "--jq", ".tag_name"], { quiet: true })).stdout.trim();
    const state = decide(pins, { equicordHead, goLiveBypassLatest });
    log(`Equicord ${state.equicord ? `${state.equicord.from.slice(0, 8)} -> ${state.equicord.to.slice(0, 8)}` : "unchanged"}; GoLiveBypass ${state.goLiveBypass ? `${state.goLiveBypass.from} -> ${state.goLiveBypass.to}` : `unchanged (${goLiveBypassLatest})`}`);

    if (state.nothingNew) return publishRecord(runRecord({ ranAt, outcome: "nothing-new" }));

    const port = {};
    const context = { base: BASE, equicordClone: paths.equicord, goLiveBypassClone: paths.goLiveBypass, equicordBuild: paths.build, pwsh: "pwsh" };

    if (state.equicord) {
        const version = JSON.parse(await git(paths.equicord, ["show", `${state.equicord.to}:package.json`], { quiet: true })).version;
        port.equicord = { commit: state.equicord.to, version };
        context.equicord = { from: state.equicord.from, to: state.equicord.to, version };
    }

    let merged = [];
    if (state.goLiveBypass) {
        const { to, from } = state.goLiveBypass;
        const release = JSON.parse((await run("gh", ["release", "view", to, "-R", "bezumiya/GoLiveBypass", "--json", "tagName,assets"], { quiet: true })).stdout);
        const helper = helperFromRelease(release);
        const binary = Buffer.from(await (await fetch(helper.url)).arrayBuffer());
        if (createHash("sha256").update(binary).digest("hex") !== helper.sha256) throw new GateFailed("GoLiveBypass helper", `${helper.url} doesn't match GitHub's digest`);
        port.goLiveBypass = { release: to, helper };

        const list = async tag => (await git(paths.goLiveBypass, ["ls-tree", "-r", "--name-only", tag, "goLiveBypass/"], { quiet: true }))
            .split("\n").filter(Boolean).map(file => file.slice("goLiveBypass/".length));
        const localFiles = (await git(candidate, ["ls-files", PLUGIN_DIR], { quiet: true })).split("\n").filter(Boolean).map(file => relative(PLUGIN_DIR, file));
        const plan = mergePlan(pins, { upstreamFiles: await list(to), previousFiles: await list(from), localFiles });

        const scratch = join(tmpdir(), `eqi-merge-${process.pid}`);
        mkdirSync(scratch, { recursive: true });
        const conflicts = [];
        for (const { file, base } of plan.merge) {
            const show = tag => git(paths.goLiveBypass, ["show", `${tag}:goLiveBypass/${file}`], { quiet: true }).then(text => `${text}\n`);
            const basePath = join(scratch, "base"), newPath = join(scratch, "new");
            writeFileSync(basePath, await show(base));
            writeFileSync(newPath, await show(to));
            const local = join(candidate, PLUGIN_DIR, file);
            const result = await run("git", ["merge-file", "-L", "bundle", "-L", base, "-L", to, local, basePath, newPath], { allowFail: true, quiet: true });
            if (result.code < 0 || result.code > 127) throw new GateFailed("GoLiveBypass merge", `git merge-file failed on ${file}`);
            if (result.code > 0) conflicts.push(file);
        }
        rmSync(scratch, { recursive: true, force: true });
        merged = plan.merge.map(entry => entry.file);
        context.goLiveBypass = { from, to, merged: plan.merge, conflicts, added: plan.added, removed: plan.removed };
        log(`GoLiveBypass merge: ${merged.length} files, ${conflicts.length} with conflicts, ${plan.added.length} added, ${plan.removed.length} removed upstream`);
    }

    writeFileSync(join(candidate, "upstream.json"), `${JSON.stringify(nextPins(pins, { ...port, merged }), null, 4)}\n`);
    mkdirSync(join(candidate, ".port"), { recursive: true });
    writeFileSync(join(candidate, ".port", "context.json"), JSON.stringify(context, null, 2));

    // The agent runs the gates in this build too, so it exists before the first round.
    const equicordCommit = port.equicord?.commit ?? pins.equicord.commit;
    await freshWorktree(paths.equicord, paths.build, equicordCommit);
    context.pnpm = (await pnpmFor(paths.build)).flat().join(" ");
    writeFileSync(join(candidate, ".port", "context.json"), JSON.stringify(context, null, 2));

    // The agent's review runs on every update, even when every gate would pass.
    let failure = null, verdict = null;
    for (let round = 1; round <= AGENT_ROUNDS; round++) {
        progress(1, `Round ${round} of ${AGENT_ROUNDS}`);
        verdict = await review(candidate, context, round, failure);
        if (verdict.ok) progress(2, `Round ${round} of ${AGENT_ROUNDS}`);
        failure = verdict.ok ? await gates(candidate, equicordCommit) : new GateFailed("Agent review", verdict.problems.join("\n"));
        if (!failure) break;
        log(`Round ${round} failed at ${failure.step}`);
    }

    if (failure) {
        const summary = [verdict?.summary, `${failure.step}:\n${failure.output}`].filter(Boolean).join("\n\n");
        return publishRecord(runRecord({ ranAt, outcome: "blocked", step: failure.step, summary }));
    }

    const body = existsSync(join(candidate, ".port", "commit-message.txt")) ? readFileSync(join(candidate, ".port", "commit-message.txt"), "utf8").trim() : verdict.summary;
    const message = `${commitSubject(port)}\n\n${body}\n`;
    progress(3);
    // .port/ is in .gitignore, so the agent's scratch stays out of the commit.
    await git(candidate, ["add", "-A"], { step: "Publish" });
    await git(candidate, ["-c", "user.name=equicord-improvements job", "-c", "user.email=job@equicord-improvements.invalid", "commit", "--quiet", "-F", "-"], { input: message, step: "Publish" });
    const commit = await git(candidate, ["rev-parse", "HEAD"]);
    writeFileSync(join(runDir, "commit-message.txt"), message);

    if (DRY_RUN) log(`Dry run: ${commit.slice(0, 8)} stays on the local candidate branch`);
    else await git(candidate, ["push", "--quiet", "origin", `HEAD:${BASE}`], { step: "Publish" });

    return publishRecord(runRecord({ ranAt, outcome: "published", commit, summary: body }));
}

main().catch(async error => {
    const step = error instanceof GateFailed ? error.step : "Job";
    log(`Failed at ${step}: ${error instanceof GateFailed ? error.output : error?.stack ?? error}`);
    try {
        await publishRecord(runRecord({ ranAt, outcome: "blocked", step, summary: error instanceof GateFailed ? error.output : String(error?.message ?? error) }));
    } catch (recordError) {
        log(`The run record couldn't be published: ${recordError?.message ?? recordError}`);
    }
    process.exitCode = 1;
});

