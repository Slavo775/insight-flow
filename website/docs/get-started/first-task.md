---
title: Your first task
sidebar_label: Your first task
sidebar_position: 3
---

# Your first task

One task from your first words to the merge, with the
[Delivery team](../flow/delivery.md) that every new project gets.

## 1. Say what you want

```
/task-leader Orders can be exported to CSV
```

The Leader reads the project's rules and docs, looks for a task that solved the same
thing before, and challenges the idea: is this the real need, is there a simpler way?
It asks you only what it can't find out. Then it writes the task with a list of what
must hold when it is done, and asks for **one yes** to what will leave your computer:
the branch, the pull request and the comments on it.

## 2. Watch it, or do something else

The Leader calls the roles one after another. On the dashboard the task moves through
_in development_, _in testing_, _in review_ and _in docs_, and the map on its page marks
who has it. A rejected task goes back to its author with the findings.

The team stops and asks you when a decision is yours, and after the third failed round.

## 3. Merge

When the Leader reports that the task is ready:

```
/task-release-master N00
```

The Release master checks everything once more on the newest commit, shows you the pull
request with its checks and verdicts, and merges after your yes. Then it closes the task
and writes down how it was solved, so that the next search finds it.

## Where to next

- [The Delivery team](../flow/delivery.md): every command, role and status.
- Would you rather run each step yourself? Use the
  [step-by-step flow](../flow/index.md#step-by-step).
