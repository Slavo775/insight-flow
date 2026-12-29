---
title: Delivery team
sidebar_label: Delivery team
sidebar_position: 2
description: The flow of new projects — a Leader runs a small team from the first word to ready to merge, and a Release master merges after your yes.
---

# The Delivery team

In the **`delivery`** flow you talk to one agent, the **Leader**. It takes a task from
your first words to _ready to merge_ and calls the others. No role can do another
role's job: the Developer never writes tests, the Tester never writes product code, the
Reviewer changes nothing, and only the Release master merges — after your yes.

```
Leader ─┬─▶ Designer ──┐
        └─▶ Developer ─┴─▶ Tester ─▶ Reviewer ─▶ Documenter
                 ▲            │          │            │
                 └─ rejected ─┴──────────┘            ▼
                        done ◀─ your yes ◀─ Release master
```

## The commands

| Command | What it does |
| --- | --- |
| `/task-leader` | Takes a new task or goes on with one. Without a task it says how things are and what is next. |
| `/task-release-master` | Checks a finished task once more on its newest commit, asks you, merges it and closes the task. |
| `/task-designer` | Runs the Designer alone, for a change that is only about the look. |
| `/task-reviewer` | Reviews any pull request and leaves a verdict on it. |

```
/task-leader Orders can be exported to CSV
```

## The roles

The Leader calls the roles as [subagents](../subagents/index.md), one at a time. Each
reads the same rules first (`.claude/skills/delivery-rules/SKILL.md`) and ends with one
line that the Leader routes on, for example `RESULT: PASS – 12 tests, tried by hand`. The
word is one of `DONE`, `NEEDS_DESIGN`, `NEEDS_DECISION`, `PASS`, `FAIL`, `APPROVE` and
`REJECTED`.

| Role | Does | Never |
| --- | --- | --- |
| **Leader** | Finds out if the problem was solved before, challenges the task, writes the brief, routes the work | Writes code, tests or docs |
| **Designer** | Layout, type, colour, accessibility, held against the project's design docs | Logic, tests |
| **Developer** | Logic, data, services, scripts; opens the pull request | Tests |
| **Tester** | Tries it by hand in the running product, writes and runs the tests | Product code |
| **Reviewer** | Reads the code, privacy and security first | Changes a file |
| **Documenter** | Keeps docs, the README and the list of commands true | Code, tests |
| **Release master** | Checks everything on the newest commit, asks you, merges | Merges without your yes |

After the third failed round the Leader stops and asks you.

## The statuses

| Status | Who works |
| --- | --- |
| `ready` | Nobody yet |
| `in-design` | Designer |
| `in-development` | Developer |
| `in-testing` | Tester |
| `in-review` | Reviewer |
| `changes-requested` | The author of what was rejected |
| `in-docs` | Documenter |
| `needs-decision` | You: the Leader has a question |
| `ready-to-merge` | You and the Release master |
| `merge-blocked` | The Leader: a check failed on the newest commit |
| `done`, `cancelled` | Nobody: the task is closed |

The board shows them as columns, and the map on a task's page marks who has it.

## Where the task lives

The task lives in insight-flow's own tracker, unless a task store named **Tasks** is
connected to Claude Code: an MCP server with the tools `search_tasks`, `get_task`,
`create_task`, `update_task`, `comment_task` and `list_tasks`. Then it lives there, one
store for all projects, and the Leader searches the earlier tasks for the same problem
before anybody starts. A project's `CLAUDE.md` can name another board. The project's own
rules win over the rules of the flow everywhere.

## Connected apps

Every role reads one more thing in the rules: how this flow sits in a connected set of
tools, each optional. The board holds the work and is searched before anyone builds; who
works on what is reported to it on its own. Time and an outside issue tracker are reached
only through the board, on the owner's confirmation — no role logs time or writes to a
tracker directly. Session analysis can feed back into how the agents are set up, and a
memory tool keeps context per ticket. A tool that is not set up is simply skipped. The
specific apps and trackers a project uses are named in that project's own `CLAUDE.md`,
never here.

## Which projects use it

- **New projects** get it from `insight-flow init` and from the hub's **New project**.
- **Existing projects** keep the flow they have. Switch in the dashboard: **Project →
  Delivery team → Use in this project**, or run `insight-flow use-flow delivery`.
- **Back again**: the same button on **Step by step**, or `insight-flow use-flow default`.
- **Projects for Cursor alone** start [step by step](./index.md#step-by-step), because the
  team needs Claude Code's subagents.

Switching installs the commands, the roles and the rules, writes them into `CLAUDE.md`
and binds new tasks to the flow. Tasks that already exist stay in the flow they started
in. A command that you changed is left where it is, and a file that insight-flow did not
make is never replaced without `--force`.

:::note Source of truth
`packages/taskflow/src/agents/project/delivery.json` holds the flow,
`src/agents/modules/roles/delivery.json` the main agents and the rules, and
`src/agents/modules/integrations/delivery-subagents.json` the roles.
:::
