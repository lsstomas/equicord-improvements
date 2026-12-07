# Automatic updates for Equicord and the bundle

A daily job on a server checks Equicord and GoLiveBypass for updates. An AI agent reviews each update against this bundle's changes, adapts the bundle when needed and publishes the result to this repository's `main`. Inside Discord, the ImprovementsUpdater plugin shows what's new on `main`. On the user's click it builds that version on the PC, switches Discord to it, and can go back.

## Problem

Every update today goes through an agent following `AGENTS.md` by hand. It clones Equicord, builds it with the bundle, runs the type check and the seven test suites, backs up the loader, closes Discord, injects and writes settings. Nothing says that an update exists, and nothing checks whether an upstream change breaks the bundle's changes.

An upstream update can break this bundle in three ways:

- **A changed API.** Equicord renames or moves something a plugin here uses, such as an author moving from `EquicordDevs` to `Devs`, or a new `Button` or `showToast` API. The type check or a suite fails.
- **A silent overwrite.** The bundle replaces three Equicord files: `voiceChannelLog`, `toastNotifications` and `_api/audioPlayer`. When Equicord fixes one of them, `install.mjs` copies this bundle's version over the fix, and no test fails.
- **A runtime or Windows-only break.** A patch stops matching Discord, or a GoLiveBypass change behaves differently under Windows PowerShell 5.1, the WireSock service or UAC. Linux tests can't run any of this.

Equicord's own updater can't stand in for this:

- It runs `git pull` and the build script in the build folder. A build here is a detached worktree with replaced tracked files, so a pull fails or overwrites them.
- It skips `pnpm install`, `install.mjs`, the type check and the tests.
- `install.mjs --enable` turns it off, but **Update Equicord** stays in the tray menu, because only a build made with `--disable-updater` hides it.

GoLiveBypass releases often: 2.0.13 to 2.0.21 took a month, and one of those releases fixed a Proton login that had stopped working. Its local copy is heavily modified, so every release needs a port, never a plain copy.

## Impact

- Updates reach `main` every day without the user asking an agent or reviewing anything.
- Every update, including one where all tests pass, is reviewed against the bundle's changes and the Windows environment before it reaches `main`.
- The user updates Discord with one click and a restart, and goes back with one click when something is wrong.
- A blocked update says why, in Discord, instead of failing silently.

## Solution

### Daily job on the server

- Once a day, the job fetches Equicord's `main` and GoLiveBypass's latest stable release. It compares them with the Equicord commit and the GoLiveBypass version this bundle is synced to. Beta releases are ignored.
- When nothing is new, it records the run and stops.
- When something is new, it prepares a candidate in its own worktree and branch: the bundle on the new Equicord commit and, for a new GoLiveBypass release, a 3-way merge of the release into the local copy.
- The AI agent then reviews the candidate. It does this always, even when every test passes and no replaced file changed:
  - it reads the upstream diff against the bundle's changes and the replaced files, and ports upstream fixes into the bundle's copies;
  - it resolves merge conflicts following the porting procedure;
  - it checks each change against the Windows checklist in the porting procedure;
  - it parses every PowerShell script that changed with the PowerShell parser, and runs the parts that don't need Windows;
  - it records what it found and changed, in plain words.
- The job runs the type check, the seven suites, `tools/check.mjs` and the build on the candidate.
- If everything passes, the job publishes the candidate to `main`. The commit message carries the agent's summary. The commit that changes the synced Equicord commit or GoLiveBypass version is the one the plugin will offer.
- If something still fails after the agent's attempt, `main` stays as it was. The job records the run as blocked, with the failed step and the agent's explanation.

### ImprovementsUpdater in Discord

- A new plugin, enabled with the rest of the bundle. Its settings page shows:
  - the running build: Equicord version and commit, bundle commit, GoLiveBypass sync version, and when it was built;
  - what's new on `main`: one line per commit since the running build, with the agent's summaries;
  - the last daily run: when it ran, and whether it published, found nothing or was blocked, with the reason;
  - the buttons **Check now**, **Update**, **Restart to apply** and **Go back to the previous build**.
