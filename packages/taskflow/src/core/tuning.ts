import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * What a project sets for one of its agents, on top of its flow: the model and the effort it works
 * with, how long its prompt stays in the cache, and lessons from earlier work.
 *
 * It lies in `insightFlow/tuning.json`, by the name that Claude Code knows the agent by, such as
 * `team-tester` or `task-leader`, and `*` for all of them. The agents themselves stay as the flow
 * ships them, so an update of insight-flow brings its better texts and this is put on top again.
 */
export const EVERY_AGENT = "*";

const line = (max: number) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(3).max(max));

export const LessonSchema = z
  .object({
    text: line(600),
    /** Where it comes from, such as `ai-session-lab:t1a2b3c4`. Without it a person wrote it. */
    from: z
      .string()
      .regex(/^[\w:.@/-]{1,80}$/)
      .optional(),
    /** The day it was added, 2026-12-27. */
    since: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();

export const AgentTuningSchema = z
  .object({
    model: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/, "a model is one word, such as sonnet")
      .optional(),
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
    cacheTtl: z.enum(["5m", "1h"]).optional(),
    lessons: z.array(LessonSchema).max(40).optional(),
  })
  .strict();

export const TuningSchema = z.record(
  z.string().regex(/^(?:\*|[A-Za-z][\w-]{0,79})$/, "an agent's name, or * for all"),
  AgentTuningSchema,
);

export type Lesson = z.infer<typeof LessonSchema>;
export type AgentTuning = z.infer<typeof AgentTuningSchema>;
export type Tuning = z.infer<typeof TuningSchema>;

const fileOf = (root: string): string => join(root, "insightFlow", "tuning.json");

export function readTuning(root: string): Tuning {
  const path = fileOf(root);
  if (!existsSync(path)) return {};
  try {
    return TuningSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
  } catch (e) {
    const why =
      e instanceof z.ZodError
        ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        : (e as Error).message;
    throw new Error(`${path} can't be used: ${why}`);
  }
}

/** Sets everything that the project has for one agent. Nothing at all takes the agent out of the file. */
export function setTuning(root: string, agent: string, tuning: AgentTuning): Tuning {
  const kept = Object.entries(tuning).filter(([, v]) => v !== undefined && v !== "" && String(v));
  const next = TuningSchema.parse({ ...readTuning(root), [agent]: Object.fromEntries(kept) });
  if (!Object.keys(next[agent]).length) delete next[agent];
  const path = fileOf(root);
  if (!Object.keys(next).length) {
    rmSync(path, { force: true });
    return next;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.new`, JSON.stringify(next, null, 2) + "\n");
  renameSync(`${path}.new`, path);
  return next;
}

/** The lessons that an agent gets: those for all agents, then its own. */
export function lessonsFor(tuning: Tuning, agent: string): Lesson[] {
  return [...(tuning[EVERY_AGENT]?.lessons ?? []), ...(tuning[agent]?.lessons ?? [])];
}

/** The lessons as the last part of an agent's text, or "" when it has none. */
export function lessonsText(lessons: Lesson[]): string {
  if (!lessons.length) return "";
  return `## Lessons of this project\n\n${lessons.map((l) => `- ${l.text}`).join("\n")}\n`;
}
