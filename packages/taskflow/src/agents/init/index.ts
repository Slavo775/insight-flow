import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  copyFileSync,
  readdirSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { TaskflowConfig } from "../../core/types.js";
import { findHubProjectByPath, upsertHubProject, assignHubPort } from "../../core/global-config.js";
import { resolvePackageAsset, resolveFlowRoot } from "../../core/paths.js";
import { applyAgentExtensions } from "../agents.js";
import {
  installActivityHook,
  installEnrichmentHooks,
  installLifecycleHooks,
} from "../activity-hook.js";
import { installNotifyHook } from "../notify-hook.js";
import { applyEnforcement } from "../../cli/commands/prompt-build.js";
import { installFlow } from "../../cli/commands/install-flow.js";
import {
  DEFAULT_PROJECT,
  DELIVERY_PROJECT,
  isBuiltinProjectId,
  NEW_PROJECT_FLOW,
} from "../project.js";
import { ForeignFilesError, ignoreInGit, switchFlow } from "../switch-flow.js";
import { buildSkillList, selectProviders, type ProviderContext } from "./providers/index.js";

async function promptUser(question: string, defaultYes: boolean): Promise<boolean> {
  if (!process.stdout.isTTY) return defaultYes;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      const a = answer.trim().toLowerCase();
      if (a === "") resolve(defaultYes);
      else resolve(a === "y" || a === "yes");
    });
  });
}

function lifecycleHooksRegistered(cwd: string): boolean {
  const candidates = [".claude/settings.local.json", ".claude/settings.json"];
  for (const rel of candidates) {
    const path = resolve(cwd, rel);
    if (!existsSync(path)) continue;
    let raw: string;
    try {
      raw = readFileSync(path, "utf-8");
    } catch {
      continue;
    }
    if (raw.includes("lifecycle-session-start.sh")) return true;
  }
  return false;
}

