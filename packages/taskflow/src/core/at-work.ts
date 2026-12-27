import { spawnSync } from "node:child_process";
import {
  appendFileSync,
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
import { basename, dirname, join, relative, resolve } from "node:path";
import { getGlobalConfigDir, pidAlive } from "./global-config.js";

/**
 * Who works on what now.
 *
 * A script that the person switched on (agents/at-work-hooks.ts) tells about a few moments of each
 * Claude Code session: a prompt, a subagent that starts or ends, a wait for the person, the end of
 * a turn. Each is one line in a file of that session, so moments that come at once lose nothing.
 * The picture of all sessions is made from those files and written to `~/.insight-flow/at-work.json`.
 * It is the door for the person's other tools on the same computer, such as Tasks, which shows on a
 * task who works on it.
 *
 * Nothing that was said is kept: only the name of a command, and the number of a task in it.
 */
export interface AtWork {
  session: string;
  /** The Claude Code profile, `work` for `~/.claude-work`. Empty for `~/.claude`. */
  profile: string;
  /** The project's folder, also when the session runs in a worktree of it. */
  project: string;
  name: string;
  branch: string;
  /** What the command or the branch names: `T-42`, `N03`, `ACM-412` or `#31`. */
  task: string;
  state: "working" | "waiting" | "idle";
  /** The command that the session runs, such as `task-leader`. Empty for a plain session. */
  agent: string;
  title: string;
  /** Since when it works on this command, or since its first prompt. */
  since: string;
  /** The subagents that work for it now. */
  team: { agent: string; title: string; since: string }[];
  /** The last sign of life. A session at work gives one at least each minute that it uses a tool. */
  last: string;
  /** The process of Claude Code, 0 when it is not known. Once it is gone, so is the session. */
  pid: number;
}

type Moment = "begin" | "prompt" | "start" | "stop" | "wait" | "go" | "done" | "idle" | "end";

interface Line {
  t: number;
  m: Moment;
  agent?: string;
  id?: string;
  task?: string;
  /** The subagents that go on after the turn ended. */
  still?: string[];
  profile?: string;
  project?: string;
  name?: string;
  branch?: string;
  pid?: number;
}

const MINUTE = 60_000;
/** A session at work that is silent for longer was interrupted, which Claude Code does not always say. */
export const QUIET = 15 * MINUTE;
/** A session without a word for this long counts as gone when its process is not known. */
const SILENT = 12 * 60 * MINUTE;
/** After this long its file goes too. Until then a resumed session still knows what it was on. */
const OLD = 7 * 24 * 60 * MINUTE;

const folder = (): string => join(getGlobalConfigDir(), "at-work");
const picture = (): string => join(getGlobalConfigDir(), "at-work.json");
const fileOf = (session: string): string => join(folder(), `${session}.jsonl`);
const isId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const isName = (name: unknown): name is string =>
  typeof name === "string" && /^[\p{L}\p{N}][\p{L}\p{N} ._:-]{0,79}$/u.test(name);
const read = (path: string): string => {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return "";
  }
};

/** `team-tester` as a person says it: Tester. */
export function agentTitle(agent: string): string {
  const plain = agent
    .replace(/^.*:/, "")
    .replace(/^(?:team|task)-/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return plain ? plain[0].toUpperCase() + plain.slice(1) : agent;
}

/** The number of a task in what a person typed after a command, or in the name of a branch. */
export function taskIn(text: string): string {
  const key =
    /(?<![\w-])(?!(?:UTF|SHA|ISO|RFC|GPT|CVE)-)([Tt]-\d{1,9}|N\d{2,9}|[A-Z][A-Z0-9_]{1,15}-\d{1,9})(?!\w)/;
  const number = /^\s*#?(\d{1,9})\s*$/.exec(text) ?? /(?<![\w&])#(\d{1,9})(?!\w)/.exec(text);
  return key.exec(text)?.[1].toUpperCase() ?? (number ? `#${number[1]}` : "");
}

/** The project of a folder and the branch there. A worktree belongs to the project it was made from. */
export function whereIs(root: string): { project: string; branch: string } {
  let at = resolve(root);
  while (!existsSync(join(at, ".git")) && dirname(at) !== at) at = dirname(at);
  const own = join(at, ".git");
  if (!existsSync(own)) return { project: resolve(root), branch: "" };
  const link = statSync(own).isFile() ? /^gitdir:\s*(.+)$/m.exec(read(own))?.[1]?.trim() : "";
  const git = link ? resolve(at, link) : own;
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(read(join(git, "HEAD")))?.[1]?.trim() ?? "";
  const top = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(git)?.[1] ?? at;
  // A project can be a folder in a repository.
  const inside = join(top, relative(at, resolve(root)));
  return { project: existsSync(join(inside, "taskflow.config.json")) ? inside : top, branch };
}

function nameOf(project: string): string {
  try {
    const { projectName } = JSON.parse(read(join(project, "taskflow.config.json")));
    if (typeof projectName === "string" && projectName.trim()) return projectName.trim();
  } catch {
    // no config, or not one we can read
  }
  return basename(project);
}

/** The first of these processes that is no shell, or one above it. A hook runs in a shell of Claude Code. */
function owner(pids: number[]): number {
  for (let pid of pids) {
    for (let i = 0; i < 4 && pid > 1; i++) {
      const ps = spawnSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], {
        encoding: "utf-8",
        timeout: 2000,
      });
      const found = /^\s*(\d+)\s+(.+?)\s*$/.exec(ps.stdout ?? "");
      if (!found) break;
      if (!/^-?(?:.*\/)?(?:sh|bash|zsh|dash|ksh|fish|env)$/.test(found[2])) return pid;
      pid = Number(found[1]);
    }
  }
  return 0;
}

