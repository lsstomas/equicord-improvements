import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { backupInstallation, describeInjection, detectDiscords, inspectDiscord, mergeSetupSettings, readLoaderTarget, restoreLoader, verifyInjection } from "../setup.mjs";

const root = mkdtempSync(join(tmpdir(), "equicord-setup-test-"));
const local = join(root, "Local");
const discordRoot = join(local, "Discord");
const exePackage = join(root, "Roaming", "Equicord", "equicord.asar");
const settingsDirectory = join(root, "Roaming", "Equicord", "settings");
const sourceBuild = join(root, "Source with spaces & quotes'", "dist", "desktop");

function file(filename, text) {
    mkdirSync(resolve(filename, ".."), { recursive: true });
    writeFileSync(filename, text);
}

// With packageJson, matches what Equilotl writes: index.js and package.json, padded with "0".
function loaderArchive(target, { packageJson = false } = {}) {
    const code = "require(" + JSON.stringify(target) + ")";
    const manifest = '{\n\t"name": "discord",\n\t"main": "index.js"\n}';
    const files = { "index.js": { size: Buffer.byteLength(code), offset: "0" } };
    if (packageJson) files["package.json"] = { size: Buffer.byteLength(manifest), offset: String(Buffer.byteLength(code)) };
    const header = JSON.stringify({ files });
    const prefix = Buffer.alloc(16);
    const aligned = Math.ceil(Buffer.byteLength(header) / 4) * 4;
    prefix.writeUInt32LE(4, 0);
    prefix.writeUInt32LE(aligned + 8, 4);
    prefix.writeUInt32LE(aligned + 4, 8);
    prefix.writeUInt32LE(Buffer.byteLength(header), 12);
    return Buffer.concat([prefix, Buffer.from(header.padEnd(aligned, "0")), Buffer.from(code), ...packageJson ? [Buffer.from(manifest)] : []]);
}

