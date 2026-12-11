Based on https://github.com/bezumiya/GoLiveBypass (GPL-3.0). `goLiveBypass` in [`upstream.json`](../../../upstream.json) records the release each file was last merged from: v2.0.22 across all upstream files. `control-panel.*`, `gateway-watch.ts` and `go-live.ts` exist only here. Upstream's `stream-tunnel.ts` (Automatic Stream Tunnel) is omitted because `go-live.ts` replaces it on Windows.

`bin/win32-x64/proton-confgen.exe` isn't stored here. `install.mjs` downloads it from the release in `upstream.json` and checks its SHA-256.

Local changes:
- Local revision `2.0.13-improvements.3` merges all upstream GoLiveBypass files to v2.0.22: hardens the WireSock service profile in an administrator-only `%ProgramData%\GoLiveBypass` copy with SHA-256 tracking, strips `PreUp`/`PostUp`/`PreDown`/`PostDown`/`SaveConfig` directives, rejects user-writable SDK folders, checks for conflicting WireSock instances before/after service start, detects UAC refusal (1223) across Windows locales, moves WireSock commands off Discord's main thread, fixes PowerShell quote escaping and command-line length limits, removes the ProgramData profile copy on Proton sign-out, adds `APP_VERSION_UNSUPPORTED` (5003) and `protonExcludeFreeMexico` handling, warns when the renderer runs on an older main-process build, improves bug-report summaries/environment snapshots, and brings in Linux/Flatpak relaunch and IPv6-disabled kernel fixes. Keeps the local Go Live switch (`go-live.ts`, `gateway-watch.ts`), top-bar control panel, localized `sc` parsing, and persistent user start/stop service permissions instead of upstream's Automatic Stream Tunnel (`stream-tunnel.ts`).
- Local revision `2.0.13-improvements.2` takes from v2.0.21 the Proton helper that Proton accepts again (the v2.0.13 helper is refused with error 5003 since 19/11/2026), keeps the saved session when Proton refuses the app version, requires WireSock 3.8.2.1 (fixes attachments that load and vanish on routes that fragment packets, falling back to the installed 3.4.8.1 if the upgrade fails), retries the WireSock download on transient errors and writes `AllowedApps` inside `[Peer]`, the only section WireSock reads it from.
- Local revision `2.0.13-improvements.1` adds service detection independent of Windows display language, a grace period for service shutdown, longer startup probing, probe diagnostics and shortcuts to reopen setup.
- Adds a control panel with a status icon in Discord's top bar.
- Shows the bypass state, a single main button and a status check.
- Moves routes, account and advanced options into tabs, and leaves a shortcut in the plugin settings.
- Translates the interface to English. Errors from the desktop process stay in Portuguese.
- Warns that Optimize turns the bypass off during the test.
- Replaces the always-on tunnel on Windows with a Go Live switch (`go-live.ts`). While it's on, only Discord's gateway and media use the tunnel, through an IP filter. It holds the gateway until the tunnel is up, replaces a dead route by itself, and falls back to the normal network if none responds.
- Lets your account start and stop the WireSock service after the first activation, so Go Live doesn't ask for permission each time.
- Leaves `Update.exe` outside the tunnel.
- Updates to the current Equicord `Button` and `showToast` APIs.
- Turns auto-update off by default, because an update would replace these changes.
