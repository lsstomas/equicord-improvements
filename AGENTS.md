# Installing equicord-improvements

How an AI agent installs these plugins for a user, or repairs an install. The run builds the Equicord commit pinned in `upstream.json` with this bundle, checks it, then swaps Discord's loader to it with a backup to fall back on.

**Updating is ImprovementsUpdater's job.** Once a build from this guide runs on Windows, the plugin's icon in Discord's top bar opens its window: it shows what's new upstream and on `main`, ports and updates on the user's click, and switches between the last three builds. Follow this guide for a first install, for a Discord that no longer loads Equicord or the plugin, and on Linux or macOS, where the plugin doesn't update.

## Rules

- Ask before closing Discord: it leaves any active call. One yes covers closing, injecting, writing settings and reopening for this run.
- `settings.json`, exports, logs and the `Equicord Logs` folder hold other people's IDs and activity. They stay on the user's machine and out of commits.
- Leave `autoRefreshProfiles` off unless the user asks. It sends automated requests to Discord.
- Discord's age verification and other safety checks stay as they are.

## Where things live

Windows paths; elsewhere, keep the same layout in a folder of the user's choice. ImprovementsUpdater uses the same layout, so a build from this guide is one it can update.

- **Managed folder**, `%LOCALAPPDATA%\EquicordImprovements`:
  - `bundle\` is a clone of `https://github.com/lsstomas/equicord-improvements.git`. The commands below run this repository from there.
  - `upstream\` is a shallow clone of `https://github.com/Equicord/Equicord.git`.
  - `builds\<Equicord 8>-<bundle 8>\` is a `git worktree` of `upstream` at the pinned commit, named after the Equicord and bundle commits. Discord loads the active build directly, so keep it. Its `improvements-build.json` records that every check passed; ImprovementsUpdater never loads a build without one.
  - `tools\pnpm-<version>\` holds pnpm at the version Equicord asks for.
  - `backups\<timestamp>\` holds the loader and settings saved before each injection.
  - `state.json` names the build Discord ran before the last switch. ImprovementsUpdater keeps up to three complete builds, and its **Builds** tab switches between them.
- **Discord**: `%LOCALAPPDATA%\Discord`, `DiscordCanary` or `DiscordPTB`. The newest `app-*` folder counts; its `resources` holds `app.asar` and, once injected, the original as `_app.asar`.
- **Equicord data**: `%APPDATA%\Equicord`, with `settings\settings.json`.

**Reading the loader.** `resources\app.asar` is either a folder holding `index.js`, or an asar file whose `index.js` follows a JSON index. The official installer, Equilotl, pads that index with `0` characters, so the bytes read `00require("…")`. Search for `require(` itself, not a word-bounded pattern. The path inside names the install:

- no `require(`: stock Discord;
- `…\equicord.asar`: Equicord installed with the `.exe`;
- `…\builds\<name>\dist\desktop` or `…\dist\desktop\patcher.js`: a build from this guide or ImprovementsUpdater.

## Steps

1. **Prerequisites.** Node.js 22.12 or newer and Git. On Windows, install what is missing with `winget install --id OpenJS.NodeJS.LTS --exact` and `winget install --id Git.Git --exact`. Done when `node -v` and `git --version` answer in the shell that runs the next steps.

2. **Detect.** For each installed Discord channel, read its current loader. Use the channel the user names; otherwise Stable, then Canary, then PTB. Done when you can tell the user which channel you will change and what it loads today.

3. **Build.** Discord stays untouched in this step. Paths are relative to the managed folder.
   1. Clone the bundle into `bundle` if it doesn't exist. Then `git -C bundle fetch origin main` and `git -C bundle checkout --detach --force origin/main`.
   2. Read the pinned commit: `node bundle\tools\upstream.mjs equicord.commit`. This bundle was validated on that commit only.
   3. Clone `upstream` with `--depth 1 --branch main` if it doesn't exist, then fetch the pinned commit in it: `git -C upstream fetch --depth 1 origin <commit>`.
   4. Add the build: `git -C upstream worktree add --detach builds\<commit 8>-<bundle 8> <commit>`, where `<bundle 8>` starts `git -C bundle rev-parse HEAD`.
   5. **pnpm** at the exact version in the build's `package.json` `packageManager`, the part before `+`. If `tools\pnpm-<version>\node_modules\pnpm\package.json` doesn't exist, run `npm install --prefix tools\pnpm-<version> --no-save pnpm@<version>`. That `package.json`'s `bin.pnpm` names the file to run: pnpm 12 ships `pnpm.exe`, which runs directly; a `.js`, `.cjs` or `.mjs` file runs with `node`. Call it directly, never through `npm exec … -- pnpm`: Windows PowerShell 5.1 drops the arguments after `--`.
   6. In the build, run in order:
      - `<pnpm> install --frozen-lockfile`;
      - `node ..\..\bundle\install.mjs .`;
      - `<pnpm> exec tsc --noEmit`;
      - `node scripts\<test>` for each `test*.mjs` in `bundle\tests`;
      - `<pnpm> build --disable-updater`. The flag removes Equicord's own updater, from the tray and from settings, which would replace this build.
   7. Record the build: `node bundle\tools\record.mjs builds\<name>`.

   Done when every command passes and `record.mjs` prints `Recorded`. A failure ends the run here: see **If something fails**.

4. **Back up.** Copy `resources\app.asar` and `resources\_app.asar` (each may be a file or a folder) and the Equicord `settings` folder into a new `backups\<timestamp>\`. Done when all three copies exist.

5. **Close Discord**, after the user's yes. On Windows, `Get-Process Discord | Stop-Process -Force` (`DiscordCanary` or `DiscordPTB` for those channels). Done when no process of that name is left; a running Discord rewrites `settings.json` when it exits.

6. **Inject.** From the build: `node scripts\runInstaller.mjs -- --install --location <Discord folder>`. It downloads and runs Equilotl. Then read the loader again. Done when it points to `<build>\dist\desktop` or its `patcher.js` and `_app.asar` exists. Otherwise put both files back from the backup, tell the user, and stop.

7. **Settings.** With Discord still closed:
   - an existing install: `node bundle\install.mjs --enable`. It turns the bundle on, ImprovementsUpdater included, keeps every option already set and turns off Equicord's updater.
   - a fresh install where the user wants the author's options: `node bundle\install.mjs --settings`.

   Done when `settings.json`'s modified time is now.

8. **Open Discord** and run **Verify** with the user.

9. **Clean up**, once the user confirms the new build works. Keep the active build and the two newest others with an `improvements-build.json`, so **Builds** can switch back. Remove every other folder in `builds\` with Node, which handles paths past Windows' limit: `node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" builds\<name>`. Then run `git -C upstream worktree prune`. Keep the newest backup.

On Linux and macOS, steps 3 to 8 are the same with that system's paths. `pnpm inject`, run from the build, starts the same installer interactively and finds Discord itself.

## Verify

- ImprovementsUpdater's icon appears in Discord's top bar. Its window shows the running Equicord and GoLiveBypass versions next to upstream and `main`, and **Check for updates** finishes in a few seconds.
- The tray menu has no **Update Equicord**, and Equicord's settings have no Updater tab.
- The radar icon appears in Discord's top bar and opens the ActivityTracker dashboard.
- VoiceChannelFinder highlights matching channels in a server's sidebar. **Empty** with **Hide non-matching voice channels** removes occupied voice channels.
- Mute, deafen and call join and leave sounds play normally.
- FakeControls adds one eye button beside the camera inside a call, built from Discord's own button, menu and icons. A fake screen share waits until Discord confirms it.
- GoLiveBypass's shield icon opens its panel, and **Run setup** is available in its **Advanced** tab. On Windows it recognizes the WireSock service on localized systems.
- ActivityTracker and VoiceChannelLog include native code: a full quit from the system tray loads them, a reload does not.

## If something fails

- **`tsc` or a test fails on the pinned commit:** check that the build really is at the commit `upstream.mjs` printed, and that `bundle` is at `origin/main`. The bundle passed every check there before it was pinned.
- **A patch stops matching after a Discord update:** upstream Equicord usually fixes its own plugins within days, and **Implement** ports them into the bundle. Run ImprovementsUpdater's **Check for updates** before changing a plugin here.
- **ImprovementsUpdater's Builds tab shows a build "installed by hand":** step 3.7 didn't run. Run it on the active build.
- **The injection does not point to the build:** check which `app-*` folder you read; a Discord update can add a newer one mid-run.
- **`git apply` fails on LastOnlineTracker:** the author's file is pinned to a commit, so check that the download in `install.mjs` succeeded.
- **Settings are not saving:** Discord was still running when they were written. Close it fully, rerun step 7 and check the time on `settings.json`.
- **WSL loses its network after GoLiveBypass first turns on:** installing the WireSock driver can reset WSL's mirrored network adapters. Have the user restart the computer.

## Moving to a newer upstream

`upstream.json` pins the Equicord commit and the GoLiveBypass release this bundle was validated on. The job in [server/](server/README.md) ports newer ones when ImprovementsUpdater's **Implement** starts it, following [docs/porting.md](docs/porting.md). Porting by hand follows the same procedure.
