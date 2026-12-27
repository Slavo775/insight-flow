import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * AI Session Lab is another tool of the person, on the same Mac. It reads the sessions of Claude
 * Code and measures how agents do: how often one had to ask or was sent back, what it costs,
 * whether a change made its work better or worse, and what could be better. We ask its command
 * about one project, and tell it when the person took one of its proposals or turned it down.
 */
interface Both {
  en: string;
  sk: string;
}
interface Moved {
  what: Both;
  before: number;
  after: number;
}
export interface LabChange {
  id: string;
  kind: "rule" | "definition" | "model";
  at: string;
  what: Both;
  /** `early` and `few` say that there is too little to compare yet. */
  verdict: "worse" | "better" | "same" | "few" | "early";
  days: number;
  worse: Moved[];
  better: Moved[];
}
export interface LabAgent {
  name: string;
  runs: number;
  model: string | null;
  week_usd: number;
  run_usd: number;
  /** What its runs ended with: PASS 30, FAIL 4, NEEDS_DECISION 1. */
  results: Record<string, number>;
  /** The last two weeks against the four before them. */
  trend: { verdict: LabChange["verdict"]; worse: Moved[]; better: Moved[] } | null;
  changes: LabChange[];
}
export interface LabSuggestion {
  id: string;
  /** Null when it is for all agents of the project. */
  agent: string | null;
  kind: string;
  stage: string;
  text: Both;
  why: Both;
  save_usd: number | null;
  /** The settings that it changes. Null for a rule in words. */
  set: { model?: string; effort?: string; cacheTtl?: string } | null;
  cards: number;
}
export interface LabReport {
  /** `old` is a version that does not know the question. */
  state: "ok" | "missing" | "old" | "failed";
  /** `full`, or a level at which the project is kept without names. Null when it has no sessions. */
  level: string | null;
  days: number | null;
  written: string | null;
  agents: LabAgent[];
  suggestions: LabSuggestion[];
}

const program = (): string =>
  join(process.env.AISESS_HOME || join(homedir(), ".ai-session-lab"), "bin", "aisess");

function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    // It is the person who clicks, also when an agent started our server.
    const { CLAUDECODE: _agent, ...env } = process.env;
    const how = { env, timeout: 60_000, maxBuffer: 8_000_000, encoding: "utf-8" as const };
    execFile(program(), args, how, (error, out, err) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      done({ code, out, err });
    });
  });
}

const nothing = (state: LabReport["state"]): LabReport => ({
  state,
  level: null,
  days: null,
  written: null,
  agents: [],
  suggestions: [],
});

export async function askLab(root: string): Promise<LabReport> {
  if (!existsSync(program())) return nothing("missing");
  const { code, out } = await run(["agents", "--json", "--project", root]);
  if (code === 2) return nothing("old");
  try {
    const said = JSON.parse(out) as Partial<LabReport>;
    if (!Array.isArray(said.agents) || !Array.isArray(said.suggestions)) return nothing("failed");
    return {
      state: "ok",
      level: said.level ?? null,
      days: said.days ?? null,
      written: said.written ?? null,
      agents: said.agents,
      suggestions: said.suggestions,
    };
  } catch {
    return nothing("failed");
  }
}

/**
 * What became of a proposal: `implement` when the project has it now, and the lab measures it from
 * then on, `unimplement` when the project gave it up, `reject` when the person does not want it.
 */
export async function tellLab(
  id: string,
  what: "implement" | "unimplement" | "reject",
  root: string,
): Promise<void> {
  if (!/^[A-Za-z0-9]{2,40}$/.test(id)) throw new Error("There is no such proposal.");
  const { code, out, err } = await run([
    "rule",
    id,
    what,
    ...(what === "reject" ? [] : ["--project", root]),
  ]);
  if (code !== 0)
    throw new Error((err || out).trim().slice(-400) || "AI Session Lab did not answer");
}
