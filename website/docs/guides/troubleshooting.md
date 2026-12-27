---
title: Troubleshooting & FAQ
sidebar_label: Troubleshooting
sidebar_position: 10
---

# Troubleshooting & FAQ

Common problems and their fixes. Each entry is grounded in how insight-flow
actually behaves — the commands below are copy-pasteable.

:::tip Check the logs first
When something crashes or a screen goes blank, the cause is usually captured on
the hub's **[`/logs` page](./debug-logs.md)**. Open
`http://localhost:6100/logs`, filter to **error**, and read the newest entry
before digging further.
:::

## Slash commands / hooks don't work right after `init`

`insight-flow init` writes the role files, slash commands, and hook scripts your
editor reads at **session start**. An editor that's already open won't pick them
up until it re-reads that scaffolding.

**Fix:** restart the session. In Claude Code, `/exit` and reopen the project (or
start a fresh `claude` session in the project root). The new slash commands
(`/task-leader`, or `/taskmaster`, `/task-implement`, …) and the lifecycle hooks load on the next
start.

See [CLI → Events & hooks](../cli/events-and-hooks.md) for what the hooks emit.

## `events.hooks` commands don't run

Shell commands in `events.hooks` (in `taskflow.config.json`) run only after you
approve them. Until then, each matching event skips them and prints this on
stderr:

```text
insight-flow: events.hooks are not trusted for this project — run `insight-flow trust-hooks` to review and approve them
```

Approval is per user and per project. It is stored in
`~/.insight-flow/trusted-hooks.json`. Any edit to `events.hooks` needs a new
approval.

**Fix:** review the commands, then approve them:

```bash
insight-flow trust-hooks          # lists the commands; exits non-zero without --yes
insight-flow trust-hooks --yes    # records your approval
```

See [CLI → Events & hooks](../cli/events-and-hooks.md).

## Port already in use

insight-flow runs two servers on fixed default ports:

- the **dashboard** on `6006` (`insight-flow ui`, the default command), and
- the **multi-project master** on `6100` (`insight-flow master`, which
  `insight-flow ui` auto-starts).

When the master's port is taken, `insight-flow master` prints
`[hub] port <port> is already in use` and exits with code 1. If another process
holds a port, override it:

```bash
insight-flow ui --port 6007        # dashboard on a different port
insight-flow master --port 6101    # master on a different port
```

You can also set the dashboard port permanently via `server.port` in
`taskflow.config.json` (see [Configuration → `server`](../configuration.md)).

## Dashboard looks stale or shows "This page crashed"

The dashboard is a React app that gets live updates over a Server-Sent Events
(SSE) stream; a stale tab can drift out of sync after a redeploy or a long sleep.

**Fix:** hard-refresh the browser (Cmd+Shift+R on macOS, Ctrl+Shift+R on
Windows/Linux). If that doesn't clear it, stop and restart `insight-flow ui`.

If you're hacking on **this documentation site** locally and a page won't update,
clear the Docusaurus cache and restart the dev server:

```bash
cd website
npx docusaurus clear
npm run start
```

## Old project layout (`workTasks/` at the repo root)

Projects created before the consolidated layout keep their task state in
`workTasks/` (and `.events/`) at the project root. The current layout lives under
`insightFlow/workTasks/` + `insightFlow/events/`.

**Fix:** run the migration. It moves the directories as-is — JSON contents are
never touched — and is idempotent (already-migrated projects are a no-op):

```bash
insight-flow migrate-layout --dry-run    # preview the moves + any blockers
insight-flow migrate-layout              # perform the move
```

If a previous migration left a stray doubled `insightFlow/workTasks/workTasks/Nxx-…`
folder, clean it up with `--fix-strays` (only empty / scaffold-only strays are
removed; a stray carrying a real review is preserved and reported):

```bash
insight-flow migrate-layout --fix-strays
```

See [CLI → Config & migration](../cli/config-and-migration.md).

## An agent reports a quality-gate or PR step was "skipped"

insight-flow ships **zero** technology assumptions: it has no built-in typecheck,
lint, test, or PR-creation commands. Those reach an agent only when you supply
them through `agents.extend` in `taskflow.config.json`. When the relevant
`agents.extend` array is empty, the agent runs the canonical prompt and notes in
its report that the step was skipped — that's expected, not a bug.

**Fix:** wire the commands for the agent that skipped:

