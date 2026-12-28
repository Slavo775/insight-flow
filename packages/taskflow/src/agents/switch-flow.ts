// Makes a project work with a flow: installs its commands, roles and rules, binds new
// tasks to it, and says so in CLAUDE.md / AGENTS.md. One step for the command line, for
// `init` and for the dashboard, so all three leave a project in the same state.
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveConfig, setDefaultFlow } from "../core/config.js";
import { deriveCommandName } from "../core/schema/index.js";
import type { TaskflowConfig } from "../core/types.js";
import { AGENT_ROLE_FILE_MAP } from "./agents.js";
import type { EmitReport } from "./emit.js";
import { foreignFiles, installedBuckets, installedHooks } from "./emit.js";
import { currentFlow, publishAgents } from "./agent-cards.js";
import { executeInstall, executeUninstall, flowArtifacts, targetBucketId } from "./flow-install.js";
import { DEFAULT_PROJECT, DELIVERY_PROJECT } from "./project.js";
import { renderCursorSkill } from "./init/providers/cursor.js";
import { isLegacyStub } from "./init/providers/skills.js";
import { buildSkillList, selectProviders, type SkillDef } from "./init/providers/index.js";
import { writeRoles } from "./init/roles.js";
import { mergedComposedAgents, mergedProjects } from "./user-registry.js";

/** The slash commands of a flow, as an editor's skills. */
export function flowSkills(flowId: string, projectDir?: string): SkillDef[] {
  if (flowId === DEFAULT_PROJECT.id) return buildSkillList([], resolveConfig(projectDir).rolesDir);
  const flow = mergedProjects(projectDir)[flowId];
  if (!flow) return [];
  const agents = Object.values(mergedComposedAgents(projectDir));
  return flowArtifacts(flow, projectDir).commands.map((c) => {
    const def = agents.find((a) => deriveCommandName(a.id) === c.name);
    return {
      name: c.name,
      body: `${c.body}\n\n$ARGUMENTS\n`,
      description: def?.description ?? def?.title ?? c.name,
      installed: true,
      overwrite: true,
    };
  });
}

/** A command that is nothing but a pointer to the role file that insight-flow has for it. */
function onlyNamesItsRole(name: string, body: string): boolean {
  const [include, ...rest] = body.trim().split(/\n+/);
  const file = AGENT_ROLE_FILE_MAP[name];
  return (
    Boolean(file) &&
    new RegExp(`^@(\\S*/)?${file}$`).test(include) &&
    rest.every((line) => /^(INPUT: )?\$ARGUMENTS$/.test(line))
  );
}

/** Where an editor keeps a command, and what insight-flow writes there. */
const PLACES = [
  { at: (name: string) => `.claude/commands/${name}.md`, text: (s: SkillDef) => s.body },
  { at: (name: string) => `.cursor/skills/${name}/SKILL.md`, text: renderCursorSkill },
];

/**
 * Takes away the commands of a flow that the project doesn't work with any more, so that
 * it has one way of working. A command stays when somebody changed it, or when another
 * command of the project calls it. Returns the names of both.
 */
export function removeCommands(
  root: string,
  skills: SkillDef[],
): { removed: string[]; kept: string[] } {
  const removed = new Set<string>();
  const kept = new Set<string>();
  const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf-8") : "");
  for (const place of PLACES) {
    const dir = join(root, place.at("x").split("/").slice(0, 2).join("/"));
    const others = (existsSync(dir) ? readdirSync(dir) : [])
      .map((f) => f.replace(/\.md$/, ""))
      .filter((name) => !skills.some((s) => s.name === name))
      .map((name) => read(join(root, place.at(name))))
      .join("\n");
    for (const skill of skills) {
      const path = join(root, place.at(skill.name));
      const text = read(path);
      if (!text) continue;
      const body = text.replace(/^---\n[^]*?\n---\n\n/, "");
      const shipped =
        text === place.text(skill) || isLegacyStub(body) || onlyNamesItsRole(skill.name, body);
      const called = new RegExp(`/${skill.name}(?![\\w-])`).test(others);
      if (shipped && !called) {
        rmSync(path);
        if (dirname(path) !== dir && !readdirSync(dirname(path)).length) rmdirSync(dirname(path));
        removed.add(skill.name);
      } else {
        kept.add(skill.name);
      }
    }
  }
  return { removed: [...removed], kept: [...kept] };
}

