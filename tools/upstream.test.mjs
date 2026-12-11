import assert from "node:assert/strict";

import { fieldOf, mergeBaseOf, readUpstream, validateUpstream } from "./upstream.mjs";

const valid = () => ({
    equicord: {
        repository: "https://github.com/Equicord/Equicord.git",
        commit: "a".repeat(40),
        version: "1.15.20.0"
    },
    goLiveBypass: {
        repository: "https://github.com/bezumiya/GoLiveBypass.git",
        release: "v2.0.21",
        olderMergeBases: { "v2.0.13": ["native.ts", "index.tsx"] },
        protonHelper: {
            url: "https://github.com/bezumiya/GoLiveBypass/releases/download/v2.0.21/proton-confgen-2.0.21-win-x64.exe",
            sha256: "b".repeat(64)
        }
    }
});

assert.deepEqual(validateUpstream(valid()), []);

// The repository's own file passes, and olderMergeBases overrides are resolved when present.
assert.equal(mergeBaseOf(valid(), "native.ts"), "v2.0.13");
const pins = readUpstream();
assert.deepEqual(validateUpstream(pins), []);
assert.equal(mergeBaseOf(pins, "native.ts"), pins.goLiveBypass.release);
assert.equal(mergeBaseOf(pins, "vpn-windows.ts"), pins.goLiveBypass.release);
assert.equal(fieldOf(pins, "equicord.commit"), pins.equicord.commit);
assert.throws(() => fieldOf(pins, "equicord.missing"), /no field equicord\.missing/);

const broken = (change, message) => {
    const pins = valid();
    change(pins);
    assert.ok(validateUpstream(pins).some(problem => message.test(problem)), `expected ${message}, got ${validateUpstream(pins).join("; ")}`);
};

broken(pins => { pins.equicord.commit = "d4c6a3be"; }, /full 40-character commit/);
broken(pins => { delete pins.equicord.version; }, /equicord\.version/);
broken(pins => { pins.goLiveBypass.release = "v2.0.22-beta-5"; }, /stable release tag/);
broken(pins => { pins.goLiveBypass.olderMergeBases["v2.0.21"] = ["vpn-windows.ts"]; }, /repeats the current release/);
broken(pins => { pins.goLiveBypass.olderMergeBases["v2.0.12"] = ["native.ts"]; }, /native\.ts under more than one tag/);
broken(pins => { pins.goLiveBypass.olderMergeBases["v2.0.13"] = "native.ts"; }, /list of file paths/);
broken(pins => { pins.goLiveBypass.protonHelper.url = pins.goLiveBypass.protonHelper.url.replaceAll("2.0.21", "2.0.20"); }, /must come from goLiveBypass\.release/);
broken(pins => { pins.goLiveBypass.protonHelper.sha256 = "B".repeat(64); }, /SHA-256/);
assert.ok(validateUpstream(undefined).length > 0);

console.log("upstream tests passed");
