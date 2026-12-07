# Porting upstream updates

How this bundle moves to a newer Equicord commit or a newer GoLiveBypass release. The daily job's agent follows it on every run, and a person follows it when porting by hand. A port ends in one commit on `main`: the bundle's adapted files, the new pins in [`upstream.json`](../upstream.json) and a commit message that is the port's record.

A **port** brings every upstream change that touches this bundle into it, and a **verdict** is the decision recorded for each such change: ported, already equivalent, or kept local with the reason. A port is done when every change has a verdict, the Windows checklist has been applied to every change that runs on Windows, and every gate passes.

## What the bundle owns

- **Equicord, pinned at `equicord.commit`.** The bundle compiles against Equicord's modules (`@api`, `@components`, `@equicordplugins`, `@main`, `@shared`, `@utils`, `@webpack`, mapped in Equicord's `tsconfig.json`) and replaces three of its paths outright: `src/equicordplugins/voiceChannelLog/`, `src/equicordplugins/toastNotifications/` and `src/equicordplugins/_api/audioPlayer.ts`. `install.mjs` copies the bundle's versions over upstream's, so an upstream fix to them is lost unless it is ported. No test catches that.
- **GoLiveBypass, pinned at `goLiveBypass.release`.** `src/userplugins/goLiveBypass/` is upstream's `goLiveBypass/` folder, heavily changed. [`UPSTREAM.md`](../src/userplugins/goLiveBypass/UPSTREAM.md) lists the local changes. Each upstream file's merge base is `goLiveBypass.release`, unless `goLiveBypass.olderMergeBases` lists it under an older tag; `node tools/upstream.mjs goLiveBypass.olderMergeBases` prints the list. Upstream's `docs/` and `bin/` stay out: `install.mjs` downloads the Windows helper from `goLiveBypass.protonHelper`.
- ActivityTracker, FakeDeafen, LastOnlineTracker and VoiceFakeDetector also came from other projects. A port leaves them as they are.

Pre-releases, such as `v2.0.22-beta-5`, are never ported.

## Equicord

Run these in an Equicord clone that has both the pinned commit (`old`) and the new one (`new`).

1. **Replaced files.** `git diff old new -- src/equicordplugins/voiceChannelLog src/equicordplugins/toastNotifications src/equicordplugins/_api/audioPlayer.ts`. For each hunk, apply the same change to the bundle's copy under `src/equicordplugins/`, or record why it is already equivalent there or doesn't apply. A fix to code the bundle rewrote is ported into the rewritten code, keeping the bundle's behavior. Done when every hunk has a verdict.
2. **Modules the bundle uses.** List the modules the bundle imports with `grep -rhoE 'from "@(api|components|equicordplugins|main|shared|utils|webpack)[^"]*"' src | sort -u`, and read `git diff old new` for each one that changed. Look for renamed or removed exports, changed signatures and changed behavior. The type check finds the first two. Only reading finds the third, such as a setting default that changed or an author moving from `EquicordDevs` to `Devs`. Done when every changed module the bundle imports has a verdict.
3. **Plugins next to the bundle's.** Read `git diff --stat old new -- src/plugins src/equicordplugins` for upstream plugins that patch the same Discord modules as the bundle's plugins, such as voice, calls, the channel list, toasts and audio. Two patches matching the same code break each other at runtime only. Done when each overlap has a verdict.
4. **Pins.** Set `equicord.commit` to `new` and `equicord.version` to `version` in `new`'s `package.json`.

## GoLiveBypass

Run these in a GoLiveBypass clone with tags. `new` is the newest stable release tag.

1. **Merge.** For each file in upstream's `goLiveBypass/` at `new`, except `docs/` and `bin/`:
   - It exists in the bundle: run a 3-way merge with `git merge-file -p <bundle file> <file at its merge base> <file at new>`, and resolve each conflict with the rules in **Keep local** below.
   - It is new upstream: add it when an upstream file the bundle merges imports it; otherwise record why it stays out.
   - It was removed upstream: remove it from the bundle when no bundle file imports it.

   Done when every file has merged without conflict markers, and every conflict and every upstream change that the merge dropped has a verdict.
2. **Text that the code reads back.** After translating messages (see **Keep local**), search the merged code for regexes and `includes` that match message text, and make them match the English text. In the 2.0.21 port, upstream's retry looked for `Timeout ao baixar`, which never matched the translated `Timed out downloading`. Done when every changed message has been searched for.
3. **Helper.** Set `goLiveBypass.protonHelper.url` to the new release's `proton-confgen-*-win-x64.exe` asset and `sha256` to its digest from `gh release view <new> -R bezumiya/GoLiveBypass --json assets`. Download the file and compare its SHA-256 with that digest.
4. **Pins.** Set `goLiveBypass.release` to `new`. Remove every merged file from `olderMergeBases`. A file left on an older base stays listed, and `UPSTREAM.md` says why.
5. **Local revision.** Raise `version` in the bundle's `manifest.json` (`2.0.13-improvements.2` becomes `2.0.13-improvements.3`). Add the release to `UPSTREAM.md`'s first paragraph, and add a paragraph for the new local revision to the GoLiveBypass section of `README.md` that says in user terms what changed.