/** Adds lines to `.gitignore` that are not there yet. */
export function ignoreInGit(root: string, entries: string[]): string[] {
  const path = join(root, ".gitignore");
  const now = existsSync(path) ? readFileSync(path, "utf-8") : "";
  const missing = entries.filter((e) => !now.includes(e));
  if (missing.length) {
    writeFileSync(path, `${now.trimEnd()}${now.trim() ? "\n" : ""}${missing.join("\n")}\n`);
  }
  return missing;
}

/** The flow would write over files that insight-flow did not make. Nothing was changed. */
export class ForeignFilesError extends Error {
  readonly files: string[];
  constructor(flowId: string, files: string[]) {
    super(
      `Flow '${flowId}' needs these files, but they are not insight-flow's: ${files.join(", ")}. ` +
        `Move them away, or run it with --force to replace them.`,
    );
    this.name = "ForeignFilesError";
    this.files = files;
  }
}

export interface SwitchFlowResult {
  flow: string;
  reports: EmitReport[];
  /** Commands of the flow before that were taken away, and ones that were left. */
  removed: string[];
  kept: string[];
}

/**
 * Switches the project in `root` to a flow. Safe to run again: it brings the installed
 * files up to date. Tasks that are bound to another flow stay with it, and a custom flow
 * that was in use stays installed. Files that somebody else made are not replaced without
 * `force`: it throws a ForeignFilesError before it changes anything.
 */
export function switchFlow(
  flowId: string,
  root: string,
  opts: {
    hooks?: boolean;
    force?: boolean;
    config?: TaskflowConfig;
    editor?: string;
    say?: (line: string) => void;
  } = {},
): SwitchFlowResult {
  const flow = mergedProjects(root)[flowId];
  if (!flow) {
    throw new Error(
      `Unknown flow '${flowId}'. Known flows: ${Object.keys(mergedProjects(root)).join(", ")}`,
    );
  }
  const foreign = opts.force ? [] : foreignFiles(root, flowArtifacts(flow, root));
  if (foreign.length) throw new ForeignFilesError(flowId, foreign);
  const reports = executeInstall({ kind: "flow", id: flowId, hooks: opts.hooks }, root, {
    force: opts.force ?? false,
  });
  // A project has one way of working: the team, or commands that a person runs one by one.
  // A custom flow may be made of those commands, so it only takes the team's place.
  const team = flowId === DELIVERY_PROJECT.id;
  const before = { kind: "flow", id: team ? DEFAULT_PROJECT.id : DELIVERY_PROJECT.id } as const;
  if (installedBuckets(root).has(targetBucketId(before))) {
    reports.push(...executeUninstall(before, root));
  }
  setDefaultFlow(flowId, root);

  const config = opts.config ?? resolveConfig(root);
  const own = flowSkills(flowId, root);
  // The custom agents in the project's config keep their commands, whatever the flow.
  const legacy = config.agents?.custom ?? [];
  const custom = buildSkillList(legacy).filter(
    (s) => legacy.some((a) => a.name === s.name) && !own.some((o) => o.name === s.name),
  );
  const skills = [...own, ...custom];
  const ctx = {
    cwd: resolve(root),
    config,
    skills,
    customAgents: legacy,
    force: opts.force ?? false,
    say: opts.say ?? ((): void => {}),
    flow,
  };
  const providers = selectProviders(root, opts.editor ?? config.editor);
  // The step-by-step commands of Claude Code go with role files. A project that started
  // with the team does not have them yet.
  if (flowId === DEFAULT_PROJECT.id && providers.some((p) => p.id === "claude")) {
    writeRoles(root, config);
  }
  for (const provider of providers) {
    provider.writeSkills(ctx);
    provider.writeContext(ctx);
  }

  const gone = (
    team
      ? flowSkills(DEFAULT_PROJECT.id, root).filter((s) => !s.overwrite)
      : flowSkills(DELIVERY_PROJECT.id, root)
  ).filter((s) => !skills.some((mine) => mine.name === s.name));
  if (team) ignoreInGit(root, [".worktrees/"]);
  const result = { flow: flowId, reports, ...removeCommands(root, gone) };
  publishAgents([root]);
  return result;
}

/**
 * Brings the installed files of the project's own flow up to date, after somebody set
 * something for one of its agents. A project that said no to the hooks still has none.
 */
export function refreshFlow(root: string): SwitchFlowResult {
  const id = currentFlow(root).id;
  const has = installedHooks(root, targetBucketId({ kind: "flow", id }));
  return switchFlow(id, root, { hooks: has ? undefined : false });
}