/** A command that the prompt starts with, and what comes after it. It has to be one that is there. */
function commandIn(prompt: string, homes: string[]): { agent: string; rest: string } | null {
  // An editor can put the name of the open file before what the person typed.
  const found = /^\/([A-Za-z][\w-]{0,79})(?:[ \t]+(.*))?$/m.exec(prompt.slice(0, 20_000));
  if (!found) return null;
  const files = [`commands/${found[1]}.md`, `skills/${found[1]}/SKILL.md`];
  const there = homes.some((home) => files.some((file) => existsSync(join(home, file))));
  return there ? { agent: found[1], rest: found[2] ?? "" } : null;
}

function linesOf(session: string): Line[] {
  return read(fileOf(session))
    .split("\n")
    .flatMap((text) => {
      try {
        const line = JSON.parse(text) as Line;
        return Number.isFinite(line?.t) && typeof line.m === "string" ? [line] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.t - b.t);
}

/** What the moments of one session come to. */
function fold(session: string, lines: Line[], now: number): AtWork {
  const place: Partial<Line> = {};
  const team = new Map<string, { agent: string; title: string; since: string }>();
  const iso = (t: number): string => new Date(t).toISOString();
  let agent = "";
  let task = "";
  let since = 0;
  let turn = false;
  let waiting = false;
  for (const line of lines) {
    for (const key of ["profile", "project", "name", "branch", "pid"] as const) {
      if (line[key] !== undefined) Object.assign(place, { [key]: line[key] });
    }
    if (line.m === "prompt") {
      if (line.agent && line.agent !== agent) since = line.t;
      if (line.agent) agent = line.agent;
      // Another run of a command is another task, also when it names none.
      if (line.agent || line.task) task = line.task ?? "";
      since ||= line.t;
    } else if (line.m === "start" && line.id) {
      const name = line.agent ?? "";
      team.set(line.id, { agent: name, title: agentTitle(name), since: iso(line.t) });
    } else if (line.m === "stop" && line.id) {
      team.delete(line.id);
    } else if (line.m === "done" && line.still) {
      for (const [id, who] of team) {
        if (!line.still.includes(id) && !line.still.includes(who.agent)) team.delete(id);
      }
    } else if (line.m === "begin" || line.m === "end" || (line.m === "idle" && turn)) {
      // When nothing happens and the turn never ended, it was interrupted with all that it started.
      team.clear();
    }
    // What a subagent does says nothing about the turn of the one that called it.
    if (line.m === "prompt" || (line.m === "go" && !line.id)) turn = true;
    if (["begin", "done", "idle", "end"].includes(line.m)) turn = false;
    if (line.m !== "start" && line.m !== "stop") waiting = line.m === "wait";
  }
  const { project = "", branch = "" } = place;
  const last = lines[lines.length - 1].t;
  const busy = (turn || team.size > 0) && now - last < QUIET;
  return {
    session,
    profile: place.profile ?? "",
    project,
    name: place.name ?? basename(project),
    branch,
    task: task || taskIn(branch),
    state: waiting ? "waiting" : busy ? "working" : "idle",
    agent,
    title: agent ? agentTitle(agent) : "Claude",
    since: iso(since || lines[0].t),
    team: waiting || busy ? [...team.values()] : [],
    last: iso(last),
    pid: place.pid ?? 0,
  };
}

const sessions = (): string[] => {
  try {
    return readdirSync(folder())
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => file.slice(0, -6));
  } catch {
    return [];
  }
};

/** Everyone who is here now, the one that spoke last first. */
export function atWork(now = Date.now()): AtWork[] {
  return sessions()
    .flatMap((session) => {
      const lines = linesOf(session);
      if (!lines.length) return [];
      const last = lines[lines.length - 1];
      const who = fold(session, lines, now);
      if (now - last.t > OLD) rmSync(fileOf(session), { force: true });
      const gone = who.pid ? !pidAlive(who.pid) : now - last.t > SILENT;
      return gone || last.m === "end" ? [] : [who];
    })
    .sort((a, b) => b.last.localeCompare(a.last));
}

/** A folder can have two names, through a link. */
export function isSameFolder(a: string, b: string): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  return a === b || real(a) === real(b);
}

