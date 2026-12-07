// Installs these plugins into an Equicord source folder, and changes Equicord's settings.
//
// Usage: node install.mjs [path to Equicord] [--enable | --settings]
//   path        copies the plugins into that source. Build it afterwards.
//   --enable    turns this bundle on in an existing install, keeping every option already set.
//   --settings  copies all my saved options, for a fresh install. Replaces options already set.
// Both settings flags write settings.json, which Discord overwrites when it exits: close Discord first.
// Without a path, a settings flag only changes settings.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { applySavedSettings, enableBundle } from "./tools/settings.mjs";
import { readUpstream } from "./tools/upstream.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const settingsMode = args.includes("--settings") ? "settings" : args.includes("--enable") ? "enable" : null;
const sourceArg = args.find(arg => !arg.startsWith("--"));
const installFiles = Boolean(sourceArg) || !settingsMode;
const SOURCE = resolve(sourceArg ?? process.env.EQUICORD_SOURCE ?? join(ROOT, "..", "source"));

if (args.includes("--settings") && args.includes("--enable")) {
    console.error("Use --enable or --settings, not both.");
    process.exit(1);
}

const LAST_ONLINE_COMMIT = "493727b2b3d048dd28fe2cab5921117621ac8b92";
const LAST_ONLINE_URL = `https://raw.githubusercontent.com/k1ng0p/LastOnlineTracker/${LAST_ONLINE_COMMIT}/index.tsx`;
const LAST_ONLINE_PATH = "src/userplugins/lastOnlineTracker";

const PROTON_HELPER_PATH = "src/userplugins/goLiveBypass/bin/win32-x64";

function getSettingsPath() {
    if (process.env.EQUICORD_SETTINGS) return process.env.EQUICORD_SETTINGS;

    const data = {
        win32: process.env.APPDATA,
        darwin: join(homedir(), "Library", "Application Support")
    }[platform()] ?? join(homedir(), ".config");

    return join(data, "Equicord", "settings", "settings.json");
}

if (installFiles) {
    if (!existsSync(join(SOURCE, "src/plugins")) || !existsSync(join(SOURCE, "package.json"))) {
        console.error(`No Equicord source found at ${SOURCE}.\nUsage: node install.mjs [path to Equicord] [--enable | --settings]`);
        process.exit(1);
    }

    // The bundle is only validated on the pinned commit. A manual install may still use another one.
    const pins = readUpstream(ROOT);
    let sourceCommit = null;
    try {
        sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: SOURCE, stdio: "pipe" }).toString().trim();
    } catch {
        // Not a Git checkout, so there is no commit to compare.
    }
    if (sourceCommit && sourceCommit !== pins.equicord.commit) {
        console.warn(`Warning: ${SOURCE} is at ${sourceCommit.slice(0, 8)}, but this bundle was validated on Equicord ${pins.equicord.version}, ${pins.equicord.commit.slice(0, 8)}. Build that commit unless you are porting the bundle to a newer one.`);
    }

    cpSync(join(ROOT, "src"), join(SOURCE, "src"), { recursive: true });
    cpSync(join(ROOT, "tests"), join(SOURCE, "scripts"), { recursive: true });

    // This plugin declares no license, so its original file comes from the author.
    const response = await fetch(LAST_ONLINE_URL);
    if (!response.ok) {
        console.error(`Couldn't download LastOnlineTracker: HTTP ${response.status}`);
        process.exit(1);
    }

    mkdirSync(join(SOURCE, LAST_ONLINE_PATH), { recursive: true });
    writeFileSync(join(SOURCE, LAST_ONLINE_PATH, "index.tsx"), await response.text());
    execFileSync("git", ["apply", "--directory", LAST_ONLINE_PATH, "-p2", join(ROOT, "patches/lastOnlineTracker.patch")], { cwd: SOURCE, stdio: "inherit" });

    // GoLiveBypass needs this prebuilt helper on Windows. It's too large to keep in Git, so it comes from the release pinned in upstream.json.
    if (platform() === "win32") {
        const { url, sha256 } = pins.goLiveBypass.protonHelper;
        const helper = await fetch(url);
        if (!helper.ok) {
            console.error(`Couldn't download GoLiveBypass's Proton helper: HTTP ${helper.status}`);
            process.exit(1);
        }

        const binary = Buffer.from(await helper.arrayBuffer());
        if (createHash("sha256").update(binary).digest("hex") !== sha256) {
            console.error("GoLiveBypass's Proton helper failed its checksum, so it wasn't installed.");
            process.exit(1);
        }

        mkdirSync(join(SOURCE, PROTON_HELPER_PATH), { recursive: true });
        writeFileSync(join(SOURCE, PROTON_HELPER_PATH, "proton-confgen.exe"), binary);
    }
}

if (settingsMode) {
    const path = getSettingsPath();
    const current = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    const saved = JSON.parse(readFileSync(join(ROOT, "settings/settings.public.json"), "utf8"));
    const next = settingsMode === "enable" ? enableBundle(current, saved) : applySavedSettings(current, saved);

    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(next, null, 4));
    renameSync(temporary, path);
    console.log(`${settingsMode === "enable" ? "Bundle enabled" : "Options applied"} in ${path}`);
}

if (installFiles) console.log("Plugins installed. Next, build inside the Equicord folder: pnpm build");
