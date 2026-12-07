/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { openPluginModal } from "@components/settings/tabs/plugins/PluginModal";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";

import { CheckState, Native, UpdaterPage } from "./UpdaterPage";

const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;
const FIRST_CHECK_AFTER_MS = 30 * 1000;
const logger = new Logger("ImprovementsUpdater");

let lastCheck: CheckState | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];

const settings = definePluginSettings({
    page: {
        type: OptionType.COMPONENT,
        component: () => <UpdaterPage initialCheck={lastCheck} onChecked={check => { lastCheck = check; }} />
    },
    notifiedCommit: {
        type: OptionType.STRING,
        description: "The main commit the last notification was about",
        default: "",
        hidden: true
    },
    notifiedRun: {
        type: OptionType.STRING,
        description: "The blocked daily run the last notification was about",
        default: "",
        hidden: true
    }
});

const openPage = () => openPluginModal(plugin);

async function checkInBackground() {
    if (!await Native.supported()) return;

    const result = await Native.check();
    if (!result.ok) return logger.warn("Check failed:", result.error);
    lastCheck = result.value;

    const { commits, mainCommit, lastRun } = result.value;
    if (commits.length && settings.store.notifiedCommit !== mainCommit) {
        settings.store.notifiedCommit = mainCommit;
        showNotification({
            title: "Equicord Improvements: update available",
            body: commits.length === 1 ? commits[0].subject : `${commits.length} changes on main. Click to see them and update.`,
            onClick: openPage
        });
    }

    if (lastRun?.outcome === "blocked" && settings.store.notifiedRun !== lastRun.ranAt) {
        settings.store.notifiedRun = lastRun.ranAt;
        showNotification({
            title: "Equicord Improvements: daily update blocked",
            body: lastRun.step ? `Stopped at "${lastRun.step}". Click for the reason.` : "Click for the reason.",
            onClick: openPage
        });
    }
}

const plugin = definePlugin({
    name: "ImprovementsUpdater",
    description: "Shows what's new in Equicord Improvements, builds it on your PC on your click, switches Discord to it and goes back if something is wrong.",
    authors: [{ name: "Luis", id: 0n }],
    tags: ["Utility"],
    enabledByDefault: true,
    settings,

    start() {
        timers = [
            setTimeout(checkInBackground, FIRST_CHECK_AFTER_MS),
            setInterval(checkInBackground, CHECK_EVERY_MS)
        ];
    },

    stop() {
        timers.forEach(clearTimeout);
        timers = [];
    }
});

export default plugin;
