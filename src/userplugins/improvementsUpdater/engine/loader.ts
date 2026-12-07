/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Discord's loader: `resources/app.asar`, which Equicord points at a build.
// Equilotl writes it as an asar file, Equicord's host re-patch as a folder with index.js; both hold
// `require("<build>\dist\desktop[\patcher.js]")`. Electron's own `fs` treats asar files as folders,
// so everything here goes through `original-fs`.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "original-fs";
import { basename, dirname, join } from "path";

import { readAsar, writeAsar } from "./asar";

export type LoaderForm = "asar" | "folder";

export interface Loader {
    form: LoaderForm;
    /** What `index.js` requires, or null for a stock Discord. */
    target: string | null;
    /** The exact bytes, to put back if a rewrite doesn't read back. */
    snapshot: Buffer;
}

const PACKAGE_JSON = JSON.stringify({ name: "discord", main: "index.js" });

export const loaderIndex = (target: string) => `require(${JSON.stringify(target)});`;

export function parseLoaderTarget(index: string): string | null {
    // Equilotl's padding can sit right before `require(`, so no word boundary here.
    const match = /require\(\s*("(?:[^"\\]|\\.)*")\s*\)/.exec(index);
    if (!match) return null;
    try {
        return JSON.parse(match[1]);
    } catch {
        return null;
    }
}

const BUILD_TARGET = /^(.*)[\\/]dist[\\/]desktop(?:[\\/]patcher\.js)?$/;

/** The build folder a loader target points into, or null when it isn't a source build. */
export function buildOfTarget(target: string | null): string | null {
    return target ? BUILD_TARGET.exec(target)?.[1] ?? null : null;
}

/** The same kind of target (folder or patcher.js) inside another build. */
export function retarget(oldTarget: string | null, build: string) {
    const desktop = join(build, "dist", "desktop");
    return oldTarget && /patcher\.js$/.test(oldTarget) ? join(desktop, "patcher.js") : desktop;
}

export function readLoader(resources: string): Loader | null {
    const app = join(resources, "app.asar");
    if (!existsSync(app)) return null;

    if (lstatSync(app).isDirectory()) {
        const index = join(app, "index.js");
        if (!existsSync(index)) return { form: "folder", target: null, snapshot: Buffer.alloc(0) };
        const snapshot = readFileSync(index);
        return { form: "folder", target: parseLoaderTarget(snapshot.toString("utf8")), snapshot };
    }

    const snapshot = readFileSync(app);
    let index: Buffer | undefined;
    try {
        index = readAsar(snapshot).get("index.js");
    } catch {
        // Discord's real app.asar is megabytes and isn't a stub: treat it as stock.
    }
    return { form: "asar", target: index ? parseLoaderTarget(index.toString("utf8")) : null, snapshot };
}

function loaderBytes(form: LoaderForm, target: string) {
    if (form === "folder") return Buffer.from(loaderIndex(target));
    return writeAsar(new Map([
        ["index.js", Buffer.from(loaderIndex(target))],
        ["package.json", Buffer.from(PACKAGE_JSON)]
    ]));
}

const loaderPath = (resources: string, form: LoaderForm) =>
    form === "folder" ? join(resources, "app.asar", "index.js") : join(resources, "app.asar");

/**
 * Points an Equicord loader to another target. Overwrites in place, because a running Discord holds the
 * file open and Windows refuses a rename over it. The result is read back; if it doesn't match,
 * the previous bytes go back and this throws.
 */
export function rewriteLoader(resources: string, target: string): { before: Loader; after: Loader; } {
    const before = readLoader(resources);
    if (!before?.target) throw new Error(`No Equicord loader in ${resources}`);

    const path = loaderPath(resources, before.form);
    const expected = loaderBytes(before.form, target);
    try {
        writeFileSync(path, expected);
    } catch (error) {
        writeFileSync(path, before.snapshot);
        throw error;
    }

    const written = readFileSync(path);
    if (!written.equals(expected)) {
        writeFileSync(path, before.snapshot);
        if (!readFileSync(path).equals(before.snapshot)) throw new Error(`The loader in ${resources} is damaged and couldn't be restored. Restore it from the backups folder.`);
        throw new Error(`The loader in ${resources} didn't read back, so the previous one was put back.`);
    }

    return { before, after: readLoader(resources)! };
}

/** Equicord's folder patch for a stock `resources` folder that no Discord is running from. */
export function patchStockResources(resources: string, target: string) {
    const app = join(resources, "app.asar");
    const original = join(resources, "_app.asar");
    if (existsSync(original) || !existsSync(app) || lstatSync(app).isDirectory()) return false;

    renameSync(app, original);
    mkdirSync(app);
    writeFileSync(join(app, "package.json"), PACKAGE_JSON);
    writeFileSync(join(app, "index.js"), loaderIndex(target));
    return true;
}

const versionParts = (name: string) => name.slice("app-".length).split(".").map(part => parseInt(part, 10) || 0);

function newer(a: string, b: string) {
    const left = versionParts(a), right = versionParts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) > (right[i] ?? 0);
    }
    return false;
}

/**
 * The `resources` folders a switch must rewrite: the running Discord's, and the newest `app-*` sibling's,
 * which Discord starts next after updating itself.
 */
export function loaderFolders(runningResources: string): string[] {
    const appDir = dirname(runningResources);
    const folders = [runningResources];
    if (!basename(appDir).startsWith("app-")) return folders;

    let newest = basename(appDir);
    try {
        for (const name of readdirSync(dirname(appDir))) {
            if (name.startsWith("app-") && statSync(join(dirname(appDir), name)).isDirectory() && newer(name, newest)) newest = name;
        }
    } catch {
        return folders;
    }

    if (newest !== basename(appDir)) folders.push(join(dirname(appDir), newest, "resources"));
    return folders;
}