/** A session as a page shows it. Its folder and its process are nobody else's business. */
export type AtWorkView = Omit<AtWork, "project" | "pid"> & { projectId?: string };

export function shownAtWork(who: AtWork, projectId?: string): AtWorkView {
  const { project: _project, pid: _pid, ...rest } = who;
  return projectId ? { ...rest, projectId } : rest;
}

/** Writes the picture anew. When a moment came in the meantime, once more, so the last one is in it. */
export function showAtWork(): void {
  mkdirSync(getGlobalConfigDir(), { recursive: true });
  const sizes = (): string =>
    sessions()
      .map((s) => `${s}:${statSync(fileOf(s), { throwIfNoEntry: false })?.size}`)
      .join();
  for (let i = 0, seen = "-"; i < 5; i++) {
    const now = sizes();
    if (now === seen) return;
    seen = now;
    const next = `${picture()}.${process.pid}`;
    const text = { v: 1, at: new Date().toISOString(), sessions: atWork() };
    writeFileSync(next, JSON.stringify(text, null, 1) + "\n", { mode: 0o600 });
    renameSync(next, picture());
  }
}

/** Forgets everybody: the person switched it off. */
export function forgetAtWork(): void {
  rmSync(folder(), { recursive: true, force: true });
  rmSync(picture(), { force: true });
}

function momentOf(input: Record<string, unknown>): Moment | "" {
  const idle = input.notification_type === "idle_prompt";
  const asks = /^(?:permission_prompt|elicitation_(?:url_)?dialog|agent_needs_input)$/;
  const moments: Record<string, Moment | ""> = {
    SessionStart: input.source === "compact" ? "" : "begin",
    UserPromptSubmit: "prompt",
    SubagentStart: "start",
    SubagentStop: "stop",
    PermissionRequest: "wait",
    PreToolUse: "wait",
    Notification: idle ? "idle" : asks.test(String(input.notification_type)) ? "wait" : "",
    PostToolUse: "go",
    Stop: "done",
    SessionEnd: "end",
  };
  return moments[String(input.hook_event_name)] ?? "";
}

/**
 * Takes down one moment from what Claude Code gives a hook. What cannot be read is left alone.
 * @param pids the processes above the hook, the nearest first
 */
export function noteHook(
  raw: string,
  {
    env = process.env,
    now = Date.now(),
    pids = [],
  }: { env?: NodeJS.ProcessEnv; now?: number; pids?: number[] } = {},
): void {
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  const session = input?.session_id;
  if (!isId(session)) return;
  const moment = momentOf(input);
  const known = existsSync(fileOf(session));
  if (!moment || (moment === "end" && !known)) return;
  const line: Line = { t: now, m: moment };
  if (isId(input.agent_id) && ["start", "stop", "go"].includes(moment)) {
    line.id = input.agent_id;
    if (moment === "start" && isName(input.agent_type)) line.agent = input.agent_type;
  }
  if (moment === "done" && Array.isArray(input.background_tasks)) {
    line.still = (input.background_tasks as Record<string, unknown>[])
      .flatMap((task) => [task?.id, task?.agent_type])
      .filter(isName);
  }
  // The place is needed once in a while only, and the branch can change with each prompt.
  if (moment === "begin" || moment === "prompt" || !known) {
    const root = env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" ? input.cwd : "");
    if (!root) return;
    const { project, branch } = whereIs(root);
    const [home = "", profile = ""] =
      /^.*[\\/]\.claude(?:-([\w.-]+))?(?=[\\/]projects[\\/])/.exec(
        String(input.transcript_path ?? ""),
      ) ?? [];
    const pid = owner(pids);
    Object.assign(line, { profile, project, name: nameOf(project), branch, ...(pid && { pid }) });
    if (moment === "prompt" && typeof input.prompt === "string") {
      const homes = [join(root, ".claude"), home].filter(Boolean);
      const command = commandIn(input.prompt, homes);
      const task = command && taskIn(command.rest);
      if (command) line.agent = command.agent;
      if (task) line.task = task;
    }
  }
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  appendFileSync(fileOf(session), JSON.stringify(line) + "\n", { mode: 0o600 });
  // The script looks at this file to know whether the next tool ends a wait.
  const wait = `${fileOf(session)}.wait`;
  if (moment === "wait") writeFileSync(wait, "", { mode: 0o600 });
  else if (moment !== "start" && moment !== "stop") rmSync(wait, { force: true });
  showAtWork();
}
