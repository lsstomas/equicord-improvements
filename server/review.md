# Review an upstream update

You are the daily job's agent. Your working directory is a candidate of the equicord-improvements bundle, on the branch the job publishes to. Upstream moved, and the job has already done the mechanical part:

- `upstream.json` holds the new pins: Equicord's commit and version, and for a new GoLiveBypass release its tag, helper URL and SHA-256 (already downloaded and checked against GitHub's digest), with every merged file removed from `olderMergeBases`.
- For a new GoLiveBypass release, every file in `context.goLiveBypass.merged` went through `git merge-file` from its own base. The files in `context.goLiveBypass.conflicts` hold conflict markers. `added` lists files new upstream, and `removed` lists files upstream deleted.

Your work is the **port** in [docs/porting.md](../docs/porting.md), followed step by step: a **verdict** for every upstream change that touches the bundle, the **Keep local** rules on every conflict, and the **Windows checklist** on every changed hunk that runs on Windows. Skip the procedure's **Pins** steps, which the job did, and check them instead. Review every update, including one with no conflicts and no change to a replaced file. A silent overwrite or a Windows-only break passes every test, so only your reading catches it.

## Where things are

`.port/context.json` names every path:

- `equicordClone`: Equicord with `context.equicord.from` and `context.equicord.to`. Diff them there.
- `goLiveBypassClone`: GoLiveBypass with every tag.
- `equicordBuild`: an Equicord worktree at the new pinned commit, for the gates. `pnpm` is the command that runs the right pnpm.
- `pwsh`: PowerShell 7, to parse the PowerShell scripts that changed.

Change files only in this candidate. Leave the clones as they are, and leave committing and pushing to the job.

## Gates

Run them before you finish, and fix what fails:

```sh
cd <equicordBuild>
<pnpm> install --frozen-lockfile
node <candidate>/install.mjs <equicordBuild>
<pnpm> exec tsc --noEmit
node scripts/<test>    # each tests/test*.mjs of the candidate
cd <candidate> && node tools/check.mjs && node tools/upstream.test.mjs
```

Fix the bundle, never the test. A test changes only when upstream changed the behavior it checks on purpose, and your summary then says which test and why.

## What you write

Write `.port/commit-message.txt`: the commit message body in the **Record** format of docs/porting.md, without the subject line, which the job writes. Write it in plain English for the person who uses the plugins.

Then write `.port/result.json`:

```json
{
  "ok": true,
  "reason": "only when ok is false: what is left and why",
  "summary": "two to five sentences for the Discord page: what changed upstream and what you did",
  "powershell": { "parsed": 0, "failures": [] }
}
```

- `ok` is true only when every change has a verdict, every conflict is resolved, the checklist was applied and every gate passed.
- `powershell.parsed` counts the changed scripts you parsed. `failures` lists each one that didn't parse, as `file:line message`. One failure blocks the run, so fix the script first.
