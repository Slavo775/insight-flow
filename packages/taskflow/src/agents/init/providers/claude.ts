import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import type { EditorProvider, ProviderContext } from "./types.js";
import { generateContextSection, upsertMarkerSection } from "./context.js";

/**
 * Claude Code provider — writes `.claude/commands/<name>.md` (canonical body
 * verbatim, including `$ARGUMENTS`) and the insight-flow section of `CLAUDE.md`.
 * Output is byte-identical to insight-flow's pre-N75 scaffolding.
 */
export const claudeProvider: EditorProvider = {
  id: "claude",

  detect(cwd: string): boolean {
    return existsSync(resolve(cwd, ".claude"));
  },

  writeSkills(ctx: ProviderContext): void {
    const say = ctx.say ?? console.log;
    const commandsDir = resolve(ctx.cwd, ".claude", "commands");
    if (!existsSync(commandsDir)) {
      mkdirSync(commandsDir, { recursive: true });
    }
    let created = 0;
    let skipped = 0;
    for (const skill of ctx.skills) {
      if (skill.installed) continue;
      const dest = resolve(commandsDir, `${basename(skill.name)}.md`);
      if (!existsSync(dest) || ctx.force || skill.overwrite) {
        writeFileSync(dest, skill.body);
        created++;
      } else {
        skipped++;
        // N236 — a same-named file with *different* content is a real conflict;
        // an identical one is just an idempotent re-init and not worth reporting.
        if (readFileSync(dest, "utf-8") !== skill.body) {
          ctx.conflicts?.push(`.claude/commands/${basename(skill.name)}.md`);
        }
      }
    }
    if (created > 0) {
      say(`[claude] Wrote ${created} skill command(s) to .claude/commands/`);
    }
    if (skipped > 0) {
      say(`[claude] Skipped ${skipped} existing skill command(s) in .claude/commands/`);
    }
  },

  writeContext(ctx: ProviderContext): void {
    const say = ctx.say ?? console.log;
    const section = generateContextSection(ctx.config, ctx.skills, {
      editorLabel: "Claude Code",
      flow: ctx.flow,
    });
    const action = upsertMarkerSection(resolve(ctx.cwd, "CLAUDE.md"), section);
    say(`[claude] ${action} insight-flow section in CLAUDE.md`);
  },
};
