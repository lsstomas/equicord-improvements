/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { HeaderBarButton } from "@api/HeaderBar";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";

import { iconFor, IconIdle, TONE_LABEL } from "./icons";
import { settings } from "./settings";
import { check, init, stopPolling, toneOf, useUpdaterState } from "./store";
import { openUpdates } from "./UpdatesModal";

const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;
const FIRST_CHECK_AFTER_MS = 30 * 1000;
const logger = new Logger("ImprovementsUpdater");

let timers: ReturnType<typeof setTimeout>[] = [];

function UpdatesButton() {
    const state = useUpdaterState();
    const tone = toneOf(state);
    return <HeaderBarButton onClick={openUpdates} tooltip={`Updates: ${TONE_LABEL[tone]}`} aria-label={`Updates, ${TONE_LABEL[tone]}`} icon={iconFor(tone)} />;
}

async function checkInBackground() {
    try {
        await check();
    } catch (error) {
        logger.warn("Check failed:", error);
    }
}

export default definePlugin({
    name: "ImprovementsUpdater",
    description: "An icon in the top bar for Equicord Improvements updates: see what's new upstream and on your main, port it on your VPS, build it here and switch between your last builds.",
    authors: [{ name: "Luis", id: 0n }],
    tags: ["Utility"],
    enabledByDefault: true,
    settings,
    dependencies: ["HeaderBarAPI"],
    headerBarButton: {
        icon: IconIdle,
        render: UpdatesButton
    },
    toolboxActions: {
        "Open updates": openUpdates
    },

    start() {
        void init().catch(error => logger.warn("Status failed:", error));
        timers = [
            setTimeout(checkInBackground, FIRST_CHECK_AFTER_MS),
            setInterval(checkInBackground, CHECK_EVERY_MS)
        ];
    },

    stop() {
        timers.forEach(clearTimeout);
        timers = [];
        stopPolling();
    }
});
