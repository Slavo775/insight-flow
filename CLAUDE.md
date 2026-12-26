# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Insight Flow is a CLI workbench for AI-assisted task lifecycle management. The `insight-flow` binary owns task state (JSON files under `insightFlow/workTasks/` (legacy: `workTasks/`)) and serves a **React + Vite** dashboard: the CLI's HTTP server in `packages/taskflow/src/dashboard/server/` serves the built React app (`packages/taskflow/src/dashboard/client/`) and its JSON APIs.

## Commands

```bash
# Build the insight-flow package (CLI + dashboard + folded-in master — one package)
pnpm build

# Same thing, invoked directly in the package
pnpm --dir packages/taskflow run build

# Pack the npm tarball
pnpm pack:taskflow

# Local-publish for test-project install (yalc) — see packages/taskflow/README.md "Local testing with yalc"
pnpm yalc:publish                        # build + publish to local yalc store
pnpm yalc:push                           # build + push to all linked test projects

# Run the CLI locally against the playground sandbox
pnpm play                                # → http://localhost:6006

# From inside the playground or any insight-flow project
insight-flow ui                          # → dashboard (auto-starts master on :6100)
insight-flow stats                       # → CLI commands (see TASK_*_ROLE.md)
```

Package manager: **pnpm**. The repo is a workspace; `packages/taskflow` is the publishable package, `playground/` is a sandbox.

## Architecture

**One package, separated by concern.** Everything ships in `packages/taskflow` (published as `insight-flow`); `src/` is split into module folders (N81):

