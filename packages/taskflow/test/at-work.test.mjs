/**
 * Who works on what now: a script in the person's Claude Code profiles tells about the moments of
 * each session, and insight-flow makes one picture of them for its own pages and for the other
 * tools on the computer. Requires a prior build (dist/ present).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { taskIn, whereIs } from "../dist/index.js";

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MINUTE = 60_000;

/** A home with two Claude Code profiles, and a project with one command. */
function computer(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "at-work-")));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  mkdirSync(join(home, ".claude-work"));
  writeFileSync(join(home, ".claude-work", ".claude.json"), "{}");
  mkdirSync(join(home, ".claude-backup"));
  writeFileSync(join(home, ".claude-backup", ".claude.json"), "{}");
  const shop = join(home, "code", "shop");
  mkdirSync(join(shop, ".git"), { recursive: true });
  writeFileSync(join(shop, ".git", "HEAD"), "ref: refs/heads/main\n");
  mkdirSync(join(shop, ".claude", "commands"), { recursive: true });
  writeFileSync(join(shop, ".claude", "commands", "task-leader.md"), "Lead.\n");
  const dir = join(home, ".insight-flow");
  const { INSIGHT_FLOW_CONFIG_DIR: _none, CLAUDE_PROJECT_DIR: _too, ...env } = process.env;
  Object.assign(env, { HOME: home, USERPROFILE: home });
  const cli = (args, input = "") =>
    spawnSync(process.execPath, [CLI, "at-work", ...args], {
      cwd: shop,
      env,
      input,
      encoding: "utf-8",
    });
  const now = () => JSON.parse(cli(["--json"]).stdout).sessions;
  /** A moment of a session, as Claude Code gives it to a hook. */
  const tell = (event, more = {}) => {
    const session_id = more.session_id ?? "s1";
    const transcript_path = `${home}/.claude-work/projects/-code-shop/${session_id}.jsonl`;
    const input = { session_id, transcript_path, cwd: shop, hook_event_name: event, ...more };
    const r = cli(["note", "--owners", String(process.pid)], JSON.stringify(input));
    assert.equal(r.status, 0, r.stderr);
  };
  const log = (session = "s1") => join(dir, "at-work", `${session}.jsonl`);
  return { home, shop, dir, env, cli, now, tell, log };
}

test("the Leader, its subagents and the task are there from the prompt to the end of the turn", (t) => {
  const { shop, now, tell, dir } = computer(t);
  tell("SessionStart", { source: "startup" });
  assert.equal(now()[0].state, "idle");

  tell("UserPromptSubmit", { prompt: "/task-leader T-42 and keep the password hunter2 out of it" });
  tell("SubagentStart", { agent_id: "a1", agent_type: "team-tester" });
  const [who] = now();
  assert.deepEqual(
    [who.name, who.project, who.branch, who.profile, who.agent, who.title, who.task, who.state],
    ["shop", shop, "main", "work", "task-leader", "Leader", "T-42", "working"],
  );
  assert.deepEqual(
    who.team.map((m) => [m.agent, m.title]),
    [["team-tester", "Tester"]],
  );

  // The same picture lies in a file for the other tools, and nothing that was said is in it.
  const file = join(dir, "at-work.json");
  assert.equal(JSON.parse(readFileSync(file, "utf-8")).sessions[0].task, "T-42");
  const kept = [file, ...readdirSync(join(dir, "at-work")).map((f) => join(dir, "at-work", f))];
  for (const f of kept) {
    assert.doesNotMatch(readFileSync(f, "utf-8"), /hunter2|password|keep/);
    assert.equal(statSync(f).mode & 0o077, 0, `${f} is the person's alone`);
  }

  tell("SubagentStop", { agent_id: "a1", agent_type: "team-tester" });
  assert.deepEqual(now()[0].team, []);
  tell("Stop", { background_tasks: [] });
  assert.equal(now()[0].state, "idle");
  tell("UserPromptSubmit", { prompt: "go on" });
  assert.deepEqual([now()[0].title, now()[0].task], ["Leader", "T-42"], "it is still the Leader");
  tell("SessionEnd", { reason: "other" });
  assert.deepEqual(now(), []);
  tell("SessionStart", { source: "resume" });
  assert.equal(now()[0].task, "T-42", "a resumed session knows what it was on");
});

