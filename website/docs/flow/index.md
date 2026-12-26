---
title: Flows
sidebar_label: Overview
sidebar_position: 1
---

# The flows that insight-flow ships

A **flow** defines the lifecycle a task moves through — the set of statuses it can
hold and which [agent](../agents/index.md) acts at each boundary. insight-flow
ships two for everyday work:

| Flow | Id | How you work with it |
| --- | --- | --- |
| **[Delivery team](./delivery.md)** | `delivery` | You talk to a Leader. It runs a Designer, Developer, Tester, Reviewer and Documenter; a Release master merges after your yes. **New projects start with it.** |
| **[Step by step](#step-by-step)** | `default` | You run each step with its own command: `/task-analyze`, `/taskmaster`, `/task-implement`, `/task-review`, … |

You can reassign a task to another flow (`insight-flow set-flow`; a task in a
[chain](../cli/git-and-flow.md#chains-flow--flow) can only move to a flow of its
chain) or make a
different flow the default for new tasks (`insight-flow set-default-flow`), but the
Delivery team is what a new project gets. To switch a whole project, click **Use in this
project** on the flow's page in the dashboard, or run `insight-flow use-flow <id>`. You
can also [write your own flow](../guides/custom-flow.md).

## Step by step

The built-in flow with the id **`default`** covers the full path from a fresh task to a
merged, done change, plus side-paths for post-approval changes and production
incidents. The rest of this page, and the pages about statuses, transitions, change
requests and incidents, describe this one.

## The happy path

```
ready → in-progress → implemented → reviewing → approved → pushed → merged → done
```

Each arrow is a transition performed by an agent calling a CLI lifecycle command
(for example `implement-start`, `review-end`, `merge`). When a review finds
problems, the task branches into the fix loop instead of moving forward.

## The fix loop

```
reviewing ──fix-needed──▶ fixing ──▶ fixed ──▶ (re-review)
```

A `fix-needed` verdict (from AI or human review) sends the task to
`task-review-fix`, which applies fixes and returns it to review.

## Side-flows

- **Change requests** — after a task is `done`, a human can request post-delivery
  changes: `request-changes → changes-requested → changes-implementing →
  changes-implemented`. See [Change-request flow](./change-request-flow.md).
- **Incidents** — production problems are tracked on the owning task with their own
  status machine. See [Incident flow](./incident-flow.md).

## In this section

- **[Delivery team](./delivery.md)** — the flow of new projects.
- **[Statuses](./statuses.md)** — every task status, with meaning.
- **[Transitions & agents](./transitions.md)** — who moves the task where.
- **[Change-request flow](./change-request-flow.md)** — post-approval changes.
- **[Incident flow](./incident-flow.md)** — production incident tracking.

:::note Source of truth
The step-by-step flow is defined in `packages/taskflow/src/agents/project/default.json`;
the canonical status list lives in `packages/taskflow/src/core/statuses.ts`.
:::
