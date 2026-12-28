import { existsSync, readFileSync, fstatSync } from "node:fs";
import { resolveConfig, getMasterPath } from "../core/config.js";
import { jsonFileStorage } from "../core/storage-port.js";
import {
  resolvePackageAsset,
  resolveProjectRoot,
  TaskflowProjectNotFoundError,
} from "../core/paths.js";
import { TaskflowValidationError } from "../core/schema/index.js";
import { InvalidStatusTransitionError } from "../core/set-status.js";
import { flushObservability } from "../core/observability/langfuse.js";
import { initProject } from "../agents/init/index.js";
import { startServer } from "../dashboard/server/index.js";
import { runMaster } from "../master/index.js";
import { cmdCreate } from "./commands/create.js";
import { cmdStatus } from "./commands/status.js";
import { cmdImplementStart, cmdImplementEnd } from "./commands/implement.js";
import { cmdReviewStart, cmdReviewEnd } from "./commands/review.js";
import { cmdFixStart, cmdFixEnd } from "./commands/fix.js";
import { cmdPush, cmdMrUpdate, cmdMerge, cmdDone } from "./commands/push.js";
import { cmdSetFlow } from "./commands/set-flow.js";
import { cmdRename } from "./commands/rename.js";
import { cmdSetDefaultFlow } from "./commands/set-default-flow.js";
import { cmdAdvance } from "./commands/advance.js";
import { cmdSetChain } from "./commands/set-chain.js";
import { cmdChainAdvance } from "./commands/chain-advance.js";
import {
  cmdCurrent,
  cmdList,
  cmdStats,
  cmdNext,
  cmdNextReview,
  cmdNextFix,
} from "./commands/query.js";
import {
  cmdChangeRequest,
  cmdChangeStart,
  cmdChangeEnd,
  cmdNextChange,
} from "./commands/change.js";
import {
  cmdIncidentCreate,
  cmdIncidentStatus,
  cmdIncidentResolve,
  cmdIncidentList,
} from "./commands/incident.js";
import { cmdMigrate, cmdMigrateReviews } from "./commands/migrate.js";
import { cmdMigrateLayout } from "./commands/migrate-layout.js";
import { cmdUpdate } from "./commands/update.js";
import { cmdPromptBuild } from "./commands/prompt-build.js";
import { cmdShow } from "./commands/show.js";
import {
  cmdBulkUi,
  cmdBulkUiAdd,
  cmdBulkUiList,
  cmdBulkUiRemove,
  cmdBulkRegister,
  cmdBulkUnregister,
  cmdBulkDown,
  cmdBulkInit,
  cmdBulkPromptBuild,
} from "./commands/batch-ui.js";
import { cmdInstallActivityHook } from "./commands/install-activity-hook.js";
import { cmdInstallFlow } from "./commands/install-flow.js";
import { cmdUseFlow } from "./commands/use-flow.js";
import { cmdInstallLifecycleHooks } from "./commands/install-lifecycle-hooks.js";
import { cmdMigrateHooks } from "./commands/migrate-hooks.js";
import { cmdNotify } from "./commands/notify.js";
import { cmdTrustHooks } from "./commands/trust-hooks.js";
import { cmdLogActivity } from "./commands/log-activity.js";
import { cmdLogEvent } from "./commands/log-event.js";
import { cmdAtWork } from "./commands/at-work.js";
import { cmdTune } from "./commands/tune.js";
import { cmdMcp } from "./commands/mcp.js";
import {
  parseCursorStdin,
  cursorEventToDerived,
  type ParsedCursorPayload,
} from "../agents/hook-parse.js";
import type { ParsedArgs } from "../core/types.js";

function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { _: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith("--")) {
        parsed[key] = true;
      } else {
        parsed[key] = next;
        i++;
      }
    } else {
      (parsed._ as string[]).push(args[i]);
    }
  }
  return parsed;
}

