# equicord-improvements

My custom plugins and settings for [Equicord](https://github.com/Equicord/Equicord), ready to drop into any Equicord source.

[`upstream.json`](upstream.json) pins the Equicord commit and the GoLiveBypass release this bundle was validated on, and the install guide builds that commit. [docs/porting.md](docs/porting.md) is how the bundle moves to newer ones.

## Plugins

| Plugin | Origin | What it does |
|---|---|---|
| **ActivityTracker** | Rewritten from [Discord-Activity-Tracker](https://github.com/elioflex/Discord-Activity-Tracker) | Dashboard with voice, messages, reactions, status, profile history and closest contacts for the people you choose |
| **VoiceChannelLog** | [Equicord](https://github.com/Equicord/Equicord), modified | Saved history of the calls you were in, with filters, search and export |
| **VoiceChannelFinder** | Original | Filters the server's voice channel list by person, occupancy and join access, with highlighting and an option to hide other voice channels |
| **ToastNotifications** | [Equicord](https://github.com/Equicord/Equicord), modified | Adds a toast when someone on your list joins a call |
| **FakeDeafen** | [fakedeafen](https://github.com/itskonv1/fakedeafen), modified | Shows you as muted and deafened while you keep hearing |
| **GoLiveBypass** | [GoLiveBypass](https://github.com/bezumiya/GoLiveBypass), modified | Brings back Go Live and camera in Brazil through a WireGuard tunnel for Discord's gateway and media only, with a control panel in the top bar |
| **FakeMedia** | Original | Shows a camera or screen share without sending anything |
| **FakeControls** | Original | One button next to the camera inside a call for Fake Mute, Fake Deafen, Fake Camera and Fake Screen Share, using Discord's own button, menu and icons |
| **VoiceFakeDetector** | [Endcord](https://github.com/Endcord/Endcord), adapted | Marks people shown as muted who are still sending audio |
| **ClientModDetector** | Original | Marks people who left visible traces of a modified client |
| **LastMessageDate** | Original | Finds someone's last message in a server, only when you click |
| **ImprovementsUpdater** | Original | An icon in the top bar opens a window that compares Equicord and GoLiveBypass upstream, this repository's `main` and your PC. **Implement** ports upstream on your server, **Update** builds `main` on your PC, and **Builds** switches between the last three builds. Windows only |
| **LastOnlineTracker** | [LastOnlineTracker](https://github.com/k1ng0p/LastOnlineTracker), modified | Shows when someone went offline, including on their profile |

## Install

### With an AI agent

Give your agent this:

> Follow AGENTS.md in https://github.com/lsstomas/equicord-improvements to install these plugins.

[AGENTS.md](AGENTS.md) is the full guide, for installing and for repairing an install. The agent builds the Equicord commit pinned in `upstream.json` with this bundle, runs the type check and every regression suite, and changes Discord only if everything passes. Before injecting, it backs up Discord's loader and your Equicord settings, and it restores them if the injection doesn't confirm. Closing Discord ends any call, so the agent asks first. Your existing themes, plugin data and options are kept.

On Windows, builds and backups live in `%LOCALAPPDATA%\EquicordImprovements`. Discord loads the active build from there, so keep that folder.

### Updating

On Windows, **ImprovementsUpdater** adds an icon to Discord's top bar, beside GoLiveBypass's shield. A dot means there's something to do. Its window has a tab for Equicord and one for GoLiveBypass, each with three versions: upstream, this repository's `main` and the build you run.

- **Check for updates** asks GitHub directly, in a second or two.
- **Implement** appears when upstream has something `main` doesn't. It starts the port job on your server over SSH ([server/](server/README.md)): an AI agent adapts the bundle, every check runs, and the result is published to `main`. The window follows each phase.
- **Update** appears when `main` has something your build doesn't. It builds the new version in the background, and **Restart Discord** switches to it.
- **Builds** keeps your last three builds, so you can switch back to any of them.

Equicord's own updater is built out, because it would replace these builds.

### Manual installation

You need an [Equicord source install](https://github.com/Equicord/Equicord) at the commit in `upstream.json`, Node.js 22.12 or newer, pnpm and Git. `install.mjs` warns when the source is at another commit.

```sh
git clone https://github.com/lsstomas/equicord-improvements
node equicord-improvements/install.mjs path/to/Equicord
```

Then, inside the Equicord folder:

```sh
pnpm build
pnpm inject
```

Quit Discord completely from the system tray, then turn the bundle on:

```sh
node equicord-improvements/install.mjs --enable
```

`--enable` turns this bundle's plugins on and keeps every option you already set. `--settings` instead copies all my plugin options, for a fresh install that should match mine. Both write `settings.json`, which Discord overwrites when it exits, so run them with Discord closed. Open Discord again afterwards.

## GoLiveBypass

GoLiveBypass runs on Windows x64 and Linux x64, and needs a ProtonVPN account or your own WireGuard `.conf` file. Open it from the shield icon in Discord's top bar.

- Press **Go Live** once and it stays on every time Discord opens. The first time, Discord reloads once if your session is blocked, and Windows asks for permission to install WireSock.
- **Turn off** stops the tunnel without restarting Discord. A stream you open after turning it back on goes through the tunnel again.
- Only Discord's gateway and media use the tunnel. Its API, your browser and other apps stay on your normal network.
- While it's on, calls go through the route, so voice has more latency.
- If a route stops responding, or Discord's connection stays down for 15 seconds, it restarts that route and then tries others. If none responds, Discord stays on your normal network and the panel says so.
- Closing Discord doesn't wait for the tunnel: it's asked to stop and the window closes right away.
- The camera and screen buttons stay unlocked with Go Live on or off, as long as the plugin is on.
- Optimize tests routes through the tunnel, so avoid it during a call.
- On Windows with WSL's mirrored networking, installing the WireSock driver can cut WSL's network until you restart.

Auto-update stays off, because an update would replace the control panel.

Local revision `2.0.13-improvements.1` reads Windows service state without relying on English field labels and uses CIM for the service configuration. It waits for a graceful service stop before trying to terminate remaining owned processes. New routes get up to eight startup probes, and probe failures include HTTP status, country or a network error in the local log. The dedicated probe session closes old connections after a tunnel starts.

Local revision `2.0.13-improvements.2` brings the VPN layer up to upstream 2.0.21: the Proton helper that Proton still accepts, WireSock 3.8.2.1 (attachments no longer vanish on routes that fragment packets) and retries on a failed WireSock download. The first Go Live after updating replaces WireSock, so Windows asks for permission once.

Local revision `2.0.13-improvements.3` merges all upstream GoLiveBypass files to 2.0.22 while keeping the Go Live switch and top-bar panel. On Windows, the WireSock service now reads a protected profile copy in `%ProgramData%\GoLiveBypass` (cleaned up on Proton sign-out), rejects user-writable SDK installs and WireGuard hook directives, handles UAC cancellations and typographic apostrophes in paths cleanly, and runs WireSock checks off Discord's main thread. It also warns if Discord was reloaded without a full restart, adds the option to avoid free Mexico routes, and brings in upstream's Linux and Flatpak fixes. The first Go Live after updating migrates the service profile to ProgramData, so Windows asks for permission once.

To reopen setup after **Set up later**, use **Run setup** in the plugin settings, the toolbox or the panel's **Advanced** tab.

## Recent compatibility fixes

- VoiceChannelFinder works alongside Dragify. Participant searches highlight the exact channel, and **Empty** with **Hide non-matching voice channels** hides occupied voice channels.
- AudioPlayerAPI preserves Discord's native sound arguments. This fixes mute, deafen and call join/leave sounds failing with a non-finite volume error.

## Layout

```
src/        Mirrors Equicord's src folder, so it can be copied straight over
patches/    The change to LastOnlineTracker
settings/   My plugin options, without personal data
tests/      Tests, which run from Equicord's scripts folder
tools/      Maintainer tools for syncing, privacy checks, pins and build records
server/     The job that ports upstream updates, started by Implement
docs/       Porting procedure and the spec for automatic updates
upstream.json  The Equicord commit and GoLiveBypass release this bundle was validated on
install.mjs Installs everything into an Equicord source, and turns the bundle on
AGENTS.md   Install and update guide for AI agents
```

`ActivityTracker` depends on files in `voiceChannelLog`. `FakeControls` depends on `FakeMedia` and `FakeDeafen`, so install them together. `install.mjs` does this for you.

Fake modes are controlled from the eye button next to the camera inside a call. It opens a Discord menu with a checkbox and an icon for each mode, and the button stays highlighted while any mode is on. Errors show under the mode in the menu. Screen share shows "Waiting for Discord" until Discord confirms it, and can be cancelled while waiting. Fake Deafen first mutes the real microphone; you can then control it normally. The old microphone, deafen and camera menu entries have been removed.

`src/equicordplugins` replaces ToastNotifications, VoiceChannelLog and AudioPlayerAPI. A port to a newer Equicord brings upstream's fixes to these files into the copies here, following [docs/porting.md](docs/porting.md).

`LastOnlineTracker` has no license file, so only my change is stored here. The installer downloads the author's original and applies the patch.

GoLiveBypass's Proton helper is a 14 MB prebuilt file, so it isn't stored here either. On Windows, the installer downloads it from the author's release and checks its SHA-256.

## Privacy

Everything these plugins record stays on your device. `settings/settings.public.json` goes through an allowlist that only keeps on and off values and small numbers, so IDs, names and links stay out. Logs, saved images and full backups are never committed.

## Updating this repository

Edit the plugins here, in `src/`. `install.mjs` copies them into a build.

If you edited a plugin inside a build instead, bring it back with `sync.mjs`, which also regenerates the filtered settings and stops if it finds anything personal:

```sh
EQUICORD_SOURCE=path/to/build node tools/sync.mjs
git config core.hooksPath .githooks
```

The hook repeats the privacy check before every push and checks `upstream.json`. `node tools/settings.test.mjs`, `node tools/privacy.test.mjs` and `node tools/upstream.test.mjs` cover the settings merges, the privacy filter and the pins.

## Disclaimer

Client mods break Discord's Terms of Service and can get your account punished. Use these at your own risk, and respect the people you share Discord with.

## License

[GPL-3.0](LICENSE), the same as Equicord and Vencord. Credits are in the table above and in each plugin's `UPSTREAM.md`.
