---
title: Getting Started
sidebar_label: Getting Started
sidebar_position: 2
slug: /getting-started
---

# Getting Started

This page takes you from zero to a running dashboard with your first task.

:::tip insight-flow is agent-driven
In normal use you **don't run the task commands by hand**. You tell the
[Leader](../flow/delivery.md) in Claude Code what you want (`/task-leader`), and it runs
the whole lifecycle *with* you. The CLI commands shown below are
what the agents call under the hood; you're welcome to run them directly, but you rarely
need to. Think of insight-flow as the engine the agents drive, plus a dashboard for you
to watch.
:::

## No terminal? Start from the home base

If you'd rather not use a terminal, install insight-flow globally and just run it
with **no project** — it opens the **home base** (the overview at
`http://localhost:6100/overview`):

```bash
npm install -g insight-flow
insight-flow           # opens the home base — no project needed
```

From there, click **“+ New project”**, give it a name, and insight-flow scaffolds
a project for you under `~/insight-flow-projects/<name>` (override with
`INSIGHT_FLOW_PROJECTS_HOME`). Open that folder and run `insight-flow` there to
launch its dashboard. The rest of this page uses the terminal directly.

## 1. Initialize in your project

```bash
npx insight-flow init
```

`init` scaffolds the [Delivery team](../flow/delivery.md) — its slash commands, roles
and rules — and a `taskflow.config.json`, with **zero technology assumptions**: no
package manager, language toolchain, or git host is baked in. The team takes your
checks and your way of merging from the project's `CLAUDE.md`, so write them there.

Would you rather run each step yourself? `npx insight-flow init --flow default` sets up
the [step-by-step flow](../flow/index.md#step-by-step). You can switch later in the
dashboard.

Optionally install the CLI globally so `insight-flow` is on your PATH everywhere:

```bash
npm install -g insight-flow
```

## 2. Create your first task

There are two ways to create a task — **the agent way (normal)** and the manual CLI way.

### The agent way (recommended)

In Claude Code, just describe what you want:

```
/task-leader Orders can be exported to CSV
```

You don't type any `create` command. The Leader finds out whether the problem was
solved before, asks what is still open, and writes the task, which then appears on the
dashboard. This is how you'll create tasks day to day.

### The manual way (optional)

If you want to create a task directly, the CLI is always there:

```bash
insight-flow create \
  --title "Add user auth" \
  --type feat \
  --priority high \
  --tags auth,api
```

Either way, each task gets a unique `Nxx` ID and a folder under
`insightFlow/workTasks/` containing a `TASK.md` spec and a `CHECKLIST.md`, and starts
in the `ready` state of the project's [flow](../flow/index.md).

## 3. See what to work on

```bash
insight-flow current    # the active task
insight-flow next       # the next actionable task, by priority
insight-flow list       # everything
insight-flow stats      # aggregate statistics
```

These are mostly **how the agents decide what to do next**. Run them yourself any time
you want to peek at state, but you don't have to: the dashboard shows the same thing
visually, and `/task-leader` without a task tells you what waits for you and what is next.

## 4. Launch the dashboard

```bash
insight-flow            # dashboard at http://localhost:6006
# or
insight-flow ui         # dashboard + multi-project master overview (port 6100)
```

The dashboard is a live Kanban board, timeline, and per-task detail panel that
updates as the CLI (or the agents) change task state.

## 5. Run the lifecycle with agents

The Leader calls a Designer or Developer, then a Tester, a Reviewer and a Documenter,
and asks you only what it can't find out. When the task is ready to merge:

```
/task-release-master   → checks it once more, asks for your yes, merges
```

With the step-by-step flow you run each part yourself: `/task-analyze`, `/taskmaster`,
`/task-implement`, `/task-review`, `/task-git`. The [agents](../agents/index.md) page
describes them.

Prefer to drive it yourself? Every transition also has a plain CLI command — see
the [CLI reference](../cli/index.md).

## Next steps

- Meet the [Delivery team](../flow/delivery.md) and the [flow](../flow/index.md) your
  tasks move through.
- Read about the [Agents](../agents/index.md) and the module model behind them.
- Browse the full [CLI](../cli/index.md), grouped by purpose.
