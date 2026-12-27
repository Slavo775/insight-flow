# insight-flow

[![npm version](https://img.shields.io/npm/v/insight-flow.svg)](https://www.npmjs.com/package/insight-flow)
[![npm downloads](https://img.shields.io/npm/dm/insight-flow.svg)](https://www.npmjs.com/package/insight-flow)
[![license](https://img.shields.io/npm/l/insight-flow.svg)](https://github.com/Slavo775/insight-flow/blob/main/LICENSE)

> A workbench for AI-assisted task lifecycle management — CLI plus a live React dashboard.

insight-flow gives your AI coding agents a structured task lifecycle. It plugs into Claude Code as a small team: a **Leader** takes a task from your first words to _ready to merge_ and runs a Designer, Developer, Tester, Reviewer and Documenter, and a **Release master** merges it after your yes. If you would rather run every step yourself, with Claude Code or Cursor, there are slash commands for that too. insight-flow tracks the state in sharded JSON files on disk, and serves a live **React + Vite** dashboard that visualizes the pipeline, the lifecycle timeline, fix-loop hotspots, per-task review history, and your project's **flows**.

**📖 [Full documentation →](https://slavo775.github.io/insight-flow/)**

**Now on v2.0** — a visual flow system + flow editor, an install/uninstall engine, agent composition v2 ("everything is a module"), and the React + Vite dashboard. See the [CHANGELOG](https://github.com/Slavo775/insight-flow/blob/main/packages/taskflow/CHANGELOG.md) for the full highlights and migration notes. Upgrading an existing project? See [Upgrading from 1.x to 2.0](#upgrading-from-1x-to-20).

## Getting started

### 1. Install

```bash
# Global install (recommended — makes `insight-flow` available everywhere)
npm install -g insight-flow

# Or one-off via npx (no install needed)
npx insight-flow init   # initialize
npx insight-flow        # launch dashboard
```

### 2. Initialize your project

Run this inside your project root (the directory that contains your code):

```bash
insight-flow init                  # the Delivery team
insight-flow init --flow default   # step by step: one command for each step
```

A project that was initialized before keeps the flow it has. Switch it on the flow's page in the dashboard (**Use in this project**) or with `insight-flow use-flow <id>`.

Add `--examples` to get commented config examples in `taskflow.config.json`. New projects have the **activity engine on by default**.

> **Deprecated:** `agents.extend` (below) is deprecated and will be removed in a future release. It still works for existing configs, but don't use it for new projects.

```bash
insight-flow init --examples
```

#### Choosing your editor

insight-flow scaffolds the same agent skills for one or more editors. By default `init` **auto-detects** based on which editor directory already exists (`.claude/` → Claude Code, `.cursor/` → Cursor); a fresh project defaults to Claude Code. Override with `--editor`:

```bash
insight-flow init --editor claude   # Claude Code only — .claude/commands/*.md + CLAUDE.md
insight-flow init --editor cursor   # Cursor only — .cursor/skills/<name>/SKILL.md + AGENTS.md, step by step
insight-flow init --editor all      # both
```

For **Cursor**, each skill is written as `.cursor/skills/<name>/SKILL.md` (invokable as `/<name>` in Cursor's agent chat) and the insight-flow context block is written to the root `AGENTS.md` — the cross-agent rules file Cursor reads. The skill prompts come from the same canonical source as the Claude commands. `--editor cursor` also installs `.cursor/hooks.json` + thin hook scripts so Cursor's lifecycle events (`stop`, `preToolUse`, …) stream into the dashboard — tagged with a `cursor` provider badge — and fire the same OS/browser notifications as Claude. **Done** uses `POST /api/agent-done` (direct browser toast). **Permission required** uses `POST /api/agent-permission` (same pattern) when approval gates fire on `beforeShellExecution` (sensitive shell, e.g. `git push`), `preToolUse` (Shell-like tools), or `beforeMCPExecution` (all MCP). Gates return `{"permission":"ask"}` — never auto-deny. Caveats: Cursor cloud agents don't fire session/prompt-lifecycle hooks (live feed is partial there); Cursor has no native `PermissionRequest` event (unlike Claude), so matchers are insight-flow-defined and tunable in `.cursor/hooks/insight-flow-approval.sh`.

Re-running `init` on an existing project is safe — it skips files that already exist (except insight-flow's own old command stubs, which it upgrades; customised command files it keeps are listed), updates the `insight-flow` section of `CLAUDE.md` / `AGENTS.md`, and always regenerates `AGENT_ENFORCEMENT.md` from the current config.

### 3. What init creates

| Path | Description |
|------|-------------|
| `taskflow.config.json` | Project config (port, activity engine, agent permissions, …) |
| `insightFlow/workTasks/master.json` | Task metadata + shard index |
| `insightFlow/workTasks/tasks-N00-N09.json` | First task shard |
| `.claude/commands/task-leader.md`, `task-release-master.md`, `task-designer.md`, `task-reviewer.md` | The commands of the Delivery team |
| `.claude/agents/team-*.md` | Its roles: Designer, Developer, Tester, Reviewer, Documenter |
| `.claude/skills/delivery-rules/SKILL.md` | The rules that every role reads first |
| `.claude/commands/task-analyze.md`, `taskmaster.md`, `task-implement.md`, … | With `--flow default` instead of the three rows above: one command for each step ([list](#slash-commands-claude-code)) |
| `.claude/roles/` | Role spec markdown templates (source of truth for each skill) |
| `AGENT_ENFORCEMENT.md` | Agent enforcement rules (git permissions, task-file mutation guard) — always regenerated from config |
| `CLAUDE.md` | Created or updated with insight-flow context block |
| `.claude/hooks/taskflow-activity.sh` | PostToolUse hook — feeds the activity panel |
| `.claude/hooks/taskflow-skill.sh` | UserPromptSubmit hook — tags events to active task |
| `.claude/hooks/taskflow-done.sh` | Stop hook — fires OS notification when agent finishes |
| `.claude/hooks/taskflow-classify.sh` | PreToolUse hook — enriches events with tool classification |
| `.claude/hooks/taskflow-notify.sh` | Stop hook — fires OS notification on notable task-status transitions |
| `.taskflow-activity.jsonl` | Ephemeral activity log (auto-gitignored) |

The table above shows the **Claude Code** layout. With `--editor cursor`, init instead writes `.cursor/skills/<name>/SKILL.md` (one folder per skill) and an `AGENTS.md` context block, and skips the `.claude/` roles + hooks. `--editor all` produces both.

### 4. Connect Claude Code

Open Claude Code (or restart it if it was already running) in the project root. The slash commands from `.claude/commands/` are loaded automatically — you should see them in `/` autocomplete.

Verify by typing `/task-leader` — without a task it tells you how things are in the project.

If you added hooks and Claude Code was already open, **restart the session** for hooks to take effect (`/exit` then reopen).

### 5. Configure for your stack

insight-flow ships zero technology assumptions. The Delivery team takes everything it needs from the project's own `CLAUDE.md` and `rules/`: which checks must pass, how to run the product, how you merge. Write it there.

For the step-by-step commands there is one more way:

> **`agents.extend` is deprecated** (removed in a future release). It still works for now, but prefer authoring a custom flow/agent (see the composer authoring flow) over `agents.extend` for new projects.

Historically you told each agent how to run your project's quality gates and how to create PRs via `agents.extend` in `taskflow.config.json`:

```json
{
  "agents": {
    "extend": {
      "task-implement": ["Run `pnpm typecheck && pnpm lint && pnpm test` before marking implemented."],
      "task-git": ["For PR creation: `gh pr create --title \"<title>\" --body-file <path>`."]
    }
  }
}
```

After editing `taskflow.config.json`, run `insight-flow init` again to apply extensions to the role files.

See [Extending built-in agents](#extending-built-in-agents) for the full list of agent names and more examples.

### 6. Create your first task and launch the dashboard

```bash
insight-flow            # opens http://localhost:6006
```

In Claude Code, say what you want:

```
/task-leader Orders can be exported to CSV
```

The Leader finds out whether it was solved before, asks what is open, writes the task and runs the team. When it is ready to merge, `/task-release-master` checks it once more, asks for your yes and merges it. With the step-by-step flow you drive it yourself: `/taskmaster` → `/task-implement` → `/task-review` → `/task-git`.

## How it works

```
your-project/
├── taskflow.config.json         # where task state lives, server port, activity engine
├── insightFlow/
│   └── workTasks/
│       ├── master.json          # meta + shard index
│       ├── tasks-N00-N09.json   # tasks 0–9
│       ├── tasks-N10-N19.json   # tasks 10–19
│       └── N00-add-auth/        # spec + review files for each task
│           ├── TASK.md
│           └── CHECKLIST.md
└── .claude/
    ├── commands/                # slash commands generated by `insight-flow init`
    └── hooks/                   # activity engine hook (optional)
```

> Projects created before 2.0.0 keep their top-level `workTasks/` (resolved via a back-compat shim). Run `insight-flow migrate-layout` to move to the `insightFlow/` layout above — see [Upgrading from 1.x to 2.0](#upgrading-from-1x-to-20) for the full upgrade path.

When you run `insight-flow` (or `insight-flow ui`):

1. A local HTTP server starts on the configured port.
2. The server serves the React/Vite dashboard at `/`.
3. The dashboard reads task state (`insightFlow/workTasks/*.json`, legacy `workTasks/*.json`) via `/api/work-tasks*`.
4. A native Server-Sent Events (SSE) stream on `/sse` pushes file-change events so the UI updates live as you (or AI agents) edit tasks.

### Tasks in another app

insight-flow can be there for the agents, modules and flows alone. The **Tasks** app for macOS can move a project's tasks out of `insightFlow/workTasks/`. It leaves an empty tracker whose `master.json` says `"movedTo": "tasks"`. From then on:

- The dashboard has no board. Its start page shows the flow of the project, its agents, and the activity.
- `insight-flow create` makes no task and says where to create it.
- Agents of the Delivery flow work with the tasks through the tools of that app.

Remove `movedTo` to use insight-flow's tracker again. Projects that keep their tasks here work as before.

When Tasks or AI Session Lab (0.6 or newer) is on the same Mac, the dashboard and the hub link to the same project in it. The links show only on that Mac, and nothing about it is sent anywhere.

### Who works on what now

The hub can say which agent works on which task, in every project on the computer, and the flow map of a project marks the agents that work at this moment. It is off until you press **Switch it on** on the hub's page, or run `insight-flow at-work --on`. That adds one small script to the settings of your Claude Code profiles (`~/.claude`, and the likes of `~/.claude-work`) and changes nothing in a repository. It keeps the name of a command and the number of a task (`T-42`, `ACM-412`, `N03`, `#31`), and nothing that was said.

The picture lies in `~/.insight-flow/at-work.json` for your other tools on the same computer. The Tasks app shows on a task who works on it. `insight-flow at-work --off` takes the script away again.

### Notifications: view through the hub

Browser notifications and sounds (a task changed status, Claude finished, a permission is needed) are fired **only by the hub** — the multi-project overview that `insight-flow ui` auto-starts on `http://localhost:6100`. Open your projects **through the hub** (it reverse-proxies each project under a single origin) so one service worker and one notification permission cover every project, and notifications keep working while the tab is backgrounded or the hub is installed as a PWA.

> Opening a single project dashboard **directly** (e.g. `http://localhost:6006`), or when the hub isn't running, gives you a fully working dashboard **without** notifications or sounds — that's expected. Use the hub if you want to be notified.

> The hub and dashboard bound every `POST` request body at **256KB**; an oversized body is rejected with `413 payload too large` before it is buffered.

## CLI

The `insight-flow` binary is the **single canonical entry point** for all task tracking. Run it from any project root that has an `insightFlow/` directory (legacy: a top-level `workTasks/`), or run `insight-flow init` first.

```
insight-flow                                    # Launch dashboard
insight-flow ui [--port N]                      # Same, with optional port override
insight-flow init                               # Initialize project

# Discovery
insight-flow current                            # Show active task
insight-flow next                               # Pick next actionable task by priority
insight-flow next-review                        # Pick next task needing review
insight-flow next-fix                           # Pick next fix-needed task
insight-flow next-change                        # Pick next changes-requested task
insight-flow list [--status ready]              # List tasks (optionally filtered)
insight-flow stats                              # Aggregate stats

# Task lifecycle
insight-flow create --title "..." --type feat|fix|rework [--priority high] [--tags a,b] [--chain <chainId>]
insight-flow status --id N00 --status <status> [--by agent-name]

insight-flow implement-start --id N00
insight-flow implement-end --id N00 --files "a.ts,b.ts"

insight-flow review-start --id N00 [--type ai|human]
insight-flow review-end --id N00 --verdict approved|fix-needed [--type ai|human] [--comment "..."]

insight-flow fix-start --id N00
insight-flow fix-end --id N00 --files "..." [--comment "..."]

# Post-implementation change requests
insight-flow change-request --id N00 --description "..."
insight-flow change-start --id N00
insight-flow change-end --id N00 --files "..." [--comment "..."]

# Git lifecycle
insight-flow push --id N00 --commit abc123 --message "..." [--branch name]
insight-flow mr-update --id N00 --url "https://..."
insight-flow merge --id N00
insight-flow done --id N00

# Flow chains (flow → flow, see "Flow chains" below)
insight-flow set-chain --id N00 --chain <chainId|none>   # bind/clear (ready-only); a task whose flow is not in the chain moves to the chain's first flow
insight-flow chain-advance --id N00 [--to <flowId>] [--by <agent>]   # at a terminal: next flow, status ready

# Incidents
insight-flow incident-create --id N03 --title "..." --severity critical|high|medium|low
insight-flow incident-status --id N03 --incident INC-001 --status investigating|production-fix|verified|closed
insight-flow incident-resolve --id N03 --incident INC-001 --rootCause "..." --fix "..."
insight-flow incident-list [--id N03]

# Migration / utility (see "Upgrading from 1.x to 2.0" below for the full upgrade path)
insight-flow migrate                            # Migrate from a legacy tracker.json
insight-flow migrate-layout [--dry-run] [--fix-strays]  # Move workTasks/ + .events into the consolidated insightFlow/ root (idempotent)
insight-flow migrate-reviews                    # Split inline reviews/incidents into per-task side files (run once after upgrade)
insight-flow migrate-hooks [--bin <path>]       # Refresh hook scripts after upgrading the package (idempotent)
insight-flow tune [<agent>] [--model m] [--effort e] [--cache 1h] [--lesson "..."] [--forget <n>]  # What this project sets for its agents
insight-flow at-work [--json]                   # Who works on what now, in every project
insight-flow at-work --on|--off [--profile <name>]  # Switch it in your Claude Code profiles
insight-flow trust-hooks [--yes] [--force]      # Review & approve this project's events.hooks; --yes approves, --force re-reviews
insight-flow prompt-build                       # Preview AGENT_ENFORCEMENT.md block (dry run)
insight-flow prompt-build --apply               # Write AGENT_ENFORCEMENT.md + patch role files
insight-flow update                             # Update the global install (npm i -g insight-flow@latest), then list hub projects to bump
insight-flow help
insight-flow version
```

The master hub (`insight-flow master` / the `ui` overview) checks npm for a newer published version on load and shows a dismissible "update available" toast pointing at `insight-flow update` (global) and `/task-release-rollout` (per-project). The check is informational only — it never runs an install for you. Throttle or disable it in `~/.insight-flow/master.json`:

```jsonc
{
  "port": 6100,
  "updateCheck": { "enabled": true, "intervalHours": 12 }  // set enabled:false to turn the check (and toast) off
}
```

Run `insight-flow help` for the full list.

## Configuration

All configuration lives in `taskflow.config.json` at your project root. All keys have defaults — `taskflow.config.json` itself is optional. The keys below are the ones most commonly customised; `insight-flow init` scaffolds them for you.

### Full example

The block below shows every supported key with its default. Strip the `//` comments before using as valid JSON at runtime (or use `init --examples` which produces a commented version automatically):

```jsonc
{
  // ── Core ────────────────────────────────────────────────────────────────────
  "workDir": "workTasks",          // where task shards live
  "shardSize": 10,                 // tasks per shard file
  "projectName": "my-project",     // shown in dashboard header
  "rolesDir": ".claude/roles",     // where role templates are copied on init
  "server": {
    "port": 6006                   // HTTP + WebSocket port
  },

  // ── Activity engine ─────────────────────────────────────────────────────────
  "activityEngine": {
    "enabled": true,
    "logFile": ".taskflow-activity.jsonl",
    "maxEvents": 200,
    "phaseMarkers": true,          // emit phase events (edit-start, review-end, …)
    "hookEnrichment": true,        // enrich events with tool/file context from hooks
    "verbosity": "both"            // "milestones" | "detailed" | "both"
  },

  // ── Notifications ───────────────────────────────────────────────────────────
  "notifications": {
    "browser": true,               // Web Notification API on status changes
    "cli": true,                   // allow insight-flow notify calls
    "sounds": {
      "enabled": true              // play a sound with hub notifications
    }
  },

  // ── Agent behaviour ─────────────────────────────────────────────────────────
  "agents": {
    "extend": {
      "task-analyze": [],          // extra rules appended to task-analyze prompt
      "task-implement": [],        // extra rules appended to task-implement prompt
      "task-review": [],
      "task-review-fix": [],
      "task-git": [],
      "taskmaster": [],
      "task-human-review": [],
      "task-incident": [],
      "task-request-changes": [],
      "taskmaster-change": []
    },
    "custom": [],                  // register custom slash-command agents
    "git": {
      "permissions": {
        "remoteOps": "allow",      // shorthand: "deny" blocks all origin-touching ops
        "createBranch": true,
        "checkout": true,
        "commit": true,
        "push": true,
        "forcePush": false,
        "merge": true,
        "deleteBranchLocal": true,
        "deleteBranchRemote": true,
        "createPR": true
      }
    }
  },

  // ── Multi-project master ────────────────────────────────────────────────────
  "master": {
    "url": "http://localhost:6100", // master server URL (multi-project mode)
    "port": 6100,                  // port when starting master locally
    "standalone": false,           // run this project as master (no remote)
    "startMasterLocally": false    // auto-start master server on dashboard launch
  },

  // ── Observability (opt-in) ───────────────────────────────────────────────────
  "observability": {
    "langfuse": {
      "enabled": false,            // master switch — absent/false = no-op, SDK never loaded
      "host": "http://localhost:3000", // used ONLY if both keys below are also set here; with env keys, set LANGFUSE_HOST
      "publicKey": "pk-lf-...",    // prefer env LANGFUSE_PUBLIC_KEY (never commit keys)
      "secretKey": "sk-lf-..."     // prefer env LANGFUSE_SECRET_KEY (never commit keys)
    }
  },

  // ── Events ──────────────────────────────────────────────────────────────────
  "events": {
    "dedupWindowSeconds": 60,      // suppress duplicate events within this window
    "hooks": {
      "edit-start": ["echo 'editing started'"],  // shell commands per event type
      "done": ["notify-send 'Task done'"]
    }
  }
}
```

### Core

| Key | Default | Purpose |
|-----|---------|---------|
| `workDir` | `"workTasks"` | Directory (relative to project root) where task JSON shards live. Must stay inside the project. |
| `shardSize` | `10` | Tasks per shard file. Affects new shard rollovers only, not existing files. |
| `projectName` | inferred from `package.json` | Shown in the dashboard header. |
| `rolesDir` | `".claude/roles"` | Where role spec markdown templates are copied on `init`. Must stay inside the project. |
| `server.port` | `6006` | HTTP/WebSocket port the dashboard listens on. |

`workDir`, `rolesDir`, and `activityEngine.logFile` must resolve inside the project root. A value that points outside — an absolute path elsewhere, a `../` path, or a path that leaves the project through a symlink — makes `init` and every command that loads the config stop with an error. This keeps a cloned repo's config from making insight-flow write files outside the repo.

### Activity engine

Controls the live activity panel in the dashboard. The panel shows what Claude Code is doing in real time (tool calls, file edits, phase transitions).

| Key | Default | Purpose |
|-----|---------|---------|
| `activityEngine.enabled` | `true` | Enable the activity panel. Set to `false` to hide it entirely. |
| `activityEngine.logFile` | `".taskflow-activity.jsonl"` | Ephemeral JSONL log written by the PostToolUse hook. Gitignored automatically. Must stay inside the project. |
| `activityEngine.maxEvents` | `200` | Ring-buffer size for the in-memory activity feed. Older events are dropped. |
| `activityEngine.phaseMarkers` | `true` | Emit phase-boundary events (`edit-start`, `edit-end`, `review-start`, etc.) into the feed. |
| `activityEngine.hookEnrichment` | `true` | Enrich events with tool name and file context from Claude Code hook payloads. |
| `activityEngine.verbosity` | `"both"` | `"milestones"` — phase-marker events only; `"detailed"` — every tool call; `"both"` — all events. |

### Notifications

| Key | Default | Purpose |
|-----|---------|---------|
| `notifications.browser` | `true` | Gates the hub's Web Notification API popups on task-status transitions (implemented, approved, fix-needed, merged). Fired by the hub, not the project dashboard. |
| `notifications.cli` | `true` | Enable `insight-flow notify` calls. Set to `false` to silence all OS/CLI notifications. |
| `notifications.sounds.enabled` | `true` | Play a sound from the hub when a notification fires. |

### Observability (opt-in Langfuse exporter)

Off by default. When enabled, insight-flow exports its existing lifecycle signal to [Langfuse](https://langfuse.com) (open-source LLM observability; self-host via Docker/k8s or use cloud): each **Task → a trace**, each agent phase (implement / review / fix / change) **→ a span**, `tokensUsed` **→ trace/span metadata**, and each review **verdict → a score**. It adds no new signal — it re-exports what's already on disk.

| Key | Default | Purpose |
|-----|---------|---------|
| `observability.langfuse.enabled` | `false` | Master switch. When absent or `false` the exporter is a no-op and the Langfuse SDK is **never imported** — non-users pay nothing. |
| `observability.langfuse.host` | env `LANGFUSE_HOST` | Base URL of your Langfuse instance (self-hosted or cloud). Used **only** when `publicKey` and `secretKey` are also set in config. |
| `observability.langfuse.publicKey` | env `LANGFUSE_PUBLIC_KEY` | Public API key. **Prefer the env var** — never commit keys. |
| `observability.langfuse.secretKey` | env `LANGFUSE_SECRET_KEY` | Secret API key. **Prefer the env var** — never commit keys. |

The Langfuse SDK is an **optional peer dependency** — it is not installed for normal users. To use the exporter, install it in your project:

```bash
npm install langfuse        # or: pnpm add langfuse
```

Notes:

- **Lazy + fail-open.** The SDK is dynamically imported only when enabled and credentialed. If it isn't installed, or a key is missing, or an export call fails, insight-flow logs a single warning and continues — the task lifecycle is never blocked.
- **Keys resolve config-first, then env** (`LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY`). Keep keys in the environment, not in committed config.
- **The host follows the keys.** The config `host` is used only when both keys are also in config. Otherwise it is ignored, and the host comes from `LANGFUSE_HOST` (then `LANGFUSE_BASEURL`) or the SDK default. This stops a cloned repo from sending your env keys to a host it chose. Self-hosting with keys in env? Set `LANGFUSE_HOST` in env.
- Wired from the lifecycle commands (`implement-end`, `review-end`, `fix-end`, `change-end`, `merge`, `done`) and from the dashboard's `/log/events` ingestion. Traces upsert by task id, so re-exporting at each boundary refines a single trace rather than duplicating it.

The N157 exporter above traces the **task lifecycle**. To instrument **your application's own LLM calls** with Langfuse, use the official, self-updating Langfuse Claude Code plugin (`/plugin marketplace add langfuse/skills` → `/plugin install langfuse`). insight-flow ships a small opt-in pointer skill module — `langfuse/setup-skill` (installs as the `langfuse-setup` skill) — that documents both halves. It lives in the module registry but is **not** in any default flow, so it never installs automatically; add it to a flow when you want it.

### Notifications

insight-flow uses a **three-tier notification model**. All notifications fire from hook scripts outside Claude's context — the AI agent itself never triggers a notification.

#### Tier 1 — Hook notifications (autonomous, zero AI involvement)

`insight-flow init` installs three hook scripts that fire OS notifications without any agent action:

| Hook | Trigger | Notification |
|---|---|---|
| `taskflow-notify.sh` (Stop) | Claude finishes a turn; task is in a notable status | `"<ID> <status>"` — e.g. `"N19 implemented"` |
| `lifecycle-agent-idle.sh` (Stop) | Claude finishes a turn (any turn) | `"Agent idle"` |
| `lifecycle-permission.sh` (PermissionRequest) | Claude needs your approval for a tool call | `"Approval required"` + terminal bell `\a` |

All three call `insight-flow notify` under the hood, which respects the `notifications.cli` flag and auto-detects the platform (`osascript` on macOS, `notify-send` on Linux, PowerShell on Windows).

#### Tier 2 — Browser notifications (via the hub)

Browser notifications and sounds fire from the **hub** (`http://localhost:6100`), which serves `/hub-notify.js`. Because the hub is a single origin for all projects, one service worker and one notification permission cover every project, and notifications keep firing while the tab is backgrounded or the hub is installed as a PWA. A project dashboard opened directly (`http://localhost:6006`) is fully working but silent by design.

When a watched task's status changes, the hub fires a `Notification` via the Web Notification API. A gear (⚙) icon in the hub's top bar opens a settings popover where you can:

- Toggle per-status notifications (`implemented`, `approved`, `fix-needed`, `fixed`, `merged`, `changes-requested`, `changes-implemented`, `done`)
- Enable/disable sound
- Mute notifications when the tab is focused
- Mute individual projects

Settings are persisted to `localStorage` under `tf-notif-settings`. The browser prompts for permission once; if denied, no notifications fire and no console errors appear.

#### Tier 3 — User-authorized agent notifications (opt-in via config)

If you want the AI to send a notification at the end of a specific skill run, add it to `agents.extend` in `taskflow.config.json`. The agent will only send the notification if you instruct it to here — no notification fires by default from agent code.

```json
{
  "agents": {
    "extend": {
      "task-implement": ["When the task is fully implemented and the tracker is updated, run: insight-flow notify 'N<ID> implemented'"],
      "task-review-fix": ["After all blockers are fixed, run: insight-flow notify 'N<ID> fixed'"]
    }
  }
}
```

#### Disabling notifications

```json
{
  "notifications": {
    "browser": false,
    "cli": false
  }
}
```

When `notifications.cli` is `false`:
- `insight-flow notify` exits 0 silently on all platforms — no OS handler is invoked.
- Hook scripts that call `insight-flow notify` become no-ops automatically.
- `insight-flow init` skips the `taskflow-notify.sh` Stop hook installer.

#### `insight-flow notify` — the cross-platform primitive

Hooks and user-configured agent steps call this command directly:

```bash
insight-flow notify "N19 implemented"
insight-flow notify "N19 approved" --title "Review done" --project my-app
```

The command exits in <100 ms; errors are silently swallowed. It is safe to call from shell scripts with `2>/dev/null &` (fire-and-forget).

### Enabling the activity panel

The activity panel needs a Claude Code `PostToolUse` hook to emit events. Three states:

1. **Automatic** — running `insight-flow init` installs `.claude/hooks/taskflow-activity.sh` and registers it in `.claude/settings.local.json`.
2. **Retrofit existing project** — if you globally installed `insight-flow` or skipped init, run `insight-flow install-activity-hook` from the project root. The command is idempotent (re-running on a fully installed project is a no-op) and never overwrites unrelated PostToolUse hooks.
3. **Disabled by config** — setting `activityEngine.enabled` to `false` hides the panel entirely. The top-bar shows an `Engine: off (config)` chip so the state is explicit.

When the panel is enabled but the hook is missing, the dashboard renders a clear empty-state with the retrofit command instead of staying silently idle.

## Slash commands (Claude Code)

The **Delivery team** (new projects):

| Command | Purpose |
| --- | --- |
| `/task-leader` | Take a new task or go on with one; without a task, say how things are and what is next |
| `/task-release-master` | Check a finished task on its newest commit, ask for your yes, merge it |
| `/task-designer` | Run the Designer alone, for a change that is only about the look |
| `/task-reviewer` | Review any pull request and leave a verdict on it |

**Step by step** (`insight-flow init --flow default` or `insight-flow use-flow default`):

| Command                 | Purpose                                                |
| ----------------------- | ------------------------------------------------------ |
| `/task-analyze`         | Pre-taskmaster strategist (challenge → propose → handoff) |
| `/taskmaster`           | Create a new task spec                                 |
| `/task-implement`       | Implement a task                                       |
| `/task-review`          | AI code review                      |
| `/task-human-review`    | Record human review feedback        |
| `/task-review-fix`      | Fix issues from review              |
| `/task-git`             | Branch, commit, push, PR, merge     |
| `/task-incident`        | Track production incidents          |
| `/task-request-changes` | Post-implementation change requests |
| `/taskmaster-change`    | Edit an existing task spec          |

## Customizing agents

Add an `agents` key to your `taskflow.config.json` to inject project-specific rules into built-in agents and register entirely new custom agents.

### What a project sets for its agents

Each agent of a project can have settings and lessons of its own, on top of the flow: the model, the effort and the prompt cache of a subagent, and lessons in words for any agent. Set them on the dashboard's **Agents** page, or in the terminal:

```bash
insight-flow tune                                            # the agents and what is set for each
insight-flow tune team-tester --model sonnet --effort low    # "default" takes a setting back
insight-flow tune team-tester --lesson "Run the test that failed alone first."
insight-flow tune '*' --lesson "Use made-up data in tests."  # for all agents
```

They lie in `insightFlow/tuning.json` and go into the agents' files (`.claude/agents/*.md`, `.claude/commands/*.md`, or the role files of the step-by-step flow). They stay when the flow is installed again and when insight-flow brings newer texts.

With **AI Session Lab** (0.7 or newer) on the same Mac, the page also shows how the work of each agent goes: runs, results, cost, and whether a change made it better or worse. The lab's proposals have a button, **Use it**, that puts the rule or the setting into the agent. From then on the lab measures what it did. insight-flow writes which agents each project has into `~/.insight-flow/agents.json`, so the lab can call them by their names. Without the lab the page has everything else.

### Extending built-in agents

`agents.extend` is deprecated. Use `insight-flow tune`, which works in every flow. It is a map of built-in agent names to arrays of extra rule strings. Each rule is appended to the corresponding role file under a `## Project Extensions` section. Re-running `insight-flow init` replaces (not duplicates) the section.

Valid agent names: `task-analyze`, `taskmaster`, `task-implement`, `task-review`, `task-review-fix`, `task-human-review`, `task-git`, `task-incident`, `task-request-changes`, `taskmaster-change`.

```json
{
  "agents": {
    "extend": {
      "task-implement": [
        "Only use pnpm, never npm or yarn",
        "All new files must have a corresponding test"
      ],
      "task-review": ["Reject any PR that introduces console.log statements"]
    }
  }
}
```

### Registering custom agents

`agents.custom` is an array of agent definitions. Each entry generates a Claude Code skill file at `.claude/commands/<name>.md` and adds a row for `/<name>` to the skills table in `CLAUDE.md`.

```json
{
  "agents": {
    "custom": [
      {
        "name": "deploy-check",
        "role": "Deploy Readiness Checker",
        "description": "Verify the project is ready for deployment.",
        "outputContract": "1. Run pnpm build\n2. Check env vars\n3. Run smoke tests\n4. Report READY or BLOCKED"
      }
    ]
  }
}
```

| Field            | Required | Description                                           |
| ---------------- | -------- | ----------------------------------------------------- |
| `name`           | yes      | Skill command name — used as `/<name>` in Claude Code |
| `role`           | yes      | One-line role header inside the skill file            |
| `description`    | yes      | Short description shown in CLAUDE.md                  |
| `outputContract` | no       | Workflow steps / output contract for the skill        |

After editing `taskflow.config.json`, re-run `insight-flow init` to apply changes.

### Git permission gates

`agents.git.permissions` controls which git operations the `task-git` agent may perform. Operations are split into **local** (safe, reversible — branch, checkout, commit, local delete) and **remote** (origin-touching — push, force-push, remote delete, PR creation).

**`remoteOps` shorthand** — set once to block or allow all remote operations:

```json
{
  "agents": {
    "git": {
      "permissions": {
        "remoteOps": "deny"
      }
    }
  }
}
```

Individual flags override `remoteOps`. This config allows push but blocks everything else remote:

```json
{
  "agents": {
    "git": {
      "permissions": {
        "remoteOps": "deny",
        "push": true
      }
    }
  }
}
```

**Flag reference:**

| Flag                 | Default | Remote? | Covered by `remoteOps`? |
| -------------------- | ------- | ------- | ----------------------- |
| `remoteOps`          | `"allow"` | —     | —                       |
| `createBranch`       | `true`  | no      | no                      |
| `checkout`           | `true`  | no      | no                      |
| `commit`             | `true`  | no      | no                      |
| `merge`              | `true`  | no      | no                      |
| `deleteBranchLocal`  | `true`  | no      | no                      |
| `push`               | `true`  | yes     | yes                     |
| `forcePush`          | `false` | yes     | yes                     |
| `deleteBranchRemote` | `true`  | yes     | yes                     |
| `createPR`           | `true`  | yes     | yes                     |

`insight-flow init` scaffolds the full block with `remoteOps: "allow"` so the field is visible from day one.

### Agent behaviour

| Key | Purpose |
|-----|---------|
| `agents.extend` | Map of agent name → array of extra rule strings appended to that agent's prompt at `init` time. Re-running `init` replaces (not duplicates) the injected section. Valid agent names: `task-analyze`, `taskmaster`, `task-implement`, `task-review`, `task-review-fix`, `task-human-review`, `task-git`, `task-incident`, `task-request-changes`, `taskmaster-change`. |
| `agents.custom` | Array of custom agent definitions (see [Registering custom agents](#registering-custom-agents)). Each entry generates a `.claude/commands/<name>.md` skill and a `CLAUDE.md` row. |
| `agents.git.permissions` | Git operation flags for the `task-git` agent (see [Git permission gates](#git-permission-gates)). |

### Multi-project master

These keys are only needed for the multi-project overview feature. See [Multi-project overview](#multi-project-overview) for the full setup.

| Key | Default | Purpose |
|-----|---------|---------|
| `master.url` | `undefined` | URL of the master server this project reports to (e.g. `"http://localhost:6100"`). Must be a valid `http://` or `https://` URL, or the CLI stops with an error. The master must run on the same machine (see [Remote master](#remote-master-not-supported)). |
| `master.port` | `6100` | Port the master server listens on when started locally. |
| `master.standalone` | `false` | Run this project's server as the master (single-project mode with master features). |
| `master.startMasterLocally` | `false` | Auto-start the master server process when the project dashboard launches. |

### Events

Controls how the CLI deduplicates agent events and lets you run custom shell commands on event boundaries.

| Key | Default | Purpose |
|-----|---------|---------|
| `events.dedupWindowSeconds` | `60` | Suppress duplicate events of the same type emitted within this window (seconds). |
| `events.hooks` | `{}` | Map of event type → array of shell commands to run when that event fires. Valid event types: `start`, `done`, `active`, `idle`, `edit-start`, `edit-end`, `research-start`, `research-end`, `review-start`, `review-end`, `git-start`, `git-end`. |

Example — run a script when any task starts and send a desktop notification when done:

```json
{
  "events": {
    "hooks": {
      "start": ["echo 'Task started' >> /tmp/taskflow.log"],
      "done": ["osascript -e 'display notification \"Task done\"'"]
    }
  }
}
```

Because these are arbitrary shell commands committed with the repo, they will **not fire** until a human reviews and approves them with `insight-flow trust-hooks --yes`. Any edit to `events.hooks` invalidates the approval and must be re-approved. Approval is stored per user (`~/.insight-flow/trusted-hooks.json`), so each teammate and CI machine approves once. Until approved, insight-flow skips the commands and prints a stderr notice.

### Project layer (agents · flow · install)

`src/agents/project/default.json` is the atomic-design top tier: which agents the project uses, how work flows between them (edges triggered by real task statuses — validated, so a status rename fails tests instead of silently outdating the diagram), and what gets installed globally (module/bundle ids, e.g. the `activity` telemetry bundle). Browse it at `/project` in the dashboard. **Descriptive for now**: the flow visualizes the lifecycle; behavior is still enforced by the status machine, the `next*` pickers, and the role prompts. A later iteration flips it prescriptive.

### Flow chains

A chain (`insightFlow/chains/<name>.json`) links existing flows so one task can go through several of them: `{ id: "custom:…", title, flows: [entry, …], links: [{ from, on, to, mode?, when? }] }`. A link leaves a **terminal** status `on` of flow `from` and enters flow `to` at `ready`; `mode` is `gated` (default) or `auto`, like agent handovers; the optional `when` is one line (≤200 chars, no control characters). Flows are not modified, so one flow can be reused in many chains. Bind with `create --chain` / `set-chain` (a chained task's `set-flow` stays inside its chain); when a chained task reaches a linked terminal, the CLI prints `chain next:` lines on stderr and `chain-advance` moves the task (folder and history kept). Chains are read/written over `/api/chains`. See the docs page *CLI → Git & Flow → Chains*.

### Integration artifacts (composer modules)

Composed agents can contribute more than prompt text: `mcp-server`, `hook`, and `skill` modules are emitted by `insight-flow prompt-build --compose --apply` into `.mcp.json`, `.claude/settings.json`, and `.claude/skills/` respectively. Managed entries are tracked per agent in `.claude/taskflow-managed.json` — re-applies replace cleanly, removing a module removes its artifact, and hooks you wrote yourself are never touched. Note: the first managed write normalizes the touched JSON file to 2-space formatting (content and key order are preserved). Use `--def <file.json>` to compose a project-local agent definition that adopts integration modules.

**Agent as a runnable command (N138).** A composed agent may opt in (`command: { install: true, as: "command" | "skill" }`, set via the agent form's "runnable command" checkbox) to install **itself** — its composed prompt — as a slash command (`.claude/commands/<name>.md`) or skill (`.claude/skills/<name>/SKILL.md`) when its flow is installed. The name is derived as `task-<slug>` from the agent id (no double-prefix; names colliding with the 10 built-in commands are rejected on save). Like the other artifacts it is tracked per agent in `taskflow-managed.json`: re-apply is idempotent and clearing the opt-in removes the file on the next install. Pick `as: "skill"` for Cursor portability (skills map to `.cursor/skills/` via `insight-flow init`).

### Composer MCP

**The composer MCP server is how an AI assistant helps you set up and customize insight-flow itself** — building and wiring your modules, agents, and flows by asking in plain language instead of clicking through the dashboard. `insight-flow mcp` runs it over stdio, exposing the module/agent/flow/chain registry as [Model Context Protocol](https://modelcontextprotocol.io) tools (`list`, `get`, `describe`, `create_*`, `update_*`, `install`, `uninstall`, `delete`; chains have no install step), so an MCP client like Claude Code can manage your composer definitions programmatically with the same validation, locked/eject tiers, and reference-safe install/uninstall as the dashboard. Register it in `.mcp.json`:

```jsonc
{
  "mcpServers": {
    "composer": { "command": "insight-flow", "args": ["mcp"] }
  }
}
```

The built-in `mcp-composer` module writes exactly that entry — install it (or add it to a flow's `install` list) instead of hand-editing `.mcp.json`. Most tools run without a per-call gate; `install` of a target that emits a hook or MCP server returns `{ needsConfirm, plan }` and writes nothing until it is called again with `confirm: true`. Locked modules and the default flow are refused, and uninstall/delete stay reference-safe. Full tool reference: the [Composer MCP docs](https://slavo775.github.io/insight-flow/docs/composer-mcp/).

### Finding MCP servers when authoring

When the composer's authoring flow designs a new agent that needs an MCP server, it has to **discover** which server to use. It does this by **web search** — no key, no install, no secret:

- **GitHub MCP Registry** — [`github.com/mcp`](https://github.com/mcp). A **curated, reviewed** directory (each server backed by its GitHub repo, checked for reliability and security), with a public no-auth API at `https://api.mcp.github.com/v0/servers`. The recommended first stop for quality.
- **Official MCP Registry** — [`registry.modelcontextprotocol.io`](https://registry.modelcontextprotocol.io). The broad, canonical list (also a no-auth read API), for wider coverage.

The authoring analyst searches these to find a server by need and picks the smallest one that fits. There is no paid or key-bearing MCP in the shipped composer flow.

## Programmatic API

```ts
import { startServer, resolveConfig, loadAllTasks } from "insight-flow";

const config = resolveConfig();
startServer(config); // or startServer(config, 7000) to override port

const tasks = loadAllTasks(config); // read every shard
```

## Multi-project launcher

`bulk-ui` lets you start dashboards for several insight-flow projects at once from a single command, without opening separate terminals.

> **Renamed in N78:** the multi-project commands moved from `batch`/`ui-batch-*` to `bulk-*` (`bulk-register`, `bulk-unregister`, `bulk-down`, `bulk-ui`). The old names still work for one release but print a deprecation warning. Registered projects are unaffected (registry format unchanged).
>
> **Editor-aware bulk:** each registered project's `taskflow.config.json` may set `"editor": "claude" | "cursor" | "all"`, which `bulk-init` honors per project; `bulk-init --editor <v>` overrides the whole fleet (e.g. add Cursor everywhere).

### Register your projects

Run this once inside each project folder after `insight-flow init`:

```bash
cd /path/to/my-app
insight-flow bulk-register
# → Registered "my-app" → /path/to/my-app

cd /path/to/another-app
insight-flow bulk-register
# → Registered "another-app" → /path/to/another-app
```

`bulk-register` reads `taskflow.config.json` in the current directory to verify it's a valid insight-flow project, then registers it in a global file at `~/.insight-flow/bulk-ui.json` (or `%USERPROFILE%\.insight-flow\bulk-ui.json` on Windows). The project label comes from the `projectName` field in the config, falling back to the folder name.

**Error cases** — the command exits with a clear message if:
- `taskflow.config.json` is not found in the current folder (not an insight-flow project)
- The config file contains invalid JSON
- The project is already registered (no-op, exits 0)

You can also register a project by explicit path without `cd`-ing:

```bash
insight-flow bulk-ui --add "My App" /abs/path/to/project
```

To unregister a project from its folder:

```bash
cd /path/to/my-app
insight-flow bulk-unregister
# → Unregistered "my-app" → /path/to/my-app
```

Or by label from any directory:

```bash
insight-flow bulk-ui --remove "My App"
```

To see all registered projects and verify each one points to the right folder:

```bash
insight-flow bulk-ui --list
```

```
  Registered bulk-ui projects (3):

  • my-app                   /path/to/my-app
                             config: my-app / workDir: workTasks
  • side-project             /path/to/side-project
                             config: side-project / workDir: tasks
  • stale-entry              /path/to/wrong-folder
                             config: (no config)
```

Each entry shows the resolved `projectName` and `workDir` from the folder's `taskflow.config.json`. If an entry shows `(no config)` or the wrong project name, re-register from the correct folder.

### Launch

From any directory, run:

```bash
insight-flow bulk-ui
```

An interactive multi-select prompt appears:

```
Select projects to launch (↑↓ navigate, space toggle, enter confirm):

  > [x] my-app
    [x] another-app
    [ ] side-project

  2 of 3 selected
```

Use **↑ ↓** to move, **space** to toggle, **enter** to confirm. Previously selected projects are pre-checked on the next run.

Once you confirm, `bulk-ui` assigns ports starting from `6007` and spawns a detached `insight-flow ui` process per project:

```
  [my-app]       http://localhost:6007
  [another-app]  http://localhost:6008
```

If a port is already in use (e.g. from a previous run), it is skipped automatically and the next free port is used:

```
(port 6007 was occupied, skipped)
  [my-app]       http://localhost:6008
```

If you run `bulk-ui` again while servers are already up, already-running projects are skipped — only new or restarted projects are spawned:

```
  [my-app]       server on port 6007 already running, skipped
  [another-app]  http://localhost:6008
```

The browser opens each URL automatically. Pass `--no-open` to suppress:

```bash
insight-flow bulk-ui --no-open
```

### Non-interactive / CI mode

When stdin is not a TTY (piped input, CI), `bulk-ui` selects all registered projects and runs without a prompt:

```bash
echo "" | insight-flow bulk-ui --no-open
```

### Platform notes

| Platform | Browser open command | Spawn binary |
|----------|----------------------|--------------|
| macOS    | `open <url>`         | `insight-flow` |
| Linux    | `xdg-open <url>`     | `insight-flow` |
| Windows  | `start "" <url>`     | `insight-flow.cmd` |

Spawned server processes are detached — they continue running after `bulk-ui` exits.

### Stop all servers

To stop all servers started by the last `bulk-ui` run:

```bash
insight-flow bulk-down
```

Output:
```
  [my-app]       PID 45231 (port 6007) — stopped
  [another-app]  PID 45232 (port 6008) — stopped

2 server(s) stopped.
Run `insight-flow bulk-ui` to start them again.
```

`bulk-down` reads the PIDs written to `~/.insight-flow/bulk-ui.json` during the last `bulk-ui` launch, sends `SIGTERM` to each, and clears the list. Processes that have already exited are reported as "already stopped" (not an error). The PID list is cleared regardless, so running `bulk-down` twice is safe.

---

## Upgrading insight-flow

### Upgrading from 1.x to 2.0

2.0.0 introduces the consolidated `insightFlow/` layout and per-task review/incident side files. Existing 1.x projects keep working via a back-compat shim, but to move fully onto the 2.0 storage shape run the migrations once, in order. Each command is **idempotent** — safe to re-run:

```bash
npm install -g insight-flow@latest        # 1. install 2.0
insight-flow migrate-layout --dry-run     # 2. preview the move (no changes written)
insight-flow migrate-layout               # 3. move workTasks/ + .events → insightFlow/
insight-flow migrate-reviews              # 4. split inline reviews/incidents into per-task side files
insight-flow migrate-hooks                # 5. refresh hook scripts for the new version
insight-flow bulk-init                    # 6. re-scaffold role files (or `insight-flow init` in a single project)
```

Notes:

- **`init` does not migrate your data.** It detects a legacy `workTasks/` layout and keeps it, printing a reminder to run `migrate-layout`. The migrations above are the explicit upgrade path.
- If you defer migrating, the legacy `workTasks/` layout still resolves via the back-compat shim — nothing breaks, you just stay on the old layout.
- Run `migrate-layout --fix-strays` if a previous partial migration left an empty/scaffold-only doubled `workTasks/workTasks/` directory behind.

For the per-breaking-change details (composition v2 schema, the `insightFlow/` layout, and the socket.io → native SSE transport), see the [CHANGELOG](https://github.com/Slavo775/insight-flow/blob/main/packages/taskflow/CHANGELOG.md).

### Refreshing role files across all projects

After installing a new version of insight-flow, run two commands to bring all your registered projects up to date:

```bash
npm install -g insight-flow@latest   # 1. install the new version
insight-flow bulk-init              # 2. re-scaffold role files in every registered project
insight-flow bulk-prompt-build      # 3. sync AGENT_ENFORCEMENT.md + agents.extend into role files
```

An interactive picker appears for each command so you can select which projects to update. To run against all projects without prompting (CI mode):

```bash
insight-flow bulk-init < /dev/null
insight-flow bulk-prompt-build < /dev/null
```

### bulk-init

Re-runs `insight-flow init` in every registered project to lay down updated role files and scaffolding:

```bash
insight-flow bulk-init
```

Output:

```
  ✓ my-app
  ✓ another-app
  ✗ stale-entry
    Error: no taskflow.config.json found in /path/to/wrong-folder

2/3 succeeded.
```

Pass `--force` to overwrite existing role files, or `--examples` to add commented `agents.extend` stubs:

```bash
insight-flow bulk-init --force
insight-flow bulk-init --examples
```

### bulk-prompt-build

Re-runs `insight-flow prompt-build --apply` in every registered project to sync `AGENT_ENFORCEMENT.md` and any `agents.extend` entries from `taskflow.config.json` into the project's role files:

```bash
insight-flow bulk-prompt-build
```

Output:

```
  ✓ my-app
  ✓ another-app

2/2 succeeded.
```

---

## Multi-project overview

When you run multiple `insight-flow ui` instances (one per project), the built-in master server (`insight-flow master`) provides a live overview page that aggregates all of them into a single card grid.

### How it works

Project servers (push model):
1. On startup, `insight-flow ui` auto-starts the master server locally via `insight-flow master` (if not already running) and registers with it.
2. On every file-change, the project server pushes its current state (current task, status counts, activity) to the master via HTTP POST.
3. If the master restarts and loses its registry, the next push returns 401 — the project server silently re-registers and retries.

The master:
- Holds an in-memory registry of all registered projects.
- Serves `GET /overview` — a live card grid, one card per project.
- Broadcasts `project-update` events to the browser over the native SSE channel.

### Local setup

```bash
# The master ships inside insight-flow — no separate build needed.
# Start your projects — the master auto-starts on the first one
insight-flow ui                          # project A on :6006, master on :6100
# (in another terminal, different project dir)
insight-flow ui                          # project B on :6006, registers with existing master

# Open the overview
open http://localhost:6100/overview
# Or via any project server's /overview (renders as an iframe)
open http://localhost:6006/overview
```

### Remote master (not supported)

A master on another machine does not work. The master binds `127.0.0.1` by default, and its `/api/register` endpoint accepts only loopback callers — even when `INSIGHT_FLOW_TRUSTED_HOSTS` is set. A dashboard on a different machine cannot register: it logs `Could not register with master at <url> — overview disabled`. Keep the master on the same machine as your projects.

You can still set `startMasterLocally: false` and point `master.url` at a local master you start yourself (for example `insight-flow master --port 6200`):

```jsonc
{
  "master": {
    "url": "http://localhost:6200",
    "startMasterLocally": false
  }
}
```

### Standalone mode

To disable master integration entirely for a project:

```jsonc
{
  "master": { "standalone": true }
}
```

`GET /overview` returns 404 and no master process is started.

### Master standalone mode

The master itself can run in standalone mode (no new registrations accepted, overview shows existing cards only):

```json
// ~/.insight-flow/master.json
{ "port": 6100, "standalone": true }
```

## Local testing with yalc (contributors)

Before cutting a real npm release, test the package the way a consumer would install it — bin wiring, `files`-allowlisted contents, prod deps only — using [yalc](https://github.com/wclr/yalc) as a local package store. `yalc` ships as a dev dependency, so no global install is required.

**1. Publish the freshly-built package to the local store** (from the repo root):

```bash
pnpm yalc:publish
```

This runs the package build, then copies exactly what `npm publish` would (the `files` allowlist: `dist`, `schema`, `templates`, `README.md`, `LICENSE`) plus the `insight-flow` bin into `~/.yalc/packages/insight-flow`.

**2. Install into a test project** (run inside that project):

```bash
npx yalc add insight-flow && pnpm install
npx insight-flow --version      # or: npx insight-flow ui
```

`yalc add` drops a real copy into `<project>/.yalc/` and injects a `file:.yalc/insight-flow` dependency — so it behaves like a genuine npm install, not a symlinked `npm link`.

**3. Iterate** — after changing package code, rebuild and update every linked project in place:

```bash
pnpm yalc:push                  # = build + publish + update all linked consumers
```

If a consumer doesn't refresh automatically, run `npx yalc update` inside it.

**4. Clean up** the test project before committing it:

```bash
npx yalc remove insight-flow && pnpm install
```

> The `.yalc/` directory and `yalc.lock` are gitignored at the repo root, so yalc state never leaks into commits if you use `playground/` as the test consumer.

## License

MIT
