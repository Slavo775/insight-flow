import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import type { TaskflowConfig } from "../../core/types.js";
import { resolvePackageAsset } from "../../core/paths.js";
import { applyAgentExtensions, applyLessons } from "../agents.js";
import { readTuning } from "../../core/tuning.js";
import { applyEnforcement } from "../../cli/commands/prompt-build.js";

/**
 * The role files that go with the commands of the step-by-step flow, and
 * AGENT_ENFORCEMENT.md. For `init`, and for a project that switches to that flow. Files
 * that are there already stay as they are, unless `force`.
 */
export function writeRoles(
  cwd: string,
  config: TaskflowConfig,
  opts: { force?: boolean; say?: (line: string) => void } = {},
): void {
  const say = opts.say ?? ((): void => {});
  const rolesDir = resolve(cwd, config.rolesDir);

  // Role templates (per file, so we can report created vs skipped).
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
      if (!opts.force && existsSync(dest)) {
        skipped++;
      } else {
        copyFileSync(resolve(templateRolesDir, file), dest);
        created++;
      }
    }
    if (created > 0) {
      say(`Copied ${created} role template${created === 1 ? "" : "s"} to ${config.rolesDir}/`);
    }
    if (skipped > 0) {
      say(
        `Skipped ${skipped} existing role file${skipped === 1 ? "" : "s"} in ${config.rolesDir}/`,
      );
    }
  }

  // `agents.extend` is deprecated (removed in a future release) but still
  // honored for existing configs — warn once so users migrate off it.
  if (config.agents?.extend) {
    console.warn(
      "warning: `agents.extend` is deprecated and will be removed in a future release. " +
        "It still works for now; avoid it for new projects.",
    );
    applyAgentExtensions(rolesDir, config.agents.extend);
  }

  applyLessons(rolesDir, readTuning(cwd));

  // Strip WHEN TO NOTIFY block when cli notifications are disabled.
  if (config.notifications?.cli === false) {
    stripWhenToNotify(rolesDir);
  }

  // Strip PHASE MARKERS block when phaseMarkers is disabled.
  if (config.activityEngine?.phaseMarkers === false) {
    stripPhaseMarkers(rolesDir);
  }

  // Write/update AGENT_ENFORCEMENT.md and patch role file @-references.
  const enforcement = applyEnforcement(config, cwd);
  say(enforcement.created ? "Created AGENT_ENFORCEMENT.md" : "Updated AGENT_ENFORCEMENT.md");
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
