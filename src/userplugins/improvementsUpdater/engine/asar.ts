/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Minimal asar archive with top-level files only, the shape of Discord's loader stub.
// Layout: a pickle holding the header size, a pickle holding the JSON index, then the file bytes.
// Equilotl pads the index with ASCII "0", Electron's tooling with NUL; both are only padding.

const align4 = (size: number) => size + (4 - size % 4) % 4;

export function readAsar(archive: Buffer): Map<string, Buffer> {
    if (archive.length < 16 || archive.readUInt32LE(0) !== 4) throw new Error("Not an asar archive");

    const headerSize = archive.readUInt32LE(4);
    const jsonSize = archive.readUInt32LE(12);
    if (16 + jsonSize > archive.length || 8 + headerSize > archive.length) throw new Error("Truncated asar header");

    const index = JSON.parse(archive.subarray(16, 16 + jsonSize).toString("utf8"));
    const base = 8 + headerSize;
    const files = new Map<string, Buffer>();

    for (const [name, entry] of Object.entries<any>(index.files ?? {})) {
        if (entry.files) throw new Error(`Folders inside the loader aren't supported: ${name}`);
        const offset = base + Number(entry.offset);
        const end = offset + Number(entry.size);
        if (!Number.isFinite(end) || end > archive.length) throw new Error(`Truncated asar entry: ${name}`);
        files.set(name, Buffer.from(archive.subarray(offset, end)));
    }

    return files;
}

export function writeAsar(files: Map<string, Buffer>): Buffer {
    const index: Record<string, { size: number; offset: string; }> = {};
    let offset = 0;
    for (const [name, data] of files) {
        index[name] = { size: data.length, offset: String(offset) };
        offset += data.length;
    }

    const json = Buffer.from(JSON.stringify({ files: index }), "utf8");
    const payload = 4 + align4(json.length);
    const header = Buffer.alloc(16 + align4(json.length));
    header.writeUInt32LE(4, 0);
    header.writeUInt32LE(4 + payload, 4);
    header.writeUInt32LE(payload, 8);
    header.writeUInt32LE(json.length, 12);
    json.copy(header, 16);

    return Buffer.concat([header, ...files.values()]);
}