export async function initProject(
  cwd: string = process.cwd(),
  force: boolean = false,
  options: {
    examples?: boolean;
    yes?: boolean;
    editor?: string;
    registerHub?: boolean;
    // N222 — explicit install choices (from the hub "New project" modal). When
    // set they override the interactive/default answers; when undefined the
    // existing default/prompt behavior applies.
    lifecycle?: boolean;
    activity?: boolean;
    // The flow the project works with: "delivery" (what a new project gets) or
    // "default" (the step-by-step lifecycle). Given for a project that exists, it
    // switches that project. Left out, an existing project keeps its flow.
    flow?: string;
    // Built-in flows to install in addition to the default scaffold (e.g.
    // "composer-authoring"), via the shared installFlow engine.
    installFlows?: string[];
  } = {},
): Promise<{ flowErrors: { id: string; error: string }[]; conflicts: string[] }> {
  // N222 — collected so a caller (the hub "New project" endpoint) can surface a
  // requested flow that failed to install, instead of reporting silent success.
  const flowErrors: { id: string; error: string }[] = [];
  // N236 — files skipped because an existing one has different content (name
  // conflicts on an in-place init). Surfaced to the caller.
  const conflicts: string[] = [];
  // Validate an explicit --editor *before* any writes so an unknown value fails
  // closed without leaving a partial config (preserves N75 behavior; the actual
  // provider selection — incl. config.editor precedence — happens after load).
  if (options.editor && !["claude", "cursor", "all"].includes(options.editor)) {
    console.error(`Unknown --editor "${options.editor}". Use claude | cursor | all.`);
    return { flowErrors, conflicts };
  }
  if (options.flow && ![DEFAULT_PROJECT.id, DELIVERY_PROJECT.id].includes(options.flow)) {
    console.error(
      `Unknown --flow "${options.flow}". Use ${DELIVERY_PROJECT.id} | ${DEFAULT_PROJECT.id}.`,
    );
    return { flowErrors, conflicts };
  }
  const configPath = resolve(cwd, "taskflow.config.json");

  // 1. Write config. insight-flow ships zero technology assumptions — when
  // `options.examples` is true we add commented `agents.extend` stubs so
  // the user has a starting template for wiring up their stack's commands.
  // See CLAUDE.md "Extending agents with project-specific commands".
  let config: TaskflowConfig = {
    workDir: "workTasks",
    shardSize: 10,
    projectName: inferName(cwd),
    rolesDir: ".claude/roles",
    server: { port: 6006 },
    activityEngine: { enabled: true, logFile: ".taskflow-activity.jsonl", maxEvents: 200 },
    notifications: { browser: true, cli: true },
  };

  let onDiskConfig: Partial<TaskflowConfig> | null = null;
  const configExisted = existsSync(configPath);

  if (configExisted) {
    console.log("taskflow.config.json already exists, skipping config creation.");
    try {
      onDiskConfig = JSON.parse(readFileSync(configPath, "utf-8")) as Partial<TaskflowConfig>;
      config = { ...config, ...onDiskConfig };
    } catch {
      // ignore parse errors
    }
  } else {
    // Persist an explicit --editor choice into the new config so future
    // (bulk-)init runs honor it without re-passing the flag.
    if (options.editor) {
      config.editor = options.editor as "claude" | "cursor" | "all";
    }
    // The team of the Delivery flow lives in `.claude/`, so a project for Cursor alone
    // starts step by step unless somebody asks for the team.
    const withClaude = selectProviders(cwd, options.editor).some((p) => p.id === "claude");
    const flow = options.flow ?? (withClaude ? NEW_PROJECT_FLOW : DEFAULT_PROJECT.id);
    config.flows = { defaultFlow: flow, byType: {} };
    const body = options.examples
      ? buildConfigWithExamples(config)
      : JSON.stringify(config, null, 2) + "\n";
    writeFileSync(configPath, body);
    console.log(
      options.examples
        ? "Created taskflow.config.json with commented config examples"
        : "Created taskflow.config.json",
    );
  }

  // A project whose config names no flow was made before there was a choice: it works
  // step by step, and stays that way until somebody switches it.
  const flowId = options.flow ?? config.flows?.defaultFlow ?? DEFAULT_PROJECT.id;
  const team = flowId === DELIVERY_PROJECT.id;

  // Resolve which editor providers to scaffold. Precedence (N78):
  // --editor flag → config.editor → auto-detect (.claude/.cursor) → claude.
  const editorChoice = options.editor ?? config.editor;
  let providers;
  try {
    providers = selectProviders(cwd, editorChoice);
  } catch (err) {
    console.error((err as Error).message);
    return { flowErrors, conflicts };
  }
  const claudeSelected = providers.some((p) => p.id === "claude");
  console.log(`insight-flow init — editors: ${providers.map((p) => p.id).join(", ")}`);

  // 2. Create the tasks dir + master.json. New projects are born on the
  //    consolidated insightFlow/ layout (N101); a project that already has a
  //    legacy <workDir>/ keeps it — `insight-flow migrate-layout` moves it.
  const flowRoot = resolveFlowRoot(cwd, config.workDir);
  const legacyExists = flowRoot.layout === "legacy" && existsSync(flowRoot.tasksDir);
  const workDir = legacyExists ? flowRoot.tasksDir : resolve(cwd, "insightFlow", "workTasks");
  if (legacyExists) {
    console.log(
      `Legacy ${config.workDir}/ layout detected — keeping it. Run 'insight-flow migrate-layout' to move to insightFlow/.`,
    );
  }
  if (!existsSync(workDir)) {
    mkdirSync(workDir, { recursive: true });
    console.log("Created insightFlow/workTasks/");
  }

  const masterPath = resolve(workDir, "master.json");
  if (!existsSync(masterPath)) {
    const master = {
      meta: {
        nextId: 0,
        currentTaskId: null,
        nextIncidentId: 1,
        shards: ["tasks-N00-N09.json"],
      },
    };
    writeFileSync(masterPath, JSON.stringify(master, null, 2) + "\n");

    const shard = { range: { from: 0, to: 9 }, tasks: [] as unknown[] };
    writeFileSync(resolve(workDir, "tasks-N00-N09.json"), JSON.stringify(shard, null, 2) + "\n");
    console.log("Created master.json + initial shard");
  }

  // 3. Build the canonical skill set + the context shared by every provider.
  const agentsConfig = config.agents;
  const customAgents = agentsConfig?.custom ?? [];
  const skills = buildSkillList(customAgents);
  const providerCtx: ProviderContext = { cwd, config, skills, customAgents, force, conflicts };

  // 4. Claude-specific role infrastructure: role templates, agent extensions,
  //    and AGENT_ENFORCEMENT.md. These use the `.claude/roles` @-include
  //    mechanism, so they only apply when the claude provider is selected —
  //    cursor embeds the role body directly in each SKILL.md and needs none of it.
  //    They belong to the step-by-step flow; the Delivery flow brings its own rules.
  if (claudeSelected && !team) {
    // 4a. Copy role templates (per file, so we can report created vs skipped).
    const rolesDir = resolve(cwd, config.rolesDir);
    const templateRolesDir = resolvePackageAsset("templates/roles");

    if (existsSync(templateRolesDir)) {
      if (!existsSync(rolesDir)) {
        mkdirSync(rolesDir, { recursive: true });
      }
      const entries = readdirSync(templateRolesDir).filter((f) => f.endsWith(".md"));
      let created = 0;
      let skipped = 0;
      for (const file of entries) {
        const dest = resolve(rolesDir, file);
        if (!force && existsSync(dest)) {
          skipped++;
        } else {
          copyFileSync(resolve(templateRolesDir, file), dest);
          created++;
        }
      }
      if (created > 0) {
        console.log(
          `Copied ${created} role template${created === 1 ? "" : "s"} to ${config.rolesDir}/`,
        );
      }
      if (skipped > 0) {
        console.log(
          `Skipped ${skipped} existing role file${skipped === 1 ? "" : "s"} in ${config.rolesDir}/`,
        );
      }
    }

    // 4b. Apply agent extensions to the built-in role files.
    // `agents.extend` is deprecated (removed in a future release) but still
    // honored for existing configs — warn once so users migrate off it.
    if (agentsConfig?.extend) {
      console.warn(
        "warning: `agents.extend` is deprecated and will be removed in a future release. " +
          "It still works for now; avoid it for new projects.",
      );
      applyAgentExtensions(resolve(cwd, config.rolesDir), agentsConfig.extend);
    }

    // 4c. Strip WHEN TO NOTIFY block when cli notifications are disabled.
    if (config.notifications?.cli === false) {
      stripWhenToNotify(resolve(cwd, config.rolesDir));
    }

    // 4d. Strip PHASE MARKERS block when phaseMarkers is disabled.
    if (config.activityEngine?.phaseMarkers === false) {
      stripPhaseMarkers(resolve(cwd, config.rolesDir));
    }

    // 4e. Write/update AGENT_ENFORCEMENT.md and patch role file @-references.
    const enforcementResult = applyEnforcement(config, cwd);
    console.log(
      enforcementResult.created ? "Created AGENT_ENFORCEMENT.md" : "Updated AGENT_ENFORCEMENT.md",
    );
  }

  // 5. Render skills + context for every selected editor (the provider seam).
  //    claude → .claude/commands/*.md + CLAUDE.md;
  //    cursor → .cursor/skills/<name>/SKILL.md + AGENTS.md.
  //    A project with the Delivery flow gets both from switchFlow, further down.
  if (!team) {
    for (const provider of providers) {
      provider.writeSkills(providerCtx);
    }
    for (const provider of providers) {
      provider.writeContext(providerCtx);
    }
  }
  // N77: editors with their own hook layer install it here (cursor → .cursor/hooks.json).
  // Claude's hooks are installed by the dedicated installers in the block below.
  for (const provider of providers) {
    provider.writeHooks?.(providerCtx);
  }

  // 6. Interactive prompts + Claude Code hooks (lifecycle / activity / notify).
  //    Hooks are Claude-specific; porting the live-dashboard event streaming to
  //    Cursor is a deferred Phase-2 task (see N75 ANALYSIS.md), so this whole
  //    block only runs when the claude provider is selected.
  let hooks = false;
  if (claudeSelected) {
    const useDefaults = options.yes || !process.stdout.isTTY;
    const lifecycleAlreadyInstalled = configExisted && lifecycleHooksRegistered(cwd);
    const activityAlreadyConfigured =
      configExisted && onDiskConfig?.activityEngine?.enabled !== undefined;

    // Question 1: lifecycle hooks (default yes)
    let installLifecycle = true;
    if (lifecycleAlreadyInstalled) {
      installLifecycle = false; // already installed, skip
    } else if (options.lifecycle !== undefined) {
      installLifecycle = options.lifecycle; // N222 — explicit choice
    } else if (useDefaults) {
      installLifecycle = true;
    } else {
      console.log(
        "\n  Lifecycle hooks write task status changes to events.json (zero token cost).",
      );
      installLifecycle = await promptUser("  Enable task lifecycle events? (Y/n) ", true);
    }

    // Question 2: activity engine (default no)
    let enableActivity = config.activityEngine?.enabled !== false;
    if (activityAlreadyConfigured) {
      enableActivity = config.activityEngine?.enabled !== false; // respect existing
    } else if (options.activity !== undefined) {
      enableActivity = options.activity; // N222 — explicit choice
    } else if (useDefaults) {
      enableActivity = false;
    } else {
      console.log(
        "\n  Activity tracking shows agent phase markers in the dashboard (adds ~50 tokens/turn).",
      );
      enableActivity = await promptUser("  Enable agent activity tracking? (y/N) ", false);
    }

    // Update config on disk if activity enabled and not already configured
    if (!activityAlreadyConfigured && enableActivity) {
      let diskData: Record<string, unknown> = {};
      try {
        diskData = JSON.parse(readFileSync(configPath, "utf-8")) as Record<string, unknown>;
      } catch {
        /* ignore */
      }
      const ae = (diskData.activityEngine ?? {}) as Record<string, unknown>;
      ae.enabled = true;
      diskData.activityEngine = ae;
      writeFileSync(configPath, JSON.stringify(diskData, null, 2) + "\n");
      config.activityEngine = {
        logFile: ".taskflow-activity.jsonl",
        maxEvents: 200,
        ...config.activityEngine,
        enabled: true,
      };
      console.log("Updated taskflow.config.json with activityEngine.enabled: true");
    } else if (!activityAlreadyConfigured && options.activity === false) {
      // N222 review-fix (nb1) — the base config template serializes
      // `enabled: true`; when the user *explicitly* turned activity off (the hub
      // modal), persist `enabled: false` so a later `init` re-run doesn't see it
      // as already-configured-on and silently re-enable the hook.
      let diskData: Record<string, unknown> = {};
      try {
        diskData = JSON.parse(readFileSync(configPath, "utf-8")) as Record<string, unknown>;
      } catch {
        /* ignore */
      }
      const ae = (diskData.activityEngine ?? {}) as Record<string, unknown>;
      ae.enabled = false;
      diskData.activityEngine = ae;
      writeFileSync(configPath, JSON.stringify(diskData, null, 2) + "\n");
      if (config.activityEngine) config.activityEngine.enabled = false;
    }

    // Install lifecycle hooks. The Delivery flow brings the same ones itself.
    hooks = installLifecycle || lifecycleAlreadyInstalled;
    if (installLifecycle && !team) {
      generateLifecycleHooks(cwd);
    }

    // Install activity hooks when enabled
    if (enableActivity) {
      generateActivityHook(cwd, config);
      if (config.activityEngine?.hookEnrichment !== false) {
        generateEnrichmentHooks(cwd, config);
      }
    }

    // 6b. Generate Claude Code Stop hook for automatic OS notifications
    if (config.notifications?.cli !== false) {
      generateNotifyHook(cwd);
    }
  }

  // 6b. The project's flow: the Delivery flow brings its commands, roles and rules and says
  // so in CLAUDE.md. For the step-by-step flow all that is done above, unless the project
  // comes from another one.
  if (team || (options.flow && configExisted)) {
    try {
      const result = switchFlow(flowId, cwd, {
        hooks,
        force,
        config,
        editor: editorChoice,
        say: console.log,
      });
      const written = result.reports.filter((r) => ["created", "updated"].includes(r.action));
      console.log(`Flow "${flowId}": wrote ${written.length} file(s) under .claude/.`);
      if (result.kept.length) {
        const names = result.kept.map((n) => `/${n}`).join(", ");
        console.log(`Left, because they were changed here or other commands use them: ${names}`);
      }
    } catch (err) {
      const msg = (err as Error).message;
      console.error(msg);
      if (err instanceof ForeignFilesError) conflicts.push(...err.files);
      else flowErrors.push({ id: flowId, error: msg });
    }
  }

  // 6c. N222 — install any requested built-in flows (e.g. composer-authoring) on
  // top of the default scaffold, via the shared installFlow engine (writes
  // .claude/commands/*.md + .claude/agents/*.md + .mcp.json). Idempotent; only
  // known built-in flow ids are honored. Editor-agnostic (emits under .claude/).
  for (const flowId of [...new Set(options.installFlows ?? [])]) {
    if (!isBuiltinProjectId(flowId)) {
      const msg = `Unknown flow "${flowId}"`;
      console.error(msg);
      flowErrors.push({ id: flowId, error: msg });
      continue;
    }
    try {
      installFlow(flowId, cwd);
      console.log(`Installed flow "${flowId}".`);
    } catch (err) {
      const msg = (err as Error).message;
      console.error(`Could not install flow "${flowId}": ${msg}`);
      // N222 review-fix (blocker 1) — record it so the caller doesn't report a
      // silent success for a flow the user explicitly requested.
      flowErrors.push({ id: flowId, error: msg });
    }
  }

  // 7. Add .taskflow-activity.jsonl to .gitignore
  for (const entry of ignoreInGit(cwd, [".taskflow-activity.jsonl"])) {
    console.log("Added " + entry + " to .gitignore");
  }

  // 8. N213 — offer to register this project with the master hub, so it shows in
  // the overview / multi-project switcher. Opt-in: default No, and skipped
  // non-interactively unless `--register-hub` (options.registerHub) is set.
  const projectDir = resolve(cwd);
  if (!findHubProjectByPath(projectDir)) {
    // Honor the same non-interactive gate as the prompts above: --yes / no TTY
    // never blocks on a question (default No), unless --register-hub forces it.
    const hubUseDefaults = options.yes || !process.stdout.isTTY;
    const doRegister =
      options.registerHub ??
      (hubUseDefaults
        ? false
        : await promptUser(
            "Register this project with the insight-flow hub (shows it in the master overview)? [y/N] ",
            false,
          ));
    if (doRegister) {
      const port = assignHubPort();
      upsertHubProject({
        id: randomUUID(),
        label: config.projectName,
        path: projectDir,
        port,
        bulkRegistered: true,
        registeredAt: new Date().toISOString(),
      });
      console.log(`Registered with the insight-flow hub (dashboard port ${port}).`);
    }
  }

  console.log(
    team
      ? "\ninsight-flow initialized! Start Claude Code here and type /task-leader with what you need."
      : "\ninsight-flow initialized! Run 'insight-flow create --title \"My task\" --type feat' to create your first task.",
  );
  console.log("Run 'insight-flow' to launch the dashboard.\n");

  return { flowErrors, conflicts };
}