test("a wait for the person ends with the next tool, and a subagent can go on after the turn", (t) => {
  const { now, tell } = computer(t);
  tell("UserPromptSubmit", { prompt: "/task-leader T-7" });
  tell("PermissionRequest", { tool_name: "Bash", tool_input: { command: "secret-command" } });
  assert.equal(now()[0].state, "waiting");
  tell("PostToolUse", { tool_name: "Bash" });
  assert.equal(now()[0].state, "working");

  tell("SubagentStart", { agent_id: "a1", agent_type: "team-tester" });
  tell("SubagentStart", { agent_id: "a2", agent_type: "team-reviewer" });
  // The Tester works in the background. The Reviewer was stopped without a word.
  tell("Stop", { background_tasks: [{ id: "a1", agent_type: "team-tester", status: "running" }] });
  assert.deepEqual([now()[0].state, now()[0].team.map((m) => m.title)], ["working", ["Tester"]]);
  tell("PostToolUse", { tool_name: "Read", agent_id: "a1" });
  tell("Notification", { notification_type: "idle_prompt" });
  assert.equal(now()[0].team.length, 1, "the turn ended before, so the Tester goes on");
  tell("SubagentStop", { agent_id: "a1", agent_type: "team-tester" });
  assert.equal(now()[0].state, "idle");

  tell("UserPromptSubmit", { prompt: "/task-leader" });
  assert.equal(now()[0].task, "", "another run of the command is another task");
  tell("SubagentStart", { agent_id: "a3", agent_type: "team-tester" });
  tell("Notification", { notification_type: "idle_prompt" });
  assert.deepEqual([now()[0].state, now()[0].team], ["idle", []], "the person pressed Escape");
});

test("who is gone or silent does not count as working", (t) => {
  const { now, tell, log } = computer(t);
  tell("UserPromptSubmit", { prompt: "/task-leader T-1" });
  const [line] = readFileSync(log(), "utf-8").trim().split("\n");
  const at = (minutes, more = {}) =>
    JSON.stringify({ ...JSON.parse(line), t: Date.now() - minutes * MINUTE, ...more }) + "\n";
  writeFileSync(log(), at(14));
  assert.equal(now()[0].state, "working");
  writeFileSync(log(), at(16));
  assert.equal(now()[0].state, "idle", "nobody works for a quarter of an hour without a tool");
  // A process that ended without saying so.
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  writeFileSync(log(), at(1, { pid: dead }));
  assert.deepEqual(now(), []);
  writeFileSync(log(), at(60 * 24 * 8));
  now();
  assert.equal(existsSync(log()), false, "after a week its file goes too");
  // What is broken is left alone.
  writeFileSync(log("s2"), "{ not json\n\n");
  assert.deepEqual(now(), []);
});

test("only a command that exists counts, and a task is found where a person names one", (t) => {
  const { home, now, tell } = computer(t);
  tell("UserPromptSubmit", { prompt: "/usr/bin is a folder" });
  assert.deepEqual([now()[0].agent, now()[0].title], ["", "Claude"]);
  // A command of the profile, after the line that an editor adds.
  mkdirSync(join(home, ".claude-work", "skills", "lead"), { recursive: true });
  writeFileSync(join(home, ".claude-work", "skills", "lead", "SKILL.md"), "Lead.\n");
  tell("UserPromptSubmit", { prompt: "<ide_opened_file>a.ts</ide_opened_file>\n/lead 281" });
  assert.deepEqual([now()[0].agent, now()[0].task], ["lead", "#281"]);

  const found = {
    "t-42": "T-42",
    "go on with ACM-412, please": "ACM-412",
    "feat/ACM-412-export": "ACM-412",
    "feat/N204-list": "N204",
    "#31": "#31",
    "fix #31 again": "#31",
    281: "#281",
    "the export in UTF-8 with SHA-256": "",
    "sub-task-3 of x": "",
    "feat/export": "",
    "": "",
  };
  for (const [text, task] of Object.entries(found)) assert.equal(taskIn(text), task, text);
});

