---
title: Views
sidebar_label: Views
sidebar_position: 2
description: A tour of every dashboard view — the Kanban board, task detail, the agent and module browsers, the flow editor, and the live activity feed.
---

# Dashboard views

The dashboard is a small set of routes served from
**http://localhost:6006**. This page walks through each one — what it shows and
what you use it for. For the model behind the agent / module / flow views, see
[Concepts](../concepts/agents.md).

---

## Kanban board

The board is the landing page (`/`). It lays your tasks out in columns, one
column per status in the bound flow.

:::note 📸 Screenshot pending
_Screenshot to add: the Kanban board showing tasks in flow-status columns._
(save as `static/img/dashboard/kanban.png`, then embed here)
:::

- **Shard navigation** — tasks are stored in shards of ten. When a project has
  more than one shard, a shard switcher appears above the board so you can page
  through them.
- **Aggregate stats** — a strip of summary counts (totals and per-status
  tallies) sits above the columns.
- **Flow-status columns** — the columns are derived from the statuses of the
  [flows](../concepts/flows.md) in use: the project's own flow and the flows of its
  tasks. Click any card to open its detail panel.

Notification and sound settings are not on the project dashboard — they live in
the [hub](../built-ins/master-server.md), which is the single notifier. Open
your projects through the hub to get notified.