function generateActivityHook(cwd: string, config: TaskflowConfig): void {
  const logFile = config.activityEngine?.logFile || ".taskflow-activity.jsonl";
  const result = installActivityHook(cwd, logFile);
  if (result.hookWritten || result.settingsUpdated) {
    console.log("Generated activity hook in .claude/hooks/ and registered in settings.local.json");
    console.log("  → restart your Claude Code session for the hook to take effect");
  } else {
    console.log("Activity hook already registered, skipping.");
  }
}

function generateEnrichmentHooks(cwd: string, config: TaskflowConfig): void {
  const logFile = config.activityEngine?.logFile || ".taskflow-activity.jsonl";
  const result = installEnrichmentHooks(cwd, logFile);
  if (result.hooksWritten > 0 || result.settingsUpdated) {
    console.log(
      `Generated ${result.hooksWritten} enrichment hook(s) (UserPromptSubmit, Stop, PreToolUse) in .claude/hooks/`,
    );
    console.log("  → restart your Claude Code session for the hooks to take effect");
  } else {
    console.log("Enrichment hooks already registered, skipping.");
  }
}

function generateLifecycleHooks(cwd: string): void {
  const result = installLifecycleHooks(cwd);
  if (result.hooksWritten > 0 || result.settingsUpdated) {
    console.log(
      `Generated ${result.hooksWritten} lifecycle hook(s) (SessionStart, UserPromptSubmit, Stop, PreToolUse, PostToolUse, PermissionRequest) in .claude/hooks/`,
    );
    console.log("  → restart your Claude Code session to activate lifecycle event streaming");
  } else {
    console.log("Lifecycle hooks already registered, skipping.");
  }
}

