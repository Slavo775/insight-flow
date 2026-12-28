import { fstatSync, readFileSync } from "node:fs";
import { atWorkProfiles, switchAtWork } from "../../agents/at-work-hooks.js";
import { atWork, noteHook, type AtWork } from "../../core/at-work.js";
import type { ParsedArgs } from "../../core/types.js";

/** What came on standard input. Never waits for a person to type. */
function given(): string {
  try {
    const st = fstatSync(0);
    return st.isFIFO() || st.isFile() || st.isSocket() ? readFileSync(0, "utf-8") : "";
  } catch {
    return "";
  }
}

const clock = (iso: string): string => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function said(who: AtWork): string {
  const team = who.team.map((t) => `${t.title} since ${clock(t.since)}`).join(", ");
  const what = who.task || who.branch;
  const state = who.state === "waiting" ? "waits for you" : who.state;
  return [`${who.name}: ${who.title}${what ? ` on ${what}` : ""}, ${state}`, team]
    .filter(Boolean)
    .join("\n  ");
}

/**
 * `insight-flow at-work` says who works on what now. `--on` and `--off` switch the script in the
 * Claude Code profiles that tells it. `insight-flow at-work note` is for that script: it takes down
 * one moment of a session, and never fails one.
 */
export function cmdAtWork(opts: ParsedArgs): void {
  if ((opts._ as string[])[0] === "note") {
    try {
      const pids = String(opts.owners ?? "")
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 1);
      noteHook(given(), { pids });
    } catch {
      // never stand in the way of the work
    }
    return;
  }
  const only = typeof opts.profile === "string" ? opts.profile.split(",") : undefined;
  const switched = opts.on || opts.off ? switchAtWork(Boolean(opts.on), { only }) : null;
  const profiles = switched ?? atWorkProfiles();
  const sessions = atWork();
  if (opts.json) {
    const at = new Date().toISOString();
    process.stdout.write(JSON.stringify({ v: 1, at, profiles, sessions }) + "\n");
  } else if (switched || !profiles.some((p) => p.on)) {
    const state = profiles.map((p) => `${p.profile}: ${p.error ?? (p.on ? "on" : "off")}`);
    process.stdout.write((state.join("\n") || "There is no Claude Code profile here.") + "\n");
    if (!switched && state.length)
      process.stdout.write("Switch it on with: insight-flow at-work --on\n");
  } else {
    process.stdout.write((sessions.map(said).join("\n") || "Nobody works right now.") + "\n");
  }
  if (switched?.some((p) => p.error)) process.exitCode = 1;
}