- **`src/core/`** — shared domain: `types.ts`, `schema/`, `storage.ts`, `config.ts`, `global-config.ts`, `paths.ts`, `spec.ts`. Everything depends on `core`; `core` depends on nothing else in `src/`.
- **`src/cli/`** — `cli.ts` (the `insight-flow` bin) + `commands/*.ts`. Subcommands: `create`, `current`, `next`, `next-review`, `next-fix`, `stats`, `list`, `show`, `implement-{start,end}`, `review-{start,end}`, `fix-{start,end}`, `push`, `mr-update`, `merge`, `done`, `advance`, `set-flow`, `set-chain`, `chain-advance`, `change-{request,start,end}`, `next-change`, `incident-{create,status,resolve,list}`, `migrate`, `migrate-reviews`, `prompt-build`, `trust-hooks`, `init`, `ui`, `master`.
- **`src/dashboard/server/`** — the Node HTTP server (`index.ts`) that serves the built React dashboard and its data: the app at `/`, JSON at `/api/work-tasks/*` (hydrating per-task `reviews.json` / `incidents.json` side files into shard responses), and native **SSE** for live updates (activity arrives in the SSE snapshot).
- **`src/dashboard/client/`** — the React + Vite dashboard app (`main.tsx`, `App.tsx`, `react-router-dom`, `styled-components`, `@xyflow/react` flow editor; Kanban / timeline / detail / module + agent browser). Built by `vite build` and served by the server above; live updates stream over SSE (`useDashboardStream.ts`).
- **`src/master/`** — the multi-project overview server, folded in from the former `insight-flow-master` package (N81). Runs via `insight-flow master`; `insight-flow ui` auto-starts it (`insight-flow master --port 6100`). Self-contained: its own lock at `~/.insight-flow/master.lock`, config, and in-memory registry.
- **`src/agents/`** — agent/hook glue: `agents.ts`, `cursor-hooks.ts`, `hook-parse.ts`, `*-hook.ts`, and `init/` (role/skill scaffolding). The shipped flows, agents and modules are JSON under `project/`, `composed/` and `modules/`; `switch-flow.ts` makes a project work with one of them (`init`, `use-flow` and the dashboard's **Use in this project** all go through it).
- **`src/index.ts`** — the public API barrel (the package's `exports["."]`).

**Storage layout (`insightFlow/workTasks/`; pre-N101 projects: `workTasks/` until `insight-flow migrate-layout` is run)**

- `master.json` — workspace metadata (next ID, current task ID, shard list, next incident ID).
- `tasks-N00-N09.json`, `tasks-N10-N19.json`, … — shards of 10 tasks each. Each Task carries summary fields (`reviewCount`, `lastReviewVerdict`, `openIncidentCount`) but **not** the full review/incident history.
- `N<XX>-<slug>/TASK.md`, `CHECKLIST.md`, `REVIEW.md` — per-task documentation, scaffolded by `insight-flow create` from `packages/taskflow/templates/task/*.tpl`.
- `N<XX>-<slug>/reviews.json`, `incidents.json` — per-task side files (schema v2). Mutations read/write these; `recomputeTaskSummary` updates the lean fields on the shard's Task.

**Data model:** `packages/taskflow/src/core/types.ts` defines `Task`, `Review`, `Incident`, `Push`, etc. Tasks flow `ready → in-progress → implemented → reviewing → approved | fix-needed → fixing → fixed → pushed → merged`. Statuses also support change-request workflows (`changes-requested`, `changes-implementing`, `changes-implemented`) and incidents. That is the step-by-step flow (`default`). A task of another flow has that flow's own statuses, e.g. `ready → in-development → in-testing → in-review → in-docs → ready-to-merge → done` in the Delivery flow.

**Schema validation:** `packages/taskflow/src/core/schema/index.ts` (Zod). Every read/write through `storage.ts` validates against these schemas.

**Flows:** New projects get the Delivery flow (`delivery`): `/task-leader` runs `team-designer`, `team-developer`, `team-tester`, `team-reviewer` and `team-documenter` as subagents, `/task-release-master` merges after the owner's yes. Its texts are in `src/agents/modules/roles/delivery.json` and `src/agents/modules/integrations/delivery-subagents.json`. The step-by-step flow (`default`) is the other one; existing projects keep it until somebody switches. This repository works with the Delivery flow itself. `/task-release-master` merges one task; a release of the package goes through the `/task-release-plan` … `/task-release-rollout` commands of the flow in `insightFlow/projects/release-manager.json`.

**Agent roles of the step-by-step flow:** The 9 `TASK_*_ROLE.md` / `TASKMASTER_*_ROLE.md` files at repo root drive Claude Code slash commands (`/task-analyze`, `/taskmaster`, `/task-implement`, `/task-review`, `/task-review-fix`, `/task-human-review`, `/task-request-changes`, `/task-incident`, `/taskmaster-change`, `/task-git`). `/task-analyze` runs **before** `/taskmaster` — it challenges weak briefs, surfaces alternatives, and only after the human confirms a path hands off to `/taskmaster` and writes an `ANALYSIS.md` audit trail into the new task folder. Shared rules live in `AGENT_ENFORCEMENT.md` + `AGENT_PROTOCOL.md`. Host-specific PR API examples live in `PR_API.md` (technology-agnostic — examples only, no shipped defaults). The `packages/taskflow/scripts/sync-role-templates.mjs` script keeps `packages/taskflow/templates/roles/` in sync with the canonical root files before publish.

**Technology agnosticism:** insight-flow's agent prompts contain **no** specific package-manager, language-toolchain, or git-host commands. Project-specific commands (typecheck / lint / test / PR-create / comment-fetch / etc.) are user-supplied via the `agents.extend` mechanism shipped in N12. See "Extending agents with project-specific commands" below.

## Extending agents with project-specific commands

> **Deprecated (N207):** `agents.extend` is deprecated and will be removed in a future release. It still works for existing configs (and `insight-flow init` warns when a config uses it), but `init` no longer scaffolds `agents.extend` stubs — prefer authoring a custom flow/agent via the composer authoring flow for new projects. The examples below are retained for existing users.

When `insight-flow init` runs in a consumer project, it scaffolds role files + commands but ships **zero technology assumptions**. Add your stack-specific commands to `taskflow.config.json`:

```jsonc
{
  "agents": {
    "extend": {
      "task-implement":    ["After implementation, run the project's quality gates."],
      "task-review-fix":   ["Re-run quality gates after every blocker fix."],
      "task-git":          ["For PR creation, run the project's host CLI."]
    }
  }
}
```

Each string is appended to the loaded prompt for that agent. Worked examples follow — **as user-supplied content, not shipped defaults**:

**TypeScript + pnpm + GitHub:**

```jsonc
"agents.extend": {
  "task-implement":  ["Run `pnpm typecheck && pnpm lint && pnpm test` before marking implemented."],
  "task-git":        ["For PR creation: `gh pr create --title \"<title>\" --body-file <path>`. Record URL via `gh pr view --json url -q .url`."]
}
```

**Python + uv + GitLab:**

```jsonc
"agents.extend": {
  "task-implement":  ["Run `uv run mypy . && uv run ruff check . && uv run pytest` before marking implemented."],
  "task-git":        ["For MR creation: `glab mr create --title \"<title>\" --description-file <path>`."]
}
```

**Go + GitHub:**

```jsonc
"agents.extend": {
  "task-implement":  ["Run `go vet ./... && golangci-lint run && go test ./...` before marking implemented."],
  "task-git":        ["For PR creation: `gh pr create --title \"<title>\" --body-file <path>`."]
}
```

If `agents.extend` is empty for an agent, that agent runs with the canonical (technology-agnostic) prompt only and will note in its report that the relevant step was skipped.

## Code Style

- TypeScript strict mode enabled in `packages/taskflow/tsconfig.json`.
- ESLint and Prettier are configured in `packages/taskflow`, not at the workspace root. Keep diffs minimal: format the files you change, not the whole package.

## Checks and definition of done

Every change passes these before review, on the newest commit of its branch:

```bash
pnpm --dir packages/taskflow typecheck
pnpm --dir packages/taskflow lint          # 0 errors
pnpm --dir packages/taskflow test          # builds, then runs every test via node:test
pnpm --dir packages/taskflow exec prettier --check <the files you changed under src/ and test/>
```

- A change to the dashboard or the hub is also tried in a real browser: `pnpm build`, then `node packages/taskflow/dist/cli.js ui` in a project outside this repository.
- Pull requests go to `main`, with a conventional commit as the title. They are squashed, so the title becomes the entry in the changelog, and `feat` or `fix` decides the next version. Releasing is a separate step of the owner ([RELEASING.md](RELEASING.md)).
- `packages/taskflow/CHANGELOG.md` and the version are written by release-please. Never edit them by hand.
- **Diagrams:** a change to the agents' lifecycle, roles, statuses or slash commands updates Diagram 1 in `docs/architecture-diagrams.md`; to the server federation or shard hydration, Diagram 2; to notifications or hooks, Diagram 3; to the activity engine or live push, Diagram 4; to flows, Diagram 5; to the composition of agents, Diagram 6.
- **Docs:** what a user sees changes together with `README.md`, `packages/taskflow/README.md` and `website/docs/`.
- This repository is public. Nothing from a private project goes in: no names, tickets, customers or paths, also not in tests and examples.

## Task tracking CLI

Task tracking is the `insight-flow` binary published from `packages/taskflow/`. From the repo root, run as `insight-flow <command>` (or `npx insight-flow <command>`). Install once with `npm install -g insight-flow`. See `packages/taskflow/README.md` and the `TASK_*_ROLE.md` files for command reference.

<!-- taskflow:start -->
## insight-flow

This project works with **insight-flow**, in the flow **Delivery team**.

| Command | Use it to |
|---------|---------|
| `/task-leader` | Start or continue any work: a task, a problem in words, or "what is next?". Runs the team from the first word to ready to merge. |
| `/task-release-master` | Merge a finished task: checks the definition of done again on the newest commit and asks you for one yes. |
| `/task-designer` | Work on the look of a screen directly, without the Leader. |
| `/task-reviewer` | Review any pull request and post a verdict on it. Changes nothing. |

The order is Designer or Developer, Tester, Reviewer, Documenter, Release master. The Leader calls them as subagents (`.claude/agents/team-*.md`), checks what they claim and keeps the task's status. Only the Release master merges, after the owner's yes. The team's rules are in `.claude/skills/delivery-rules/SKILL.md`. The rest of this file and the project's own `rules/` win over them.

Before you start something, search whether it was solved before. Tasks live in Tasks when its tools are connected (`search_tasks`, `get_task`, `create_task`). Otherwise they live in insight-flow's tracker:

```bash
insight-flow list                       # all tasks
insight-flow show --id Nxx --spec       # one task with its texts
insight-flow status --id Nxx --status <status> --by <agent>
insight-flow                            # the dashboard, http://localhost:6006
```

Statuses: `ready`, `in-design`, `in-development`, `in-testing`, `in-review`, `changes-requested`, `in-docs`, `needs-decision`, `ready-to-merge`, `merge-blocked`, `done`, `cancelled`. Change them with the command, never in the files.
<!-- taskflow:end -->