function generateNotifyHook(cwd: string): void {
  const result = installNotifyHook(cwd);
  if (result.hookWritten || result.settingsUpdated) {
    console.log(
      "Generated notify hook in .claude/hooks/ and registered Stop hook in settings.local.json",
    );
    console.log("  → restart your Claude Code session for the hook to take effect");
  } else {
    console.log("Notify hook already registered, skipping.");
  }
}

// Blanks AGENT_NOTIFY.md in the consumer's .claude/roles/ when cli notifications
// are disabled, so the referenced file resolves to an empty string.
function stripWhenToNotify(rolesDir: string): void {
  if (!existsSync(rolesDir)) return;
  const notifyPath = resolve(rolesDir, "AGENT_NOTIFY.md");
  if (existsSync(notifyPath)) {
    writeFileSync(notifyPath, "");
  }
}

// N94: the phase-marker contract is inlined into each generated role file (the
// `actions` module) instead of living in AGENT_EVENTS.md. The opt-out strips
// the marked block from every role file in rolesDir. Legacy projects that
// still have AGENT_EVENTS.md get it blanked as before.
const PM_START = "<!-- taskflow:phase-markers:start -->";
const PM_END = "<!-- taskflow:phase-markers:end -->";

function stripPhaseMarkers(rolesDir: string): void {
  if (!existsSync(rolesDir)) return;
  for (const file of readdirSync(rolesDir).filter((f) => f.endsWith(".md"))) {
    const path = resolve(rolesDir, file);
    const content = readFileSync(path, "utf-8");
    const start = content.indexOf(PM_START);
    const end = content.indexOf(PM_END);
    if (start === -1 || end === -1 || end < start) continue;
    const before = content.slice(0, start).replace(/\n+$/, "\n");
    const after = content.slice(end + PM_END.length).replace(/^\n+/, "");
    writeFileSync(path, (before + after).replace(/\n+$/, "") + "\n");
  }
  // Legacy consumers (pre-N94) keep an AGENT_EVENTS.md include target.
  const agentEventsPath = resolve(rolesDir, "AGENT_EVENTS.md");
  if (existsSync(agentEventsPath)) {
    writeFileSync(agentEventsPath, "");
  }
}

