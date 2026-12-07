# Installing equicord-improvements

How an AI agent installs or updates these plugins for a user. A fresh install and an update are the same run: build the Equicord commit pinned in `upstream.json` with this bundle, check it, then swap Discord's loader to it with a backup to fall back on.

## Rules

- Ask before closing Discord: it leaves any active call. One yes covers closing, injecting, writing settings and reopening for this run.
- `settings.json`, exports, logs and the `Equicord Logs` folder hold other people's IDs and activity. They stay on the user's machine and out of commits.
- Leave `autoRefreshProfiles` off unless the user asks. It sends automated requests to Discord.
- Discord's age verification and other safety checks stay as they are.

## Where things live

Windows paths; elsewhere, keep the same layout in a folder of the user's choice.

- **Managed folder**, `%LOCALAPPDATA%\EquicordImprovements`:
  - `upstream\` is a shallow clone of `https://github.com/Equicord/Equicord.git`.
  - `builds\<upstream 8>-<bundle 8>\` is a `git worktree` of `upstream` at the built commit, named after the Equicord and equicord-improvements commits. Discord loads the active build directly, so keep it.
  - `backups\<timestamp>\` holds the loader and settings saved before each injection.
- **Discord**: `%LOCALAPPDATA%\Discord`, `DiscordCanary` or `DiscordPTB`. The newest `app-*` folder counts; its `resources` holds `app.asar` and, once injected, the original as `_app.asar`.
- **Equicord data**: `%APPDATA%\Equicord`, with `settings\settings.json`.

**Reading the loader.** `resources\app.asar` is either a folder holding `index.js`, or an asar file whose `index.js` follows a JSON index. The official installer, Equilotl, pads that index with `0` characters, so the bytes read `00require("…")`. Search for `require(` itself, not a word-bounded pattern. The path inside names the install:

- no `require(`: stock Discord;
- `…\equicord.asar`: Equicord installed with the `.exe`;
- `…\dist\desktop` or `…\dist\desktop\patcher.js`: a source build, like these builds.

## Steps

1. **Prerequisites.** Node.js 22.12 or newer and Git. On Windows, install what is missing with `winget install --id OpenJS.NodeJS.LTS --exact` and `winget install --id Git.Git --exact`. Done when `node -v` and `git --version` answer in the shell that runs the next steps.

2. **Detect.** For each installed Discord channel, read its current loader. Use the channel the user names; otherwise Stable, then Canary, then PTB. Done when you can tell the user which channel you will change and what it loads today.

3. **Build.** Discord stays untouched in this step.
   1. Read the pinned commit: `node <this repository>\tools\upstream.mjs equicord.commit`. This bundle was validated on that commit only.
   2. Clone `upstream` with `--depth 1 --branch main` if it doesn't exist, then fetch the pinned commit in it: `git fetch --depth 1 origin <commit>`.
   3. Add the build: `git -C upstream worktree add --detach builds\<commit 8>-<bundle 8> <commit>`.
   4. Run pnpm at the exact version in the build's `package.json` `packageManager`: `npm exec --yes --package=pnpm@<version> -- pnpm <command>`.
   5. In the build, run in order:
      - `pnpm install --frozen-lockfile`;
      - `node <this repository>\install.mjs <build>`;
      - `pnpm exec tsc --noEmit`;
      - `node scripts\<test>` for each of `testVoiceChannelHistory.mjs`, `testUserplugins.mjs`, `testActivityTracker.mjs`, `testToastVoiceTracking.mjs`, `testGoLive.mjs`, `testDiscordCompatibility.mjs` and `testFakeControls.mjs`;
      - `pnpm build`.

   Done when every command passes and `dist\desktop` holds `patcher.js`, `renderer.js`, `preload.js` and `package.json`. A failure ends the run here: see **If something fails**.

4. **Back up.** Copy `resources\app.asar` and `resources\_app.asar` (each may be a file or a folder) and the Equicord `settings` folder into a new `backups\<timestamp>\`. Done when all three copies exist.

5. **Close Discord**, after the user's yes. On Windows, `Get-Process Discord | Stop-Process -Force` (`DiscordCanary` or `DiscordPTB` for those channels). Done when no process of that name is left; a running Discord rewrites `settings.json` when it exits.

6. **Inject.** From the build: `node scripts\runInstaller.mjs -- --install --location <Discord folder>`. It downloads and runs Equilotl. Then read the loader again. Done when it points to `<build>\dist\desktop` or its `patcher.js` and `_app.asar` exists. Otherwise put both files back from the backup, tell the user, and stop.

7. **Settings.** With Discord still closed:
   - an existing install: `node <this repository>\install.mjs --enable`. It turns the bundle on, keeps every option already set and turns off Equicord's updater, which would replace this build.
   - a fresh install where the user wants the author's options: `node <this repository>\install.mjs --settings`.

   Done when `settings.json`'s modified time is now.

8. **Open Discord** and run **Verify** with the user.

9. **Clean up**, once the user confirms the new build works. Remove each older build with `git -C upstream worktree remove --force builds\<name>`. Keep the active build and the newest backup.

On Linux and macOS, steps 3 to 8 are the same with that system's paths. `pnpm inject`, run from the build, starts the same installer interactively and finds Discord itself.

## Verify

- The radar icon appears in Discord's top bar and opens the ActivityTracker dashboard.
- VoiceChannelFinder highlights matching channels in a server's sidebar. **Empty** with **Hide non-matching voice channels** removes occupied voice channels.
- Mute, deafen and call join and leave sounds play normally.
- FakeControls adds one eye button beside the camera inside a call, built from Discord's own button, menu and icons. A fake screen share waits until Discord confirms it.
- GoLiveBypass's shield icon opens its panel, and **Run setup** is available in its **Advanced** tab. On Windows it recognizes the WireSock service on localized systems.
- ActivityTracker and VoiceChannelLog include native code: a full quit from the system tray loads them, a reload does not.

## If something fails

- **`tsc` or a test fails on the pinned commit:** check that the build really is at the commit `upstream.mjs` printed. The bundle passed every check there before it was pinned.
- **A patch stops matching after a Discord update:** upstream Equicord usually fixes its own plugins within days, and the bundle moves to a newer Equicord only through a port. Follow [docs/porting.md](docs/porting.md) before changing a plugin here.
- **`'pnpm' is not recognized` on Windows:** `cmd.exe` stops resolving commands once `PATH` passes 8191 characters, and `npm exec` adds its own folders on top. Remove duplicate `PATH` entries in the session and rerun.
- **The injection does not point to the build:** check which `app-*` folder you read; a Discord update can add a newer one mid-run.
- **`git apply` fails on LastOnlineTracker:** the author's file is pinned to a commit, so check that the download in `install.mjs` succeeded.
- **Removing an old build fails with `Filename too long`:** pnpm's `node_modules` exceeds Windows' path limit. Delete what remains from WSL or another shell with long path support.
- **Settings are not saving:** Discord was still running when they were written. Close it fully, rerun step 7 and check the time on `settings.json`.
- **WSL loses its network after GoLiveBypass first turns on:** installing the WireSock driver can reset WSL's mirrored network adapters. Have the user restart the computer.

## Moving to a newer upstream

`upstream.json` pins the Equicord commit and the GoLiveBypass release this bundle was validated on. Porting to newer ones follows [docs/porting.md](docs/porting.md), which updates the pins.
