import assert from "node:assert/strict";

import { applySavedSettings, BUNDLE_PLUGINS, enableBundle } from "./settings.mjs";

const current = { theme: "dark", plugins: {
    ActivityTracker: { enabled: false, trackedUsers: ["example-user"], autoRefreshProfiles: true },
    GoLiveBypass: { onboardingCompleted: true, goLive: false, secret: "example-secret" },
    Existing: { enabled: true },
} };
const saved = { theme: "light", autoUpdate: true, plugins: {
    ActivityTracker: { enabled: true, autoRefreshProfiles: true },
    GoLiveBypass: { enabled: true, onboardingSkipped: true, onboardingCompleted: false, goLive: true },
    Existing: { enabled: false },
} };

// --enable keeps what the user set and only turns the bundle on.
const enabled = enableBundle(current, saved);
assert.equal(enabled.theme, "dark");
assert.equal(enabled.plugins.Existing.enabled, true);
assert.deepEqual(enabled.plugins.ActivityTracker.trackedUsers, ["example-user"]);
assert.equal(enabled.plugins.ActivityTracker.autoRefreshProfiles, true);
assert.equal(enabled.plugins.GoLiveBypass.onboardingCompleted, true);
assert.equal(enabled.plugins.GoLiveBypass.goLive, false);
assert.equal(enabled.plugins.GoLiveBypass.secret, "example-secret");
assert.equal(enabled.autoUpdate, false, "Equicord's updater would replace this build");
for (const name of BUNDLE_PLUGINS) assert.equal(enabled.plugins[name].enabled, true, `${name} is enabled`);

const fresh = enableBundle({}, saved);
assert.equal(fresh.plugins.ActivityTracker.autoRefreshProfiles, true, "Saved options fill a fresh install");
assert.equal(enableBundle({}, { plugins: {} }).plugins.ActivityTracker.autoRefreshProfiles, false);
for (const key of ["goLive", "onboardingCompleted", "onboardingSkipped"]) {
    assert.equal(fresh.plugins.GoLiveBypass[key], undefined, `GoLiveBypass ${key} stays on its own machine`);
}

// --settings copies saved options over current ones, except autoRefreshProfiles.
const applied = applySavedSettings(current, saved);
assert.equal(applied.theme, "light");
assert.equal(applied.plugins.Existing.enabled, false);
assert.deepEqual(applied.plugins.ActivityTracker.trackedUsers, ["example-user"]);
assert.equal(applied.plugins.ActivityTracker.autoRefreshProfiles, true, "The user's own value is kept");
assert.equal(applySavedSettings({}, saved).plugins.ActivityTracker.autoRefreshProfiles, false, "Automated profile requests stay off");

for (const merge of [enableBundle, applySavedSettings]) {
    assert.throws(() => merge([], saved), /invalid/);
    assert.throws(() => merge({ plugins: [] }, saved), /invalid/);
}

console.log("Settings tests passed: --enable keeps existing options, --settings applies saved ones, private keys stay local.");
