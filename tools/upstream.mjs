// The upstream versions this bundle was validated on, read from upstream.json.
//
// Usage: node tools/upstream.mjs [field]
//   field   prints one value, such as equicord.commit or goLiveBypass.release.
//   none    checks upstream.json and prints it.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RELEASE = /^v\d+\.\d+\.\d+$/;

const isText = value => typeof value === "string" && value.length > 0;

export function validateUpstream(pins) {
    const problems = [];
    const { equicord, goLiveBypass } = pins ?? {};

    if (!isText(equicord?.repository)) problems.push("equicord.repository is missing");
    if (!/^[0-9a-f]{40}$/.test(equicord?.commit ?? "")) problems.push("equicord.commit must be a full 40-character commit");
    if (!isText(equicord?.version)) problems.push("equicord.version is missing");

    if (!isText(goLiveBypass?.repository)) problems.push("goLiveBypass.repository is missing");
    if (!RELEASE.test(goLiveBypass?.release ?? "")) problems.push("goLiveBypass.release must be a stable release tag, such as v2.0.21");

    const seen = new Set();
    for (const [tag, files] of Object.entries(goLiveBypass?.olderMergeBases ?? {})) {
        if (!RELEASE.test(tag)) problems.push(`goLiveBypass.olderMergeBases has an invalid tag: ${tag}`);
        if (tag === goLiveBypass?.release) problems.push(`goLiveBypass.olderMergeBases repeats the current release ${tag}`);
        if (!Array.isArray(files) || !files.every(isText)) {
            problems.push(`goLiveBypass.olderMergeBases.${tag} must be a list of file paths`);
            continue;
        }
        for (const file of files) {
            if (seen.has(file)) problems.push(`goLiveBypass.olderMergeBases lists ${file} under more than one tag`);
            seen.add(file);
        }
    }

    const helper = goLiveBypass?.protonHelper;
    if (!/^https:\/\//.test(helper?.url ?? "")) problems.push("goLiveBypass.protonHelper.url must be an https URL");
    else if (RELEASE.test(goLiveBypass?.release ?? "") && !helper.url.includes(`/download/${goLiveBypass.release}/`)) problems.push("goLiveBypass.protonHelper.url must come from goLiveBypass.release");
    if (!/^[0-9a-f]{64}$/.test(helper?.sha256 ?? "")) problems.push("goLiveBypass.protonHelper.sha256 must be a SHA-256 in lowercase hex");

    return problems;
}

export function readUpstream(root = ROOT) {
    const path = join(root, "upstream.json");
    const pins = JSON.parse(readFileSync(path, "utf8"));
    const problems = validateUpstream(pins);
    if (problems.length) throw new Error(`${path} is invalid:\n${problems.join("\n")}`);
    return pins;
}

// The GoLiveBypass tag a file of the local copy was last merged from, so the base of its next 3-way merge.
export function mergeBaseOf(pins, file) {
    for (const [tag, files] of Object.entries(pins.goLiveBypass.olderMergeBases ?? {})) {
        if (files.includes(file)) return tag;
    }
    return pins.goLiveBypass.release;
}

export function fieldOf(pins, field) {
    const value = field.split(".").reduce((node, key) => node?.[key], pins);
    if (value === undefined) throw new Error(`upstream.json has no field ${field}`);
    return typeof value === "string" ? value : JSON.stringify(value, null, 4);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const pins = readUpstream();
        const field = process.argv[2];
        console.log(field ? fieldOf(pins, field) : JSON.stringify(pins, null, 4));
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