### Keep local

These local changes hold through every merge. When upstream changes the same code, combine both versions so that the local behavior stays and upstream's fix comes along. Take upstream's version only when it already does what the local change does.

- **Windows service state** is read by `parseScServiceState`, from state codes, never from English labels, and the service configuration comes from CIM.
- **Interface text is in English.** Translate every new upstream message that reaches the user. Errors written by the desktop process stay in Portuguese.
- **WireSock's config** writes `AllowedApps` inside `[Peer]`, the only section WireSock reads it from, together with the local `AllowedIPs` filter that sends only Discord's gateway and media through the tunnel.
- **The Go Live switch** (`go-live.ts`, `gateway-watch.ts`) replaces the always-on tunnel on Windows: the gateway waits for the tunnel, a dead route is replaced, and the normal network is the fallback.
- **The control panel** (`control-panel.tsx`, `control-panel.css`) in the top bar, its tabs, and the shortcuts to reopen setup.
- **WireSock service permissions:** the user's account starts and stops the service after the first activation, so Go Live asks for elevation once.
- **`Update.exe` stays outside the tunnel.**
- **Startup probing:** up to eight probes per new route, a grace period before stopping the service, and the probe diagnostics in the local log.
- **Auto-update stays off by default**, because an update would replace this copy.
- **Equicord's current APIs**, such as `Button` and `showToast`, in place of the ones upstream uses.

## Windows checklist

Apply each item to every changed hunk that runs on Windows: PowerShell scripts, `sc`, `netsh` and other native calls, paths, the WireSock service and elevation. Linux tests run none of this, so the checklist is what catches a Windows-only break.

- **Localized output.** `sc query`, `netsh` and other tools print labels in the system's language. Parse codes and numbers, never English words.
- **UAC refusal.** An elevated start that the user refuses exits with 1223 (`ERROR_CANCELLED`). It means "the user said no", not a failure to retry.
- **Windows PowerShell 5.1** is the shell, never PowerShell 7:
  - `&&`, `||`, the ternary `? :`, `??` and `?.` don't parse;
  - native calls lose a bare `--` and the arguments after it, as `npm exec … -- pnpm` does;
  - `Move-Item -Force` doesn't overwrite a file, and `[IO.File]::Replace` with a `$null` backup fails with "path is not of a legal form".
- **Path length.** Paths past 260 characters fail in Windows tools and in `git worktree remove` ("Filename too long"). Node's `fs` handles long paths.
- **Files held open.** A running Discord keeps its files open: overwriting in place works, and renaming or replacing them fails.
- **WireSock service ownership.** The bundle installs the service once with elevation and then lets the user's account control it. Only processes the bundle started get stopped, and only after the service stops gracefully.

Every PowerShell script that changed must parse. The scripts are built as strings in TypeScript, such as `script` in `vpn-windows.ts`. Write each one out with sample values for its variables and parse it with `[System.Management.Automation.Language.Parser]::ParseInput`. Parsing under `pwsh` accepts PowerShell 7 syntax, so also check the 5.1 items above by reading the script. Run the parts that don't need Windows, such as string building and output parsing, with sample output. Done when every changed script parses, and a script that doesn't parse stops the port.

## Gates

In an Equicord worktree at the pinned commit, after `pnpm install --frozen-lockfile` and `node <bundle>/install.mjs <worktree>`:

- `pnpm exec tsc --noEmit`;
- `node scripts/<test>` for each of the seven suites listed in `AGENTS.md`, step 3;
- `pnpm build`.

In the bundle: `node tools/check.mjs`, `node tools/upstream.test.mjs`, `node tools/settings.test.mjs` and `node tools/privacy.test.mjs`. A gate that fails gets a fix and another full run. When it still fails, the port stops, and `main` stays as it was.

## Record

The commit message is the port's record, and Discord shows it to the user. Write it in plain words, for someone who uses the plugins and doesn't read the code:

```
port: Equicord 1.15.21.0 (1a2b3c4d), GoLiveBypass v2.0.22

What changed upstream, in one or two sentences per area that matters to the user.

Ported:
- each fix brought into the bundle's copies, and why it matters

Kept local:
- each upstream change not taken, and why

Windows: what the checklist found, or "no change runs on Windows".
Checks: type check, 7 suites, build, privacy and pins passed.
```

The subject names only the upstreams that moved. A section with nothing to report says so in one line instead of disappearing, so the reader can tell "nothing" from "not checked".