- It checks on startup and every 12 hours while Discord is open. When `main` has something new, a Discord notification opens the settings page.
- **Update** builds `main` in the background with the steps of `AGENTS.md` and shows each step: fetch, install, apply bundle, type check, each suite, build. Discord stays usable.
- If a step fails on the PC, the page shows the step and the end of its output, keeps the log, and leaves Discord on the running build.
- When the build passes, the loader is switched to it and the page offers **Restart to apply**. A restart quits Discord completely and opens it again, because ActivityTracker and VoiceChannelLog have native code that a reload doesn't load. In a call, the button warns before restarting.
- After the restart, plugins that are new in the bundle are turned on. Options already set are kept, and Equicord's updater stays off.
- **Go back to the previous build** points the loader to the build that ran before and offers the restart.

## Decisions

| Decision | Why |
| -- | -- |
| This repository's `main` is the only handoff between the server and the PC | The PC never talks to the server. Whatever is on `main` has passed the job's checks |
| The bundle pins the Equicord commit it was validated on, and the plugin builds that commit, never Equicord's latest `main` | Equicord can move between the job's run and the user's click. Only the reviewed commit may reach Discord |
| The agent reviews every update, including clean ones | A silent overwrite and a Windows-only break pass every test. Only a review against the bundle's changes catches them |
| The agent's changes go to `main` without human review when the checks pass | The user takes responsibility for noticing problems in use. **Go back** and the agent's summaries in Discord are the safety net |
| A run that can't get the checks to pass leaves `main` untouched and records the reason | A half-adapted bundle must never become the version the plugin offers |
| The porting procedure and the Windows checklist live in this repository, and the agent follows them | The quality of a port can't depend on each day's prompt. The checklist lists the known traps: localized `sc query` output, UAC refusal exit code 1223, PowerShell 5.1 dropping `--` from native calls, Windows' path length limit, WireSock service ownership, and text kept in English |
| The agent is an agent CLI on the server, Gemini Neon through `agy` | It is already available on the server, and no AI credential is stored on GitHub |
| The server pushes with a deploy key that can only write to this repository | A personal key on the server would reach every repository the user owns |
| The run record is published apart from `main`, and the plugin reads it from there | A record committed on `main` every day would offer an "update" with nothing to build |
| The switch rewrites Discord's loader to point to the new build, the way Equicord re-patches a new Discord version | When Discord updates itself, Equicord writes the new loader with the real path of the running build. A fixed path, such as a `builds\current` link, would be bypassed after the first Discord update |
| The loader is rewritten in place, never renamed over, then read back and restored from a fresh copy if it doesn't match | With Discord open, Windows allows overwriting the loader but refuses renaming or replacing it. An overwrite isn't atomic, and a loader that points nowhere starts Discord without Equicord |
| Both loader forms are handled: an asar file and a folder with `index.js` | Equilotl writes the first, and Equicord's host re-patch writes the second |
| The PC build runs the same steps as `AGENTS.md`, with `--disable-updater` | The guide defines what makes a build safe to load. The flag hides Equicord's own updater, in the tray and in settings, which would break this build |
| The PC takes the bundle from a managed clone of this repository, inside the managed folder | No path on the user's machine, such as a WSL folder, is involved |
| pnpm runs at the exact version in Equicord's `packageManager`, installed once into the managed folder; Node and Git come from the system | `npm exec … -- pnpm` loses its arguments under Windows PowerShell 5.1. Discord's executable isn't a Node runtime |
| A build is named `<Equicord commit 8>-<bundle commit 8>` and carries a record of its commits, versions, date and check results. A build without a complete record is never loaded, and the next run removes it | The page and **Go back** read the record. Closing Discord mid-build leaves an unfinished folder |
| One update at a time on the PC, guarded by a lock in the managed folder | Two Discord windows or a second click must not build into the same folder |
| The active and the previous build are kept. Older ones are removed with long-path support, then `git worktree prune` runs | The previous build is the go-back target. pnpm's `node_modules` exceeds Windows' path limit |
| New plugins are turned on inside Discord after the restart, through Equicord's settings | `install.mjs --enable` writes `settings.json`, which a running Discord overwrites when it exits |
| The PC build starts on the user's click | It costs minutes of CPU and could land during a call or a game |

