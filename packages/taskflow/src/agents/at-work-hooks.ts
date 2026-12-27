// The switch of core/at-work.ts. It puts one small script into the person's Claude Code profiles,
// so it covers each project on the computer, also one without insight-flow, and changes nothing in
// a repository. It is off until the person switches it on, on the overview page or with
// `insight-flow at-work --on`.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { forgetAtWork, showAtWork } from "../core/at-work.js";
import { getGlobalConfigDir } from "../core/global-config.js";

/** The moments that the script hears about, and the tools that always wait for the person. */
const MOMENTS: { event: string; matcher?: string }[] = [
  { event: "SessionStart" },
  { event: "UserPromptSubmit" },
  { event: "SubagentStart" },
  { event: "SubagentStop" },
  { event: "PermissionRequest" },
  { event: "PreToolUse", matcher: "AskUserQuestion|ExitPlanMode" },
  { event: "PostToolUse" },
  { event: "Notification" },
  { event: "Stop" },
  { event: "SessionEnd" },
];

const scriptPath = (): string => join(getGlobalConfigDir(), "at-work.sh");
const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** @param cli insight-flow's program, which the script starts */
const script = (cli: string): string => `#!/bin/sh
# insight-flow: who works on what now, for your own tools on this computer. It keeps the name of a
# command and the number of a task, and nothing that was said. It never holds a session up.
# Switch it off on insight-flow's overview page, or with: insight-flow at-work --off
in=$(cat)
dir=\${0%/*}
if [ "$1" = PostToolUse ]; then
  # A session that goes on says so once a minute, and at once after it waited for you.
  id=$(printf '%s' "$in" | head -c 2000 | grep -o '"session_id" *: *"[A-Za-z0-9_-]*"' | head -n 1 | cut -d '"' -f 4)
  log=$dir/at-work/$id.jsonl
  [ -e "$log" ] && [ ! -e "$log.wait" ] && [ -z "$(find "$log" -mmin +1)" ] && exit 0
fi
above=$(ps -o ppid= -p "$PPID" 2>/dev/null | tr -d ' ')
node=${quoted(process.execPath)}
cli=${quoted(cli)}
if [ -x "$node" ] && [ -e "$cli" ]; then set -- "$node" "$cli"; else set -- insight-flow; fi
export INSIGHT_FLOW_CONFIG_DIR="$dir"
printf '%s' "$in" | "$@" at-work note --owners "$PPID,$above" >/dev/null 2>&1 &
exit 0
`;

const self = (): string => join(dirname(fileURLToPath(import.meta.url)), "cli.js");

/**
 * Claude Code's settings folders in the home folder: `~/.claude` and the likes of `~/.claude-work`.
 * One of the second kind holds a .claude.json once it was used. Other programs have folders with
 * such names too, and so do backups.
 */
function profileFolders(home: string): string[] {
  // The script is one for a shell, which Windows does not have.
  const names = platform() !== "win32" && existsSync(home) ? readdirSync(home) : [];
  const backup = /[-_.](?:backup|bak|old|copy)(?:[-_.\d]|$)/i;
  return names
    .filter((n) => n === ".claude" || (/^\.claude-[\w.-]+$/.test(n) && !backup.test(n)))
    .filter((n) =>
      (n === ".claude" ? ["projects", "settings.json"] : [".claude.json"]).some((file) =>
        existsSync(join(home, n, file)),
      ),
    )
    .sort();
}

interface Handler {
  command?: string;
  [key: string]: unknown;
}
interface Settings {
  hooks?: Record<string, { matcher?: string; hooks?: Handler[] }[]>;
  [key: string]: unknown;
}

const isOurs = (handler: Handler): boolean => String(handler?.command).includes("/at-work.sh");

/** The settings of a profile with the script in them or without it. */
function withScript(settings: Settings, on: boolean): Settings {
  const hooks: NonNullable<Settings["hooks"]> = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const left = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks) || !group.hooks.some(isOurs)) return [group];
      const others = group.hooks.filter((handler) => !isOurs(handler));
      return others.length ? [{ ...group, hooks: others }] : [];
    });
    if (left.length || !groups.length) hooks[event] = left;
  }
  for (const { event, matcher } of on ? MOMENTS : []) {
    const command = `${quoted(scriptPath())} ${event}`;
    const group = {
      ...(matcher && { matcher }),
      hooks: [{ type: "command", command, timeout: 10 }],
    };
    hooks[event] = [...(hooks[event] ?? []), group];
  }
  if (Object.keys(hooks).length) return { ...settings, hooks };
  const { hooks: _none, ...rest } = settings;
  return rest;
}

const parsed = (path: string): Settings => {
  if (!existsSync(path)) return {};
  const settings = JSON.parse(readFileSync(path, "utf-8")) as unknown;
  if (settings && typeof settings === "object" && !Array.isArray(settings)) {
    return settings as Settings;
  }
  throw new Error("not an object");
};

export interface AtWorkProfile {
  profile: string;
  on: boolean;
  error?: string;
}

/** Each Claude Code profile, and whether the script is in it. */
export function atWorkProfiles(home = homedir()): AtWorkProfile[] {
  return profileFolders(home).map((profile) => {
    try {
      const { hooks = {} } = parsed(join(home, profile, "settings.json"));
      const on = Object.values(hooks).some(
        (groups) => Array.isArray(groups) && groups.some((group) => group?.hooks?.some(isOurs)),
      );
      return { profile, on };
    } catch {
      return { profile, on: false, error: "Its settings.json can't be read." };
    }
  });
}

/** Writes the script when it is missing or another version of insight-flow wrote it. */
function writeScript(cli: string): void {
  const text = script(cli);
  if (existsSync(scriptPath()) && readFileSync(scriptPath(), "utf-8") === text) return;
  mkdirSync(getGlobalConfigDir(), { recursive: true });
  writeFileSync(`${scriptPath()}.new`, text, { mode: 0o755 });
  renameSync(`${scriptPath()}.new`, scriptPath());
}

/** After an update of insight-flow the script starts the new program. Does nothing while it is off. */
export function refreshAtWork(cli = self(), home = homedir()): void {
  if (atWorkProfiles(home).some((p) => p.on)) writeScript(cli);
}

/**
 * Switches it on or off, in all profiles or in the named ones. A running session follows the change
 * by itself. Settings that can't be read are left as they are, and the profile says so.
 */
export function switchAtWork(
  on: boolean,
  { only, cli = self(), home = homedir() }: { only?: string[]; cli?: string; home?: string } = {},
): AtWorkProfile[] {
  if (on) writeScript(cli);
  const failed = new Map<string, string>();
  for (const profile of profileFolders(home)) {
    if (only && !only.includes(profile)) continue;
    const path = join(home, profile, "settings.json");
    try {
      const before = parsed(path);
      const after = withScript(before, on);
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      // Settings can be a link to a file that several profiles share, or that is in a repository.
      const file = existsSync(path) ? realpathSync(path) : path;
      const mode = existsSync(file) ? statSync(file).mode : 0o600;
      writeFileSync(`${file}.insight-flow`, JSON.stringify(after, null, 2) + "\n", { mode });
      renameSync(`${file}.insight-flow`, file);
    } catch (e) {
      failed.set(profile, e instanceof Error ? e.message : String(e));
    }
  }
  const now = atWorkProfiles(home);
  if (now.some((p) => p.on)) {
    showAtWork();
  } else {
    rmSync(scriptPath(), { force: true });
    forgetAtWork();
  }
  return now.map((p) => (failed.has(p.profile) ? { ...p, error: failed.get(p.profile) } : p));
}