test("a worktree belongs to its project, which can be a folder in a repository", (t) => {
  const { shop } = computer(t);
  const tree = join(shop, ".worktrees", "T-42");
  mkdirSync(join(shop, ".git", "worktrees", "T-42"), { recursive: true });
  mkdirSync(join(tree, "apps", "web"), { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${shop}/.git/worktrees/T-42\n`);
  writeFileSync(join(shop, ".git", "worktrees", "T-42", "HEAD"), "ref: refs/heads/feat/T-42-x\n");
  assert.deepEqual(whereIs(join(tree, "apps", "web")), { project: shop, branch: "feat/T-42-x" });
  mkdirSync(join(shop, "apps", "web"), { recursive: true });
  writeFileSync(join(shop, "apps", "web", "taskflow.config.json"), "{}");
  assert.equal(whereIs(join(tree, "apps", "web")).project, join(shop, "apps", "web"));
  assert.deepEqual(whereIs(tmpdir()), { project: resolve(tmpdir()), branch: "" });
});

test("the switch puts the script into each profile and takes away only what it put there", (t) => {
  const { home, dir, cli } = computer(t);
  const other = { type: "command", command: "/opt/other --event Stop" };
  const mine = { model: "opus", hooks: { Stop: [{ hooks: [other] }] }, permissions: { allow: [] } };
  const settings = join(home, ".claude-work", "settings.json");
  writeFileSync(settings, JSON.stringify(mine, null, 2));
  // A profile can share its settings with another place through a link.
  writeFileSync(join(home, "shared.json"), "{}\n");
  symlinkSync(join(home, "shared.json"), join(home, ".claude", "settings.json"));

  assert.match(cli([]).stdout, /\.claude: off\n\.claude-work: off\nSwitch it on/);
  assert.equal(existsSync(dir), false, "looking writes nothing");
  assert.match(cli(["--on"]).stdout, /\.claude: on\n\.claude-work: on\n$/);
  assert.equal(existsSync(join(home, ".claude-backup", "settings.json")), false);
  const after = JSON.parse(readFileSync(settings, "utf-8"));
  assert.deepEqual(Object.keys(after), Object.keys(mine));
  assert.deepEqual(after.hooks.Stop[0], { hooks: [other] });
  assert.match(after.hooks.PreToolUse[0].matcher, /AskUserQuestion/);
  assert.ok(realpathSync(join(home, ".claude", "settings.json")).endsWith("shared.json"));
  assert.match(readFileSync(join(home, "shared.json"), "utf-8"), /at-work\.sh/);

  // Twice is as good as once.
  const once = readFileSync(settings, "utf-8");
  cli(["--on"]);
  assert.equal(readFileSync(settings, "utf-8"), once);

  cli(["--off", "--profile", ".claude"]);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "shared.json"), "utf-8")), {});
  assert.equal(existsSync(join(dir, "at-work.sh")), true, "the other profile still uses it");
  cli(["--off"]);
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf-8")), mine);
  assert.equal(existsSync(join(dir, "at-work.sh")), false);
  assert.equal(existsSync(join(dir, "at-work.json")), false);
});

test("settings that can't be read stay as they are, and the person hears about it", (t) => {
  const { home, cli } = computer(t);
  const settings = join(home, ".claude", "settings.json");
  writeFileSync(settings, "{ // mine\n}");
  const r = cli(["--on"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\.claude: \S.*\n\.claude-work: on/);
  assert.equal(readFileSync(settings, "utf-8"), "{ // mine\n}");
  const { profiles } = JSON.parse(cli(["--off", "--profile", "none", "--json"]).stdout);
  assert.deepEqual(
    profiles.map((p) => [p.profile, p.on]),
    [
      [".claude", false],
      [".claude-work", true],
    ],
  );
});

test("the script tells insight-flow, and a tool starts it at most once a minute", async (t) => {
  const { home, shop, env, cli, now, log } = computer(t);
  cli(["--on"]);
  const { hooks } = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf-8"));
  const run = (event, more = {}) => {
    const input = JSON.stringify({ session_id: "s1", cwd: shop, hook_event_name: event, ...more });
    // Claude Code runs a hook in a shell with little more than the project's folder.
    const r = spawnSync("sh", ["-c", hooks[event][0].hooks[0].command], {
      env: { PATH: env.PATH, HOME: home, CLAUDE_PROJECT_DIR: shop },
      input,
      encoding: "utf-8",
    });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""]);
  };
  const lines = () => readFileSync(log(), "utf-8").trim().split("\n").length;
  const until = async (test) => {
    for (let i = 0; i < 100 && !test(); i++) await wait(50);
    assert.ok(test());
  };
  run("UserPromptSubmit", { prompt: "/task-leader T-42" });
  await until(() => existsSync(log()));
  await until(() => now()[0]?.state === "working");
  assert.equal(now()[0].pid, process.pid, "the session belongs to the process that ran the hook");

  run("PostToolUse", { tool_name: "Read", tool_response: "x".repeat(300_000) });
  await wait(600);
  assert.equal(lines(), 1, "it said a moment ago that it works");
  utimesSync(log(), new Date(Date.now() - 3 * MINUTE), new Date(Date.now() - 3 * MINUTE));
  run("PostToolUse", { tool_name: "Read" });
  await until(() => lines() === 2);
  run("PermissionRequest", { tool_name: "Bash" });
  await until(() => existsSync(`${log()}.wait`));
  run("PostToolUse", { tool_name: "Bash" });
  await until(() => !existsSync(`${log()}.wait`));
  await until(() => now()[0].state === "working");
});

test("the overview has the list and the switch, without folders, and only for its own page", async (t) => {
  const { home, shop, dir, env, tell } = computer(t);
  mkdirSync(dir, { recursive: true });
  const project = { id: "p1", label: "Shop", path: shop, port: 6050, bulkRegistered: false };
  writeFileSync(
    join(dir, "hub.json"),
    JSON.stringify({ projects: [{ ...project, registeredAt: new Date().toISOString() }] }),
  );
  const port = 21000 + Math.floor(Math.random() * 9000);
  const hub = spawn(process.execPath, [CLI, "master", "--port", String(port)], {
    cwd: home,
    env,
    stdio: "ignore",
  });
  t.after(() => hub.kill());
  const url = `http://localhost:${port}/api/hub/at-work`;
  const ask = (init) => fetch(url, init).then(async (r) => [r.status, await r.json()]);
  let first;
  for (let i = 0; i < 100 && !first; i++) {
    first = await ask().catch(() => wait(100));
  }
  assert.deepEqual(
    first[1].profiles.map((p) => [p.profile, p.on]),
    [
      [".claude", false],
      [".claude-work", false],
    ],
  );
  const post = (body, headers = {}) =>
    ask({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body });
  assert.equal((await post('{"on":true}', { Origin: "https://example.com" }))[0], 403);
  assert.equal((await post('{"on":"yes"}'))[0], 400);
  assert.equal(existsSync(join(home, ".claude", "settings.json")), false);

  const [status, on] = await post('{"on":true}');
  assert.deepEqual([status, on.profiles.every((p) => p.on)], [200, true]);
  tell("UserPromptSubmit", { prompt: "/task-leader T-42" });
  const [, seen] = await ask();
  assert.equal(seen.sessions[0].title, "Leader");
  assert.ok(seen.sessions[0].projectId, "a row can lead to its project");
  assert.equal(JSON.stringify(seen).includes(home), false, "no folder leaves the computer");
  assert.equal("pid" in seen.sessions[0], false);
});
