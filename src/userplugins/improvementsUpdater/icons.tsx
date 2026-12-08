/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Tone } from "./store";

export const TONE_LABEL: Record<Tone, string> = {
    idle: "up to date",
    pending: "update available",
    busy: "working",
    alert: "needs attention"
};

function UpdatesIcon({ tone, size = 24 }: { tone: Tone; size?: number; }) {
    return (
        <svg className={`vc-iu-icon vc-iu-icon-${tone}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M20 12a8 8 0 0 1-13.7 5.6M4 12A8 8 0 0 1 17.7 6.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path d="M18 2.5v4h-4M6 21.5v-4h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            {(tone === "pending" || tone === "alert") && <circle className="vc-iu-icon-dot" cx="19.5" cy="4.5" r="3.6" />}
        </svg>
    );
}

type IconProps = { width?: number; height?: number; };
export const IconIdle = (props: IconProps) => <UpdatesIcon tone="idle" size={props.width} />;
export const IconPending = (props: IconProps) => <UpdatesIcon tone="pending" size={props.width} />;
export const IconBusy = (props: IconProps) => <UpdatesIcon tone="busy" size={props.width} />;
export const IconAlert = (props: IconProps) => <UpdatesIcon tone="alert" size={props.width} />;

export const iconFor = (tone: Tone) => ({ idle: IconIdle, pending: IconPending, busy: IconBusy, alert: IconAlert })[tone];
