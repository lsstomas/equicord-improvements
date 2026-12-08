/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    vpsHost: {
        type: OptionType.STRING,
        description: "The SSH host that runs the port job (a Host in %USERPROFILE%\\.ssh\\config). Implement starts the job there.",
        default: "luis-vps"
    }
});
