# Port job

On a Linux server, when ImprovementsUpdater's **Implement** starts it over SSH, `daily.mjs` checks Equicord's `main` and GoLiveBypass's newest stable release against [`upstream.json`](../upstream.json). When something moved, it prepares a candidate, has an agent review and adapt it following [docs/porting.md](../docs/porting.md) and [review.md](review.md), runs every gate and publishes the candidate to `main`. Every run, including one that finds nothing, ends in `last-run.json` on the `updater-status` branch, which ImprovementsUpdater shows in Discord.

While it runs, the job writes `progress.json` in its work folder: the phase it's in (fetch upstream, port with Neon, run checks, publish), then how it ended. Implement runs `systemctl --user start --no-block equicord-improvements-daily.service` and reads that file every 3 seconds until the run ends (`engine/vps.ts` in the plugin).

| File | What it is |
|---|---|
| `daily.mjs` | The run: clones, candidate, GoLiveBypass merge, agent rounds, gates, publishing, run record |
| `decide.mjs` | The decisions, tested in `decide.test.mjs` on fake upstream states |
| `review.md` | The agent's instructions |
| `systemd/` | The user service, and an optional daily timer |

## Outcomes

- **nothing-new:** the pins match upstream, so `main` doesn't change.
- **published:** the agent's review passed, and so did every gate. One commit on `main` carries the new pins and the agent's record as its message.
- **blocked:** a gate still failed after two agent rounds, the agent said the port isn't done, or a changed PowerShell script didn't parse. `main` doesn't change, and the record names the step and the reason.

## Setup

On the server, as the user that runs the job:

1. **Tools:** `sshd` reachable from the Windows PC with a key in its `%USERPROFILE%\.ssh\config` (the host name goes in ImprovementsUpdater's settings, `luis-vps` by default), Git, Node.js 22.12 or newer with npm, `gh` logged in (for GoLiveBypass's releases), `agy` logged in, `pwsh` and `flock`.
2. **Deploy key:** an SSH key that can write only to this repository.

   ```sh
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519_eqi_deploy -C "equicord-improvements daily job"
   gh repo deploy-key add ~/.ssh/id_ed25519_eqi_deploy.pub -R lsstomas/equicord-improvements --allow-write --title "daily job"
   ```

   Then add a host alias to `~/.ssh/config`:

   ```
   Host github-eqi
       HostName github.com
       User git
       IdentityFile ~/.ssh/id_ed25519_eqi_deploy
       IdentitiesOnly yes
   ```

3. **Clone:** `git clone git@github-eqi:lsstomas/equicord-improvements.git ~/.local/share/equicord-improvements-job/repo`.
4. **Service:** copy `systemd/*` to `~/.config/systemd/user/` and run `systemctl --user daemon-reload`. `loginctl enable-linger` lets it run without a login. Implement starts it, so the timer stays off; `systemctl --user enable --now equicord-improvements-daily.timer` adds a daily run at 06:00 UTC, for porting without a click.

To try it without publishing: `node server/daily.mjs --dry-run`, with `--base <branch>` to port a branch other than `main`. A run's log, the agent's output and the record stay in `~/.local/share/equicord-improvements-job/runs/<time>/`.