## Deliveries

1. Porting procedure and Windows checklist in the repository, for the agent and for people.
2. Pinned Equicord commit and GoLiveBypass sync version as data in the bundle. `install.mjs` and `AGENTS.md` build the pinned commit.
3. Daily job on the server: a timer, a lock, the candidate worktree, the agent's review, the checks, publishing to `main` with the deploy key, and the run record.
4. ImprovementsUpdater plugin: settings page, check and notification, background build, loader switch with read-back, restart, go back, cleanup.
5. `AGENTS.md` updated: ImprovementsUpdater as the normal way to update, the agent flow kept for a first install and for repairs, and `--disable-updater` on builds.
6. Tests for what doesn't need Windows: update detection, build records, unfinished-build cleanup, the loader rewrite in both forms, failure reporting, and the job's decisions on fake upstream states.

## Out of scope

- **Running Windows on the server:** the agent reviews Windows behavior and parses PowerShell, but WireSock, UAC and Discord itself only run on the PC. Breaks that only show there are caught in use and undone with **Go back**.
- **Human review of the agent's changes:** the user fixes problems by hand when they show up in use.
- **Linux and macOS in the plugin:** the user runs Windows. The plugin hides its update actions on other systems.
- **First install:** the first build with ImprovementsUpdater is installed through `AGENTS.md`.
- **Updating while Discord is closed, and Discord Canary or PTB:** the plugin switches the channel it runs in, when it runs.
- **GoLiveBypass beta releases:** only stable releases are ported.

## Definition of done

- [ ] With no upstream change, the daily run records "nothing new" and `main` doesn't change
- [ ] With a new Equicord commit and all checks green, the run still produces the agent's review, publishes to `main` with that summary, and pins the new commit
- [ ] With an upstream change to a file the bundle replaces, the published bundle's copy contains the upstream fix, and the summary says so
- [ ] With a new GoLiveBypass stable release, the published bundle carries the merged VPN changes, keeps the local changes listed in the procedure, and records the new sync version
- [ ] A changed PowerShell script that doesn't parse blocks the run
- [ ] A run whose checks still fail after the agent leaves `main` untouched, and Discord shows the run as blocked, with the reason
- [ ] The server can push to this repository and to no other
- [ ] With a new commit on `main`, a Discord notification appears within 12 hours of opening Discord, and the page lists the commits with the agent's summaries
- [ ] **Update** builds the pinned Equicord commit with the bundle, runs every step of `AGENTS.md`, shows each one, and Discord stays usable
- [ ] A failing step on the PC shows the step and its output, and Discord keeps loading the running build after a restart
- [ ] After a passing build, **Restart to apply** quits and reopens Discord on it, with ActivityTracker and VoiceChannelLog working; in a call it warns first
- [ ] A plugin added to the bundle is on after the restart, and options set before stay as they were
- [ ] **Go back to the previous build** returns to it after the restart
- [ ] Closing Discord during a build leaves the running build untouched, and the next update removes the unfinished folder
- [ ] A second **Update** while one runs is refused
- [ ] After an update only two builds remain, and `git worktree list` in `upstream` shows only those
- [ ] **Update Equicord** no longer appears in the tray or in Equicord's settings
- [ ] After Discord updates itself to a new `app-*` folder, Discord still loads the active build, and the next switch rewrites the loader in the new folder
