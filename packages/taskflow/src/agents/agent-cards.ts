// Which agents a project works with: how Claude Code calls them, how a person does, who calls
// whom, and what the project sets for them. The pages show it, and it is written to
// `~/.insight-flow/agents.json` for the person's other tools. AI Session Lab measures how these
// agents do, and tells us (core/lab.ts).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { resolveConfig } from "../core/config.js";
import { getGlobalConfigDir } from "../core/global-config.js";
import { deriveCommandName } from "../core/schema/index.js";
import { EVERY_AGENT, readTuning, type AgentTuning } from "../core/tuning.js";
import { AGENT_ROLE_FILE_MAP } from "./agents.js";
import { resolveModules } from "./compose.js";
import { DEFAULT_PROJECT, type Project } from "./project.js";
import { mergedComposedAgents, mergedModuleRegistry, mergedProjects } from "./user-registry.js";

export interface AgentCard extends AgentTuning {
  /** What Claude Code calls it: `team-tester`, or the command `task-leader`. */
  name: string;
  /** Its definition: a module for a subagent, a composed agent for a command. */
  id: string;
  title: string;
  description?: string;
  /** A command is started by a person, a subagent is called by other agents. */
  kind: "command" | "subagent";
  calledBy: string[];
  modules: string[];
  /** Its file in the project, for a person that wants to read it. */
  file: string;
  /** What the project itself sets. The model of the agent can also come from its flow. */
  set: AgentTuning;
}

export interface ProjectAgents {
  path: string;
  name: string;
  flow: { id: string; title: string };
  agents: AgentCard[];
}

/** The flow that the project works with. */
export function currentFlow(root: string): Project {
  const flows = mergedProjects(root);
  try {
    const flow = flows[resolveConfig(root).flows?.defaultFlow ?? ""];
    if (flow) return flow;
  } catch {
    // An unreadable config is reported elsewhere.
  }
  return flows[DEFAULT_PROJECT.id];
}

export function agentCards(root: string): AgentCard[] {
  const flow = currentFlow(root);
  const composed = mergedComposedAgents(root);
  const registry = mergedModuleRegistry(root);
  const tuning = readTuning(root);
  // "Tester (Delivery team)" says the flow once more, which is on the page already.
  const plain = (title: string): string => title.replace(/ \([^)]*\)$/, "");
  const cards: AgentCard[] = [];
  const called = new Map<string, string[]>();
  for (const id of flow.agents) {
    const def = composed[id];
    if (!def) continue;
    const name = deriveCommandName(id);
    const role = AGENT_ROLE_FILE_MAP[name];
    for (const sub of def.subagents ?? []) called.set(sub, [...(called.get(sub) ?? []), name]);
    cards.push({
      name,
      id,
      title: plain(def.title),
      ...(def.description && { description: def.description }),
      kind: "command",
      calledBy: [],
      modules: resolveModules(def, registry).map((m) => m.id),
      file: role && !def.command?.install ? role : `.claude/commands/${name}.md`,
      ...tuning[name],
      set: tuning[name] ?? {},
    });
  }
  for (const [id, calledBy] of called) {
    const mod = registry[id];
    if (mod?.kind !== "subagent") continue;
    cards.push({
      name: mod.name,
      id,
      title: plain(mod.title),
      ...(mod.description && { description: mod.description }),
      kind: "subagent",
      calledBy,
      modules: [id],
      file: `.claude/agents/${mod.name}.md`,
      ...(mod.model && { model: mod.model }),
      ...tuning[mod.name],
      set: tuning[mod.name] ?? {},
    });
  }
  return cards;
}

export function projectAgents(root: string): ProjectAgents {
  const path = resolve(root);
  const { id, title } = currentFlow(path);
  let name = basename(path);
  try {
    name = resolveConfig(path).projectName || name;
  } catch {
    // the folder's name will do
  }
  return { path, name, flow: { id, title }, agents: agentCards(path) };
}

/** Writes these projects into the file that other tools read, next to those that are there. */
export function publishAgents(roots: string[]): void {
  const file = join(getGlobalConfigDir(), "agents.json");
  let projects: ProjectAgents[] = [];
  try {
    const said = JSON.parse(readFileSync(file, "utf-8")) as { projects?: ProjectAgents[] };
    projects = (said.projects ?? []).filter(
      (p) => typeof p?.path === "string" && existsSync(p.path),
    );
  } catch {
    // the first time, or a file that nobody can read
  }
  for (const root of roots) {
    if (!existsSync(join(root, "taskflow.config.json"))) continue;
    try {
      const now = projectAgents(root);
      projects = [...projects.filter((p) => p.path !== now.path), now];
    } catch {
      // A project whose definitions can't be read keeps what was said about it before.
    }
  }
  try {
    mkdirSync(getGlobalConfigDir(), { recursive: true });
    const text = JSON.stringify({ v: 1, at: new Date().toISOString(), projects }, null, 1);
    writeFileSync(`${file}.${process.pid}`, text + "\n", { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  } catch {
    // Other tools can do without it, and so can this one.
  }
}

/** All agents, and what the project sets for each and for all of them. */
export function agentsWithTuning(root: string): { all: AgentTuning; agents: AgentCard[] } {
  return { all: readTuning(root)[EVERY_AGENT] ?? {}, agents: agentCards(root) };
}