function printHelp(): void {
  console.log(`
  insight-flow — Workbench for AI task workflows

  USAGE
    insight-flow                          Launch dashboard (dev server)
    insight-flow <command> [options]      Run a task command

  COMMANDS
    init [--flow delivery|default] [--force] [--examples] [--editor claude|cursor|all]  Initialize insight-flow in current project. A new project gets the Delivery flow (/task-leader runs a team); --flow default picks the step-by-step commands instead. (--force overwrites existing files; --examples adds commented config examples; --editor picks scaffolding targets, default auto-detect)
    use-flow <flow-id> [--force] [--no-hooks]  Switch this project to a flow: install it, bind new tasks to it, update CLAUDE.md. 'use-flow delivery' is the Leader and the team, 'use-flow default' the step-by-step commands. Run it again after an update of insight-flow
    tune [<agent>] [--model m] [--effort e] [--cache 1h] [--lesson "..."] [--forget <n>] [--json]  What this project sets for its agents: list it, or change it for one ('*' for all). 'default' takes a setting back. It stays when the flow is installed again
    ui [--port 6006]                      Launch dashboard server
    master [--port 6100]                  Launch the multi-project overview server (folded in; formerly insight-flow-master)
    mcp                                   Run the composer MCP server over stdio (list/create/edit/install/uninstall/delete modules·agents·flows; chains: no install). Register in .mcp.json as { "command": "insight-flow", "args": ["mcp"] }

    create --title "..." [--type feat] [--priority high] [--tags a,b] [--with-analysis] [--chain <chainId>]
    status --id Nxx --status <status> [--by agent]
    list [--status ready]
    current
    show --id Nxx [--summary] [--spec]   Print task JSON; --summary returns lean fields, --spec includes TASK.md + CHECKLIST.md content
    stats [--tokens]                     Aggregate stats; --tokens reports tokensUsed trends per type/priority
    next [--with-spec]                   Pick next actionable task; --with-spec inlines TASK.md + CHECKLIST.md in the response
    next-review [--with-spec]            Pick next reviewable task; --with-spec as above
    next-fix [--with-spec]               Pick next fix-needed task; --with-spec as above
    next-change

    implement-start --id Nxx
    implement-end --id Nxx --files "a.ts,b.ts"

    review-start --id Nxx [--type ai|human] [--by reviewer]
    review-end --id Nxx --verdict approved|fix-needed [--comment "..."]

    fix-start --id Nxx
    fix-end --id Nxx --files "a.ts" [--comment "..."]

    push --id Nxx --commit abc123 --message "..." [--branch name]
    mr-update --id Nxx --url "https://..."
    set-flow --id Nxx --flow <flowId>    Reassign a task's flow (ready-only; N117)
    rename --id Nxx [--title "..."] [--type t] [--priority p]   Update a task's title/type/priority (N170)
    set-default-flow --flow <flowId>     Make a flow the binding default for new tasks (N167)
    advance --id Nxx --agent <agentId>   Advance via the agent's flow transition (N133)
    set-chain --id Nxx --chain <chainId|none>   Bind/clear a task's chain of flows (ready-only; N267)
    chain-advance --id Nxx [--to <flowId>] [--by <agent>]   At a terminal status, move a chained task into the next flow at 'ready' (N267)
    merge --id Nxx
    done --id Nxx

    change-request --id Nxx --description "..."
    change-start --id Nxx
    change-end --id Nxx --files "a.ts" [--comment "..."]

    incident-create --id Nxx --title "..." --severity critical
    incident-status --id Nxx --incident INC-001 --status investigating
    incident-resolve --id Nxx --incident INC-001 --rootCause "..." --fix "..."
    incident-list [--id Nxx]

    migrate                               Migrate from legacy tracker.json
    migrate-reviews                       Split inline reviews/incidents into per-task side files (run once after upgrade)
    migrate-layout [--dry-run] [--fix-strays]  Move workTasks/ + .events into the consolidated insightFlow/ root (idempotent; N100). --fix-strays removes empty/scaffold-only doubled workTasks/workTasks/ dirs (N141)
    prompt-build [--apply]                Print or apply enforcement block from taskflow.config.json
    prompt-build --compose [<agent-id>] [--out <dir>]  Compose role MD from agent-module definitions (N88 spike)
    install-flow <flow-id> [--force]      Install a built-in or custom flow (commands + subagents + mcp-server + hooks) into the project — e.g. 'install-flow default' for the standard task lifecycle, or 'install-flow composer-authoring' (idempotent)
    install-activity-hook [--force]       Install the Claude Code PostToolUse hook so the activity panel receives events (idempotent; refuses when activityEngine.enabled is false unless --force)
    install-lifecycle-hooks [--bin <path>] Install lifecycle event hooks (SessionStart, UserPromptSubmit, Stop, PreToolUse, PostToolUse, PermissionRequest) into .claude/settings.json (idempotent)
    migrate-hooks [--bin <path>]          Refresh hook scripts after upgrading the package; bumps taskflow.config.json.hooksVersion (idempotent)
    notify "<message>" [--title <t>] [--project <p>]   Fire an OS notification (fire-and-forget; respects notifications.cli)
    trust-hooks [--yes] [--force]                       Review + approve this project's events.hooks shell commands (required before they run)
    log-activity "<message>"                            Emit free-form narrative to the activity feed (no-op when activityEngine.enabled is false)
    log-event <type> [--task Nxx] [--data <json>]       Emit a typed lifecycle event (mandatory: start|done; optional: active|idle|edit-start|edit-end|research-start|research-end|review-start|review-end|git-start|git-end)
    at-work [--on|--off] [--profile <name>] [--json]    Who works on what now: each Claude Code session on this computer, its agent, subagents and task. --on adds one small script to your Claude Code profiles, --off takes it away
    hook <ClaudeHookEventName> [--data <json>]          Sugar for log-event --source hook --hook-name <raw> (N68; accepts Stop|Notification|PreToolUse|PostToolUse|SessionStart|SessionEnd|UserPromptSubmit|SubagentStop|PermissionRequest)

    bulk-register                         Register this folder for bulk ops (reads taskflow.config.json)
    bulk-unregister                       Unregister this folder
    bulk-down                             Stop all servers started by the last bulk-ui run
    bulk-ui [--no-open]                   Launch dashboards for multiple projects (interactive multi-select)
    bulk-ui --add "<label>" <path>        Register a project by explicit path
    bulk-ui --remove "<label>"            Remove a registered project by label
    bulk-ui --list                        List all registered projects
    bulk-init [--force] [--examples] [--editor claude|cursor|all]  Re-init registered projects (per-project config.editor unless overridden)
    bulk-prompt-build                     Re-sync role files in all (or selected) registered projects
    (deprecated aliases: ui-batch-register / ui-batch-unregister / ui-batch-down / batch-ui → bulk-*)

    update                                Update the global insight-flow install (npm i -g insight-flow@latest)
    help                                  Show this help
    version                               Show version
`);
}

