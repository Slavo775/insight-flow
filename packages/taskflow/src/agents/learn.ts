// A person sets something for an agent of the project, or takes a proposal of AI Session Lab: the
// setting is kept, the agent's files are written anew, and the lab hears about it. One way for the
// dashboard and for the command line.
import { askLab, tellLab, type LabSuggestion } from "../core/lab.js";
import {
  EVERY_AGENT,
  readTuning,
  setTuning,
  type AgentTuning,
  type Lesson,
} from "../core/tuning.js";
import { agentCards } from "./agent-cards.js";
import { refreshFlow, type SwitchFlowResult } from "./switch-flow.js";

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const LAB = "ai-session-lab:";

/** The proposals of the lab among the lessons that are there no more. */
export function givenUp(before: AgentTuning, now: AgentTuning): string[] {
  const from = (t: AgentTuning): string[] => (t.lessons ?? []).flatMap((l) => l.from ?? []);
  const left = from(now);
  return from(before)
    .filter((f) => f.startsWith(LAB) && !left.includes(f))
    .map((f) => f.slice(LAB.length));
}

/** Sets everything that the project has for an agent, `*` for all, and writes the agents anew. */
export function tuneAgent(root: string, agent: string, tuning: AgentTuning): SwitchFlowResult {
  const card = agentCards(root).find((a) => a.name === agent);
  if (!card && agent !== EVERY_AGENT) {
    const names = agentCards(root).map((a) => a.name);
    throw new Error(`There is no agent '${agent}' in this flow. There is: ${names.join(", ")}`);
  }
  if (card?.kind !== "subagent" && (tuning.model || tuning.effort || tuning.cacheTtl)) {
    throw new Error("Only a subagent has a model, an effort and a cache of its own.");
  }
  const lessons = tuning.lessons?.map((l) => ({ ...l, since: l.since ?? today() }));
  const before = readTuning(root)[agent] ?? {};
  setTuning(root, agent, { ...tuning, ...(lessons && { lessons }) });
  try {
    return refreshFlow(root);
  } catch (e) {
    setTuning(root, agent, before); // the files are as they were, and so is the setting
    throw e;
  }
}

/** What an agent has once a proposal is taken. */
export function withSuggestion(now: AgentTuning, s: LabSuggestion, text: string): AgentTuning {
  if (s.set) return { ...now, ...(s.set as AgentTuning) };
  const from = `${LAB}${s.id}`;
  const lesson: Lesson = { text, from };
  return { ...now, lessons: [...(now.lessons ?? []).filter((l) => l.from !== from), lesson] };
}

/**
 * Takes a proposal of AI Session Lab. When the lab can't write it down, the agent still has it:
 * the reason comes back, and nothing is taken away again.
 */
export async function takeSuggestion(
  root: string,
  id: string,
  text?: string,
): Promise<{ agent: string; files: string[]; untold?: string }> {
  const { suggestions } = await askLab(root);
  const s = suggestions.find((x) => x.id === id);
  if (!s) throw new Error("AI Session Lab does not have this proposal any more.");
  const agent = s.agent ?? EVERY_AGENT;
  const now = readTuning(root)[agent] ?? {};
  const { reports } = tuneAgent(root, agent, withSuggestion(now, s, text || s.text.en));
  const files = reports.filter((r) => r.action !== "unchanged").map((r) => r.target);
  try {
    await tellLab(id, "implement", root);
    return { agent, files };
  } catch (e) {
    return { agent, files, untold: (e as Error).message };
  }
}