When the activity engine is enabled, the board also carries the **Agent
Activity** and **Status Transitions** tabs (see [Activity feed](#activity-feed)
below). If the engine is off, a chip explains how to enable it in
[`taskflow.config.json`](../configuration.md).

### Without tasks

A project without tasks in insight-flow has no board. The landing page shows the
flow it works with as a map of its agents, with links to edit or change it, and the
agent activity below. That is how a new project looks, and also one that keeps its
tasks elsewhere. With [At work now](../built-ins/master-server.md#at-work-now)
switched on, the map marks the agents that work at this moment, and a line above it
says on which task.

The **Tasks** app for macOS can move a project's tasks out of insight-flow. The
tracker that stays behind is empty, and its `master.json` says
`"movedTo": "tasks"`. The landing page then says where the tasks are, and
`insight-flow create` makes none and points there. Remove `movedTo` to use the
tracker again.

### In other apps

When the Tasks app or AI Session Lab (0.6 or newer) is on the same Mac, the
landing page has a button that opens this project there: its tasks, or the
sessions of Claude Code in it. The hub has the same links on every project.
insight-flow only looks whether the apps are installed. The links show in a browser
on that Mac alone, not on a phone that opens the hub.

---

## Task detail

Open any card, or visit `/task/<id>`, for the full record of one task.

:::note 📸 Screenshot pending
_Screenshot to add: the task detail page with metadata, status history, reviews, and the lifecycle map._
(save as `static/img/dashboard/task-detail.png`, then embed here)
:::

The page gathers everything about the task in one place:

- **Metadata** — title, type, priority, tags, and the assigned flow.
- **Status history** — the trail of status transitions the task has moved
  through.
- **Reviews** — the recorded AI and human reviews, with their verdicts.
- **Incidents** — any production incidents logged against the task.
- **Implementation details** — the implementation notes and artifacts captured
  as the task progressed.
- **Lifecycle position** — a map of where the task sits in its flow, with
  suggested next agents (each chip copies the agent's slash command). While the
  task is still `ready` you can reassign it to a different flow (a chained task
  only to a flow of its chain); once work starts, the flow locks.

---

## Agents browser

The agents browser (`/agent`, or `/agent/<id>`) lists every composed
[agent](../concepts/agents.md) in the sidebar with its title and description.

### Of this project

The first page shows the agents that this project works with, and what it sets for
each on top of its flow. **Change** opens the form:

- **Model, effort and prompt cache** of a subagent. An agent that you start by a
  command runs on the session's own.
- **Lessons**, one on each line. They go to the end of the agent's text. Those at
  **All agents** go to every one of them.

What you save lies in `insightFlow/tuning.json`, and the agents' files are written
anew at once. It stays when the flow is installed again. In the terminal,
[`insight-flow tune`](../cli/git-and-flow.md#agents) does the same.

When AI Session Lab (0.7 or newer) is on the same Mac, each agent also shows how its
work goes: runs, results, cost, whether the last two weeks were better or worse than
the four before, and what each change did. A proposal of the lab has two buttons.
**Use it** puts the rule or the setting into the agent, and the lab measures it from
then on. **Not this** turns it down. When you take such a lesson out again, the lab
hears about it. Of a project that the lab keeps without names there is nothing here.

### A definition

:::note 📸 Screenshot pending
_Screenshot to add: an agent detail page with its composition map of modules._
(save as `static/img/dashboard/agents.png`, then embed here)
:::

Selecting an agent shows its **composition map** — the ordered sequence of
[modules](../concepts/modules.md) (sections, includes, MCP servers, hooks,
skills, bundles, and behavior nodes) that compose into the agent's prompt.
Clicking a module node opens an info modal in place. The header shows which
slash command the agent installs as, and **Install** / **Uninstall** buttons
apply the agent's prompt and its modules' artifacts to your project. See the
[shipped agents](../built-ins/default-agents.md) for the defaults you start
with.

---

## Modules browser

The modules browser (`/module`, or `/module/<id>`) is the full
[module](../concepts/modules.md) registry, grouped in the sidebar by **custom**,
**shared**, integrations, and per-agent modules.

:::note 📸 Screenshot pending
_Screenshot to add: a module detail page showing its kind-specific panel and composition map._
(save as `static/img/dashboard/modules.png`, then embed here)
:::

Each module's detail page shows its kind badge, source, and description, plus
kind-specific panels — section body, include reference and preview, MCP config
JSON, hook event/matcher/command, skill content, bundle contents, or a
behavior node's fields. A **referenced by** panel lists the agents that compose
the module, and a composition map ties it all together. Installable kinds
(MCP server, hook, skill, bundle) offer **Install** / **Uninstall** actions.
The [shipped modules](../built-ins/default-modules.md) page documents the
defaults.

---

## Flow / project editor

The flow editor (`/project`, or `/project/<id>`) is the top layer: each named
[flow](../concepts/flows.md), with its agents, lifecycle graph, statuses, entry
points, and install list.

:::note 📸 Screenshot pending
_Screenshot to add: the flow editor with the lifecycle graph and the sidebar of agents and installed modules._
(save as `static/img/dashboard/project.png`, then embed here)
:::

- **Flows** — every flow is listed in the sidebar. The one that the project works
  with is marked _in use_; **Use in this project** on another one switches to it
  (the same as `insight-flow use-flow <id>`). Custom flows can be deleted, set as the
  binding default, or duplicated as a starting point for a new one.
- **Agents** — the flow's agent set, with its **entry agents** (start points)
  marked ★.
- **Flow graph** — a map of the lifecycle: nodes are agents, edges are the
  handovers between statuses, and dashed nodes are the subagents that an agent
  calls, such as the roles of the [Delivery team](../flow/delivery.md). In **edit flow** mode you can drag nodes, wire
  edges (picking the trigger status for each), and manage **custom states**
  that alias onto the canonical task statuses.
- **Install list** — the modules installed in this flow, with **Install this
  flow** / **Uninstall** to apply or remove the flow's MCP servers, hooks, and
  skills.

New flows are created from `/project/new`. The shipped default ejects to a
custom copy the first time you save edits to it, and can be reverted to the
shipped version.

---

## Activity feed

When the activity engine is enabled, the board surfaces a live feed of what
Claude is doing.

:::note 📸 Screenshot pending
_Screenshot to add: the activity feed showing the live Claude status and an event timeline._
(save as `static/img/dashboard/activity.png`, then embed here)
:::

- **Live Claude status** — a status chip reflects whether the agent is
  **active**, **idle**, **awaiting permission**, or **done**. The same signal
  drives the page-title glyph on the project dashboard; sound and desktop
  notifications fire from the [hub](../built-ins/master-server.md), not here.
- **Event timeline** — a stream of activity events (tool use, status changes)
  rendered as they arrive, filtered by the configured verbosity.

Everything here arrives over the same **server-sent-events** stream the rest of
the dashboard uses, so the feed is live without a refresh. Enabling the engine
is a one-line change in [`taskflow.config.json`](../configuration.md); when it
is off, the dashboard falls back to a static recent-activity timeline.
