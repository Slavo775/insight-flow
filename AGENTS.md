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