const args = process.argv.slice(2);
let command = args[0];
const opts = parseArgs(args.slice(1));

// N78: the batch / ui-batch command family was renamed to `bulk-*`. The old
// names keep working as deprecated aliases for one release — warn on stderr,
// then dispatch to the canonical command.
const DEPRECATED_COMMAND_ALIASES: Record<string, string> = {
  "ui-batch-register": "bulk-register",
  "ui-batch-unregister": "bulk-unregister",
  "ui-batch-down": "bulk-down",
  "batch-ui": "bulk-ui",
};
if (command && DEPRECATED_COMMAND_ALIASES[command]) {
  const canonical = DEPRECATED_COMMAND_ALIASES[command];
  process.stderr.write(`⚠ "${command}" is deprecated — use "${canonical}".\n`);
  command = canonical;
}

async function run(): Promise<void> {
  // Commands that don't need master.json
  if (!command || command === "ui") {
    // N210 — bare `insight-flow` with no project opens the global home base
    // (the master), where you can create a project from the UI — instead of
    // erroring "run init first". Explicit `ui` keeps the project-dashboard path.
    if (!command) {
      let inProject = true;
      try {
        resolveProjectRoot();
      } catch (err) {
        // Only "no project found" routes to the home base; a genuinely broken
        // project (e.g. malformed config) should surface, not be masked.
        if (!(err instanceof TaskflowProjectNotFoundError)) throw err;
        inProject = false;
      }
      if (!inProject) {
        const port = opts.port ? parseInt(opts.port as string, 10) : undefined;
        await runMaster(port);
        return;
      }
    }
    const config = resolveConfig();
    const port = opts.port ? parseInt(opts.port as string, 10) : undefined;
    startServer(config, port);
  } else if (command === "init") {
    const yesFlag = !!(opts.yes || opts.y) || (opts._ as string[]).includes("-y");
    const editor = typeof opts.editor === "string" ? opts.editor : undefined;
    // N213 — --register-hub / --no-register-hub force the hub opt-in
    // non-interactively; omit to be prompted (default No).
    const registerHub = opts["register-hub"] ? true : opts["no-register-hub"] ? false : undefined;
    const initResult = await initProject(process.cwd(), !!opts.force, {
      examples: !!opts.examples,
      yes: yesFlag,
      editor,
      registerHub,
      flow: typeof opts.flow === "string" ? opts.flow : undefined,
    });
    // N275 blocker 2 — report kept (differing) command/role files on the CLI path
    // too (previously only the hub endpoint surfaced them), so a consumer knows a
    // customized command was preserved and can re-init with --force to upgrade it.
    if (initResult.conflicts.length) {
      console.log(
        `\n[init] ${initResult.conflicts.length} existing file(s) kept (differ from insight-flow's output):`,
      );
      for (const c of initResult.conflicts) console.log(`  - ${c}`);
      console.log("  Re-run with --force to overwrite them (this also replaces your role edits).");
    }
  } else if (command === "master") {
    const port = opts.port ? parseInt(opts.port as string, 10) : undefined;
    await runMaster(port);
  } else if (command === "mcp") {
    // N188 — composer MCP server over stdio. Must not emit anything else on
    // stdout (it would corrupt the protocol stream).
    await cmdMcp();
  } else if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
  } else if (command === "version" || command === "--version" || command === "-v") {
    const pkgPath = resolvePackageAsset("package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version: string };
    console.log(`insight-flow ${pkg.version}`);
  } else if (command === "update") {
    cmdUpdate();
  } else if (command === "migrate") {
    const config = resolveConfig();
    cmdMigrate(config);
  } else if (command === "migrate-reviews") {
    const config = resolveConfig();
    cmdMigrateReviews(config);
  } else if (command === "migrate-layout") {
    const config = resolveConfig();
    cmdMigrateLayout(config, opts);
  } else if (command === "prompt-build") {
    const config = resolveConfig();
    cmdPromptBuild(config, opts);
  } else if (command === "install-activity-hook") {
    const config = resolveConfig();
    cmdInstallActivityHook(config, opts);
  } else if (command === "install-lifecycle-hooks") {
    cmdInstallLifecycleHooks(opts);
  } else if (command === "install-flow") {
    cmdInstallFlow(opts);
  } else if (command === "use-flow") {
    cmdUseFlow(opts);
  } else if (command === "migrate-hooks") {
    cmdMigrateHooks(opts);
  } else if (command === "notify") {
    const config = resolveConfig();
    cmdNotify(config, opts);
  } else if (command === "trust-hooks") {
    const config = resolveConfig();
    cmdTrustHooks(config, opts);
  } else if (command === "log-activity") {
    const config = resolveConfig();
    cmdLogActivity(config, opts);
  } else if (command === "log-event") {
    const config = resolveConfig();
    cmdLogEvent(config, opts);
  } else if (command === "at-work") {
    cmdAtWork(opts);
  } else if (command === "tune") {
    cmdTune(opts);
  } else if (command === "hook") {
    // N68: `insight-flow hook <RawClaudeHookEvent>` — sugar around
    // `insight-flow log-event <derived> --source hook --hook-name <raw>`.
    // The server's `/log/events` ingestion already keys off the raw hookName
    // for status derivation; the derived type stays meaningful for the
    // legacy per-task events.json + activity log.
    const config = resolveConfig();
    const raw = (opts._ as string[])[0];
    if (!raw) {
      process.stderr.write("usage: insight-flow hook <ClaudeHookEventName>\n");
      process.exit(1);
    }
    if (opts.provider === "cursor") {
      // N77: Cursor hook scripts pipe Cursor's stdin JSON; parse it here (not
      // in bash), map the camelCase Cursor event → derived type, and tag the
      // event --provider cursor. The raw Cursor name is kept as hook-name so
      // statusFromEvent can derive status from it.
      const derived = cursorEventToDerived(raw);
      let parsed: ParsedCursorPayload = { data: {} };
      try {
        // Only read stdin when it's a pipe / socket / file (all reach EOF when
        // the writer closes) — never a tty, which would block the hook waiting
        // for input. (Node uses socketpairs for stdio pipes on some platforms.)
        const st = fstatSync(0);
        if (st.isFIFO() || st.isFile() || st.isSocket()) {
          parsed = parseCursorStdin(readFileSync(0, "utf-8"));
        }
      } catch {
        /* fail-soft: a bad/empty payload must never break the hook */
      }
      cmdLogEvent(config, {
        ...opts,
        _: [derived, ...(opts._ as string[]).slice(1)],
        source: "hook",
        "hook-name": raw,
        ...(parsed.sessionId ? { "session-id": parsed.sessionId } : {}),
        ...(Object.keys(parsed.data).length ? { data: JSON.stringify(parsed.data) } : {}),
      });
    } else {
      const RAW_TO_DERIVED: Record<string, string> = {
        SessionStart: "session-start",
        SessionEnd: "session-end",
        Stop: "agent-idle",
        SubagentStop: "subagent-done",
        Notification: "notification",
        PreToolUse: "tool-requested",
        PostToolUse: "tool-approved",
        UserPromptSubmit: "agent-active",
        PermissionRequest: "approval-required",
      };
      const derived = RAW_TO_DERIVED[raw] ?? "notification";
      cmdLogEvent(config, {
        ...opts,
        _: [derived, ...(opts._ as string[]).slice(1)],
        source: "hook",
        "hook-name": raw,
      });
    }
  } else if (command === "bulk-register") {
    cmdBulkRegister();
  } else if (command === "bulk-unregister") {
    cmdBulkUnregister();
  } else if (command === "bulk-down") {
    cmdBulkDown();
  } else if (command === "bulk-ui") {
    if (opts.list) {
      cmdBulkUiList();
    } else if (opts.add) {
      cmdBulkUiAdd(opts);
    } else if (opts.remove) {
      cmdBulkUiRemove(opts);
    } else {
      await cmdBulkUi(opts);
    }
  } else if (command === "bulk-init") {
    await cmdBulkInit(opts);
  } else if (command === "bulk-prompt-build") {
    await cmdBulkPromptBuild(opts);
  } else {
    // All other commands need master.json
    const config = resolveConfig();
    const masterPath = getMasterPath(config);

    if (!existsSync(masterPath)) {
      console.error("No insight-flow project found. Run 'insight-flow init' first.");
      process.exit(1);
    }

    const master = jsonFileStorage.loadMaster(config);

    switch (command) {
      case "create":
        cmdCreate(config, master, opts);
        break;
      case "status":
        cmdStatus(config, master, opts);
        break;
      case "implement-start":
        cmdImplementStart(config, master, opts);
        break;
      case "implement-end":
        cmdImplementEnd(config, master, opts);
        break;
      case "review-start":
        cmdReviewStart(config, master, opts);
        break;
      case "review-end":
        cmdReviewEnd(config, master, opts);
        break;
      case "fix-start":
        cmdFixStart(config, master, opts);
        break;
      case "fix-end":
        cmdFixEnd(config, master, opts);
        break;
      case "push":
        cmdPush(config, master, opts);
        break;
      case "mr-update":
        cmdMrUpdate(config, master, opts);
        break;
      case "set-flow":
        cmdSetFlow(config, master, opts);
        break;
      case "rename":
        cmdRename(config, master, opts);
        break;
      case "set-default-flow":
        cmdSetDefaultFlow(opts);
        break;
      case "advance":
        cmdAdvance(config, master, opts);
        break;
      case "set-chain":
        cmdSetChain(config, master, opts);
        break;
      case "chain-advance":
        cmdChainAdvance(config, master, opts);
        break;
      case "merge":
        cmdMerge(config, master, opts);
        break;
      case "done":
        cmdDone(config, master, opts);
        break;
      case "current":
        cmdCurrent(config, master);
        break;
      case "show":
        cmdShow(config, master, opts);
        break;
      case "list":
        cmdList(config, master, opts);
        break;
      case "stats":
        cmdStats(config, master, opts);
        break;
      case "next":
        cmdNext(config, master, opts);
        break;
      case "next-review":
        cmdNextReview(config, master, opts);
        break;
      case "next-fix":
        cmdNextFix(config, master, opts);
        break;
      case "change-request":
        cmdChangeRequest(config, master, opts);
        break;
      case "change-start":
        cmdChangeStart(config, master, opts);
        break;
      case "change-end":
        cmdChangeEnd(config, master, opts);
        break;
      case "next-change":
        cmdNextChange(config, master);
        break;
      case "incident-create":
        cmdIncidentCreate(config, master, opts);
        break;
      case "incident-status":
        cmdIncidentStatus(config, master, opts);
        break;
      case "incident-resolve":
        cmdIncidentResolve(config, master, opts);
        break;
      case "incident-list":
        cmdIncidentList(config, master, opts);
        break;
      default:
        console.error(`Unknown command: ${command}`);
        console.error("Run 'insight-flow help' for usage.");
        process.exit(1);
    }
  }

  // N157 — deliver any scheduled Langfuse exports before the short-lived CLI
  // process exits. No-op when observability is disabled (nothing scheduled).
  await flushObservability();
}

run().catch((err) => {
  if (
    err instanceof TaskflowValidationError ||
    err instanceof TaskflowProjectNotFoundError ||
    err instanceof InvalidStatusTransitionError
  ) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
  throw err;
});