function inferName(cwd: string): string {
  try {
    const pkgPath = resolve(cwd, "package.json");
    if (existsSync(pkgPath)) {
      const { name } = JSON.parse(readFileSync(pkgPath, "utf-8"));
      if (name) return name;
    }
  } catch {
    // ignore
  }
  return resolve(cwd).split("/").pop() || "project";
}

/**
 * Compose taskflow.config.json with commented `agents.extend` stubs. We
 * emit a JSONC-friendly body (JSON.stringify wouldn't include comments)
 * so users see the contract immediately and can uncomment + fill in their
 * stack's commands. The JSON parser tolerates the leading/trailing
 * whitespace; consumers that re-write config via JSON.stringify will lose
 * the comments but keep the data.
 */
function buildConfigWithExamples(config: TaskflowConfig): string {
  // Exclude notifications + activityEngine from the base JSON — the stub below
  // re-inserts them with JSONC comments so users see the opt-out semantics.
  const { notifications: _n, activityEngine: _a, ...baseConfig } = config;
  const base = JSON.stringify(baseConfig, null, 2);
  const stub = `,
  "activityEngine": {
    "// enabled": "Claude activity tracking in the dashboard. On by default; set to false to save tokens.",
    "enabled": true,
    "logFile": ".taskflow-activity.jsonl",
    "maxEvents": 200,
    "// phaseMarkers": "Set to false to suppress agent PHASE MARKERS calls (zero token overhead).",
    "phaseMarkers": true,
    "// hookEnrichment": "Set to false to skip UserPromptSubmit / Stop / PreToolUse enrichment hooks.",
    "hookEnrichment": true,
    "// verbosity": "milestones | detailed | both. Controls which events appear in the activity panel.",
    "verbosity": "both"
  },
  "notifications": {
    "// browser": "Set to false to disable browser desktop notifications on status transitions.",
    "browser": true,
    "// cli": "Set to false to disable the Stop hook that fires OS notifications when Claude finishes a turn.",
    "cli": true
  },
  "agents": {
    "// extend": "DEPRECATED — agents.extend is deprecated and will be removed in a future release; do not use it for new projects. (Existing configs still work.)",
    "// git": "Control which git operations task-git is allowed to perform. Use remoteOps: 'deny' to block all origin-touching ops at once, or set individual flags.",
    "git": {
      "permissions": {
        "// remoteOps": "Shorthand: 'deny' blocks push/forcePush/deleteBranchRemote/createPR unless overridden below.",
        "remoteOps":         "allow",
        "createBranch":      true,
        "checkout":          true,
        "commit":            true,
        "push":              true,
        "forcePush":         false,
        "merge":             true,
        "deleteBranchLocal": true,
        "deleteBranchRemote": true,
        "createPR":          true
      }
    }
  }
`;
  return base.replace(/\n}\s*$/, stub + "}\n");
}
