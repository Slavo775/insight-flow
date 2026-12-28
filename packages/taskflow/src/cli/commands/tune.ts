import { resolveProjectRoot } from "../../core/paths.js";
import { EVERY_AGENT, readTuning, type AgentTuning } from "../../core/tuning.js";
import type { ParsedArgs } from "../../core/types.js";
import { agentsWithTuning, type AgentCard } from "../../agents/agent-cards.js";
import { tuneAgent } from "../../agents/learn.js";

function shown(name: string, title: string, t: AgentTuning): string {
  const set = [t.model, t.effort && `effort ${t.effort}`, t.cacheTtl && `cache ${t.cacheTtl}`];
  const lessons = (t.lessons ?? []).map((l, i) => `\n    ${i + 1}. ${l.text}`).join("");
  return `${name}  ${title}${set.some(Boolean) ? `, ${set.filter(Boolean).join(", ")}` : ""}${lessons}`;
}

/**
 * `insight-flow tune` lists the agents of the project with what it sets for them.
 * `insight-flow tune team-tester --model sonnet --lesson "..."` sets something, and `default`
 * takes a setting back.
 */
export function cmdTune(opts: ParsedArgs): void {
  const fail = (why: string): never => {
    process.stderr.write(`${why}\n`);
    process.exit(1);
  };
  const root = resolveProjectRoot();
  const agent = (opts._ as string[])[0];
  const word = (key: string): string | undefined =>
    opts[key] === true ? fail(`--${key} needs a value`) : (opts[key] as string | undefined);
  try {
    if (agent) {
      const now = readTuning(root)[agent] ?? {};
      const pick = (key: string, had?: string): string | undefined =>
        word(key) === "default" ? undefined : (word(key) ?? had);
      const lessons = [...(now.lessons ?? [])];
      const drop = word("forget");
      if (drop !== undefined && !lessons.splice(Number(drop) - 1, 1).length) {
        fail(`${agent} has no lesson number ${drop}`);
      }
      const lesson = word("lesson");
      if (lesson) lessons.push({ text: lesson });
      tuneAgent(root, agent, {
        model: pick("model", now.model),
        effort: pick("effort", now.effort) as AgentTuning["effort"],
        cacheTtl: pick("cache", now.cacheTtl) as AgentTuning["cacheTtl"],
        lessons,
      });
    }
    const { all, agents } = agentsWithTuning(root);
    if (opts.json) {
      process.stdout.write(JSON.stringify({ all, agents }, null, 2) + "\n");
      return;
    }
    const lines = agents.map((a: AgentCard) => shown(a.name, a.title, a));
    if (all.lessons?.length) lines.unshift(shown(EVERY_AGENT, "all agents", all));
    process.stdout.write(lines.join("\n") + "\n");
  } catch (e) {
    fail((e as Error).message);
  }
}
