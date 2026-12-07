// Settings merges used by install.mjs. Kept apart so tools/settings.test.mjs can run them without installing.
import { readFileSync } from "node:fs";

// The list lives in JSON so ImprovementsUpdater can read it from a fetched bundle without running this file.
export const BUNDLE_PLUGINS = JSON.parse(readFileSync(new URL("../settings/bundle-plugins.json", import.meta.url), "utf8"));

// GoLiveBypass keys that describe this machine's tunnel and onboarding, never copied from the saved options.
const MACHINE_KEYS = ["goLive", "gatewayProxy", "onboardingCompleted", "onboardingSkipped"];

function checkCurrent(current) {
    if (!current || typeof current !== "object" || Array.isArray(current)
        || current.plugins != null && (typeof current.plugins !== "object" || Array.isArray(current.plugins))) {
        throw new Error("The existing settings file is invalid. Fix it before changing settings.");
    }
}

// --enable: for an existing install. Turns the bundle on and fills in missing options from the saved ones;
// everything the user already set wins. Equicord's updater is turned off because it would replace this build.
export function enableBundle(current, saved) {
    checkCurrent(current);
    const plugins = { ...current.plugins };
    for (const name of BUNDLE_PLUGINS) {
        const options = { ...saved.plugins?.[name] };
        if (name === "GoLiveBypass") for (const key of MACHINE_KEYS) delete options[key];
        plugins[name] = { ...options, ...plugins[name], enabled: true };
    }
    plugins.ActivityTracker.autoRefreshProfiles ??= false;
    return { ...current, autoUpdate: false, plugins };
}

// --settings: copies every saved option over the current ones, for a fresh install that should match mine.
// autoRefreshProfiles sends automated requests to Discord, so it keeps the user's value and is otherwise off.
export function applySavedSettings(current, saved) {
    checkCurrent(current);
    const plugins = { ...current.plugins };
    for (const [name, config] of Object.entries(saved.plugins ?? {})) plugins[name] = { ...plugins[name], ...config };
    if (plugins.ActivityTracker) {
        plugins.ActivityTracker = { ...plugins.ActivityTracker, autoRefreshProfiles: current.plugins?.ActivityTracker?.autoRefreshProfiles ?? false };
    }
    return { ...current, ...saved, plugins };
}
