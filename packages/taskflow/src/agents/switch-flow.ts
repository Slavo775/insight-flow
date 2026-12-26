// Makes a project work with a flow: installs its commands, roles and rules, binds new
// tasks to it, and says so in CLAUDE.md / AGENTS.md. One step for the command line, for
// `init` and for the dashboard, so all three leave a project in the same state.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveConfig, setDefaultFlow } from "../core/config.js";
import { deriveCommandName } from "../core/schema/index.js";
import type { TaskflowConfig } from "../core/types.js";
import { AGENT_ROLE_FILE_MAP } from "./agents.js";
import type { EmitReport } from "./emit.js";
import { foreignFiles, installedBuckets } from "./emit.js";
import { executeInstall, executeUninstall, flowArtifacts, targetBucketId } from "./flow-install.js";
import { DEFAULT_PROJECT, DELIVERY_PROJECT } from "./project.js";
import { renderCursorSkill } from "./init/providers/cursor.js";
import { buildSkillList, selectProviders, type SkillDef } from "./init/providers/index.js";
import { writeRoles } from "./init/roles.js";
import { mergedComposedAgents, mergedProjects } from "./user-registry.js";

/** The slash commands of a flow, as an editor's skills. */
export function flowSkills(flowId: string, projectDir?: string): SkillDef[] {
  if (flowId === DEFAULT_PROJECT.id) return buildSkillList();
  const flow = mergedProjects(projectDir)[flowId];
  if (!flow) return [];
  const agents = Object.values(mergedComposedAgents(projectDir));
  return flowArtifacts(flow).commands.map((c) => {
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

/**
 * What every version until now wrote as the commands of the step-by-step flow: the start of
 * the SHA-256 of each text, without the header that Cursor's files have. A project that was
 * set up by one of them was not changed by anybody. Whoever changes a text in
 * `providers/skills.ts` checks that the one before is here.
 */
const SHIPPED_BEFORE = new Set([
  "8731a3ada60921e1",
  "82fd815a45d61c9a",
  "27a6ec77e8ee8d97",
  "abed02a555f67f32",
  "a5f819043f0433d8",
  "efaed5f6524c2dba",
  "611ecd47bf8663e8",
  "34e2b8656ea8f0d1",
  "b9665f6960516b01",
  "845e97120168afd0",
  "4410100c027153c0",
  "e5a6c139ec04c46c",
  "6cacd103d8a98c77",
  "fa9fbd5eddf68047",
  "488089e6a1f13b54",
  "97e2d74c259d8764",
  "cfbeecb06d6eb128",
  "548d1c31154e1969",
  // Version 2.12.
  "254d0c17e7f92689",
  "23eaff4c12ae5dec",
  "9c00831ea26e41b5",
  "2460414be814ac7d",
  "850d73723dc1ac28",
  "bc6cdac210d36a77",
  "e397b0feb9e985a9",
  "895d61055215f19a",
  "daadb2cae28085c9",
  "2488974ee7c0493e",
  // For Cursor, where they differ from the ones above.
  "00c379186ea8d21b",
  "d5ae8a421f502380",
  "984b120ad6f1fea3",
  "62a8e09fc636cfd0",
  "a478cda72cde4223",
  "51e87add37f2341d",
  "2e98efad8c80f525",
  "a21cb9e1320e36d1",
  "a255dd47f79555bd",
  "31fe4be8d6f0d5f2",
  "4ada79d48de06013",
  "3f7cf2589a75abd4",
  "0b08bfcf7c7b45e9",
]);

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
      const id = createHash("sha256").update(body).digest("hex").slice(0, 16);
      const shipped =
        text === place.text(skill) || SHIPPED_BEFORE.has(id) || onlyNamesItsRole(skill.name, body);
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
  const foreign = opts.force ? [] : foreignFiles(root, flowArtifacts(flow));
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
    team ? buildSkillList().filter((s) => !s.overwrite) : flowSkills(DELIVERY_PROJECT.id, root)
  ).filter((s) => !skills.some((mine) => mine.name === s.name));
  if (team) ignoreInGit(root, [".worktrees/"]);
  return { flow: flowId, reports, ...removeCommands(root, gone) };
}