try {
    const older = join(discordRoot, "app-1.0.999", "resources");
    const resources = join(discordRoot, "app-1.0.1000", "resources");
    file(join(older, "app.asar"), "original app");
    file(join(resources, "app.asar"), loaderArchive(exePackage));
    file(exePackage, "existing packaged Equicord");
    file(join(resources, "_app.asar"), "original Discord archive");
    file(join(settingsDirectory, "settings.json"), JSON.stringify({ plugins: { Existing: { enabled: true } } }));
    file(join(settingsDirectory, "quickCss.css"), "body { color: red; }");

    let detected = detectDiscords(local);
    assert.equal(detected.length, 1);
    assert.equal(detected[0].kind, "Equicord installed with the .exe");
    assert.equal(detected[0].resources, resources, "Discord version detection is numeric");
    assert.equal(readLoaderTarget(join(resources, "app.asar")), exePackage);
    assert.equal(inspectDiscord(join(root, "missing")), null);
    assert.equal(verifyInjection(resources, resolve(sourceBuild, "../..")), false);
    const description = describeInjection(discordRoot, resources, resolve(sourceBuild, "../.."));
    assert.match(description, /Loader found: .*equicord\.asar/i, "A failed check names the loader it found");
    assert.ok(description.includes(`Loader expected: ${resolve(sourceBuild, "../..", "dist/desktop")}`), "A failed check names the loader it expected");
    assert.match(description, /Discord versions in .*app-\d[^(]*\(app\.asar yes, _app\.asar yes\)/, "A failed check lists each Discord version");

    const backup = backupInstallation(detected[0], settingsDirectory, join(root, "backups"));
    assert.equal(readFileSync(join(backup, "settings/quickCss.css"), "utf8"), "body { color: red; }");
    assert.equal(readFileSync(join(backup, "_app.asar"), "utf8"), "original Discord archive");
    file(join(resources, "app.asar"), loaderArchive(sourceBuild));
    assert.equal(verifyInjection(resources, resolve(sourceBuild, "../..")), true);
    assert.equal(inspectDiscord(discordRoot).kind, "Equicord source build");
    // The padding depends on how many digits the file sizes have, so pick a build path that puts
    // "0" padding right before require, as on real Equilotl installs.
    let equilotlBuild, equilotl;
    for (let length = 0; length < 200 && !equilotl?.includes("0require("); length++) {
        equilotlBuild = join(root, "b".repeat(length), "dist", "desktop");
        equilotl = loaderArchive(equilotlBuild, { packageJson: true });
    }
    assert.ok(equilotl.includes("0require("), "The archive reproduces Equilotl's padding before the loader code");
    file(join(resources, "app.asar"), equilotl);
    assert.equal(readLoaderTarget(join(resources, "app.asar")), equilotlBuild, "The loader is read even when padding touches require");
    assert.equal(verifyInjection(resources, resolve(equilotlBuild, "../..")), true, "Equilotl's loader confirms the injection");
    restoreLoader(resources, backup);
    assert.equal(readLoaderTarget(join(resources, "app.asar")), exePackage, "A failed injection can restore the previous .exe loader");
    rmSync(join(resources, "app.asar"));
    file(join(resources, "app.asar/index.js"), "require(" + JSON.stringify(join(sourceBuild, "patcher.js")) + ")");
    assert.equal(inspectDiscord(discordRoot).kind, "Equicord source build", "Older directory loaders are detected");
    assert.equal(verifyInjection(resources, resolve(sourceBuild, "../..")), true);
    restoreLoader(resources, backup);
    assert.equal(inspectDiscord(discordRoot).kind, "Equicord installed with the .exe");

    const canaryRoot = join(local, "DiscordCanary");
    file(join(canaryRoot, "app-1.2.3/resources/app.asar"), "stock Discord");
    file(join(canaryRoot, "app-1.2.3/DiscordCanary.exe"), "fixture");
    assert.equal(detectDiscords(local).length, 2);
    assert.equal(detectDiscords(local, join(canaryRoot, "app-1.2.3/DiscordCanary.exe"))[0].channel, "canary");

    const current = { theme: "dark", plugins: {
        ActivityTracker: { enabled: false, trackedUsers: ["example-user"], autoRefreshProfiles: true },
        GoLiveBypass: { onboardingCompleted: true, goLive: false, secret: "example-secret" },
        Existing: { enabled: true },
    } };
    const saved = { theme: "light", plugins: {
        GoLiveBypass: { enabled: true, onboardingSkipped: true, onboardingCompleted: false, goLive: true },
        Existing: { enabled: false },
    } };
    const merged = mergeSetupSettings(current, saved);
    assert.equal(merged.theme, "dark");
    assert.equal(merged.plugins.Existing.enabled, true);
    assert.deepEqual(merged.plugins.ActivityTracker.trackedUsers, ["example-user"]);
    assert.equal(merged.plugins.ActivityTracker.autoRefreshProfiles, true);
    assert.equal(merged.plugins.ActivityTracker.enabled, true);
    assert.equal(merged.plugins.GoLiveBypass.onboardingCompleted, true);
    assert.equal(merged.plugins.GoLiveBypass.goLive, false);
    assert.equal(merged.plugins.GoLiveBypass.secret, "example-secret");
    assert.equal(merged.autoUpdate, false);
    const fresh = mergeSetupSettings({}, saved);
    assert.equal(fresh.plugins.ActivityTracker.autoRefreshProfiles, false);
    assert.equal(fresh.plugins.GoLiveBypass.goLive, undefined);
    assert.equal(fresh.plugins.GoLiveBypass.onboardingCompleted, undefined);
    assert.equal(fresh.plugins.GoLiveBypass.onboardingSkipped, undefined);
    assert.throws(() => mergeSetupSettings([], saved), /invalid/);
    assert.throws(() => mergeSetupSettings({ plugins: [] }, saved), /invalid/);
    assert.ok(existsSync(exePackage), "Detection and migration backups retain the previous Equicord package");
    console.log("Setup tests passed: packaged/source detection, custom locations, loader verification, rollback and settings preservation.");
} finally {
    if (!resolve(root).startsWith(resolve(tmpdir()) + "/") && !resolve(root).startsWith(resolve(tmpdir()) + "\\")) throw new Error("Invalid test cleanup directory.");
    rmSync(root, { recursive: true, force: true });
}