- [Add your stack's quality gates](./quality-gates.md) — for `task-implement` /
  `task-review-fix`.
- [Wire up PR creation for your git host](./wire-pr-creation.md) — for
  `task-git`.
- [Configuration → `agents.extend`](../configuration.md) — the full key reference.

After editing the config, re-sync the prompts:

```bash
insight-flow prompt-build --apply
```

## A browser tab opens automatically and you don't want it

`insight-flow ui` opens your default browser when the dashboard starts. To
suppress that (CI, headless servers, or you just prefer to open the tab
yourself), set the environment variable:

```bash
INSIGHT_FLOW_NO_OPEN=1 insight-flow ui
```

Any value other than exactly `1` is ignored, so the browser opens normally.

## The master server won't start

The master overview server holds a single lock file at
`~/.insight-flow/master.lock` recording the running process's `pid`, `port`, and
`startedAt`. If a previous master crashed or was killed hard, a stale lock can
block a fresh start.

**Fix:** inspect the lock and confirm whether the recorded process is still
alive:

```bash
cat ~/.insight-flow/master.lock     # shows {"pid":…, "port":…, "startedAt":…}
ps -p <pid>                         # is that pid still running?
```

If that pid is a running master you mean to replace, stop it first. `kill` sends
SIGTERM, and the master removes its own lock when it gets SIGTERM:

```bash
kill <pid>
insight-flow master --port 6100
```

Don't just delete the lock of a live master — the old master keeps running and
holds its port.

If the process is gone (or the pid now belongs to another program), remove the
stale lock and start again:

```bash
rm ~/.insight-flow/master.lock
insight-flow master --port 6100
```

## Can't reach the dashboard or hub from another device (or you get `421`)

By default the dashboard and the hub listen on `127.0.0.1` only, so another
device can't connect. A dashboard also answers **`421 untrusted host`** when the request's
host is not loopback or allowlisted. This happens when you open a project
through the hub from your phone, but the dashboard was started without the
allowlist.

**Fix:** set `INSIGHT_FLOW_TRUSTED_HOSTS` to the machine's LAN address. It is a
comma-separated list of IPs or host names (a `:port` is ignored; write IPv6
addresses in brackets, like `[fe80::1]`). When it is set, the server listens on
all interfaces. Set it for every server you start yourself:

```bash
INSIGHT_FLOW_TRUSTED_HOSTS=192.168.0.77 insight-flow master
INSIGHT_FLOW_TRUSTED_HOSTS=192.168.0.77 insight-flow ui
```

If a hub is already running (for example one that `insight-flow ui` started), the
`master` command only prints "already running" and the variable has no effect.
Stop that hub first: run `kill <pid>`, with the `pid` from
`~/.insight-flow/master.lock` (the hub removes its lock when it stops). Then start
it again with the variable set (see also
[The master server won't start](#the-master-server-wont-start)).
Dashboards that the hub starts inherit the variable. Only use this on a network
you trust — see [Master hub → Security](../built-ins/master-server.md#security--lanmobile).

## Config error: `… must stay inside the project`

insight-flow refuses a `taskflow.config.json` whose paths point outside the
project. Three keys are checked: `workDir`, `rolesDir`, and
`activityEngine.logFile`. Each must resolve inside the project root, and a
symlink that leads outside the project is refused too. The command stops with
an error like:

```text
error: Taskflow validation error in taskflow.config.json: workDir must stay inside the project (got "../shared")
error: Taskflow validation error in taskflow.config.json: workDir resolves outside the project via a symlink (got "tasks")
```

**Fix:** point the key at a path inside the project (relative paths resolve from
the project root), or remove the symlink. The same check also requires
`master.url` to be a valid `http(s)` URL.

## Chain commands fail with `Cannot load chains: …` or `Invalid user-space definition …`

If a file in `insightFlow/chains/` has malformed JSON or is not a valid
[chain](../cli/git-and-flow.md#chains-flow--flow), every chain feature stops:

- `create --chain` fails with `Cannot load chains: …`.
- `set-chain --chain <chainId>`, `chain-advance`, and the composer MCP
  `list` / `get` for chains fail with
  `Invalid user-space definition <file>: …`.
  `set-chain --chain none` still works, so you can clear a task's chain.
- Lifecycle commands (`merge`, `done`, `advance`, …) still save the status, but
  for a chained task they print
  `warning: could not load chains (…); no chain hint.` on every status write,
  instead of the `chain next:` line.
- `set-flow` on a chained task is refused (`cannot check chain …`).
- `GET /api/chains` returns `{ chains: [], userSpaceError }`.
- Flow edits still save, but return a `warning` that the chain guard was skipped.

Tasks without a chain are never blocked.

**Fix:** correct the file, or delete it. To delete a broken chain by id
(`DELETE /api/chains/<id>` or the composer MCP `delete({ kind: "chain", id })`),
the file must be named after the id: `insightFlow/chains/<id without custom:>.json`.
Otherwise, delete the file by hand.

## See also

- [Configuration](../configuration.md) — every `taskflow.config.json` key and the
  environment variables.
- [CLI → Setup & Dashboard](../cli/setup-and-dashboard.md) ·
  [Events & hooks](../cli/events-and-hooks.md)
- [Run the multi-project master](./multi-project-master.md) ·
  [Upgrade from 1.x to 2.0](./upgrade-1x-to-2.md)
- [Concepts](../concepts/index.md)
