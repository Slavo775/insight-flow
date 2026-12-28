/**
 * What a project sets for its agents: a model, an effort, a cache and lessons, by hand or as AI
 * Session Lab proposes. It is put on top of the flow each time the flow is installed. And the
 * agents of each project are written down for the person's other tools. Requires a prior build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { givenUp, lessonsFor, withSuggestion } from "../dist/index.js";

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A project of its own home that works with a flow. */
function project(t, flow = "delivery") {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "learn-")));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const root = join(home, "shop");
  mkdirSync(root);
  const { CLAUDECODE: _agent, INSIGHT_FLOW_CONFIG_DIR: _dir, ...rest } = process.env;
  const env = { ...rest, HOME: home, USERPROFILE: home, INSIGHT_FLOW_NO_OPEN: "1" };
  const cli = (...args) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: "utf-8" });
  const init = cli("init", "--flow", flow, "--editor", "claude");
  assert.equal(init.status, 0, init.stderr);
  const read = (...path) => readFileSync(join(root, ...path), "utf-8");
  return { home, root, env, cli, read };
}

/** A stand-in for AI Session Lab that has one report and writes down what it is asked. */
function lab(home, report) {
  const bin = join(home, ".ai-session-lab", "bin");
  mkdirSync(bin, { recursive: true });
  const text =
    typeof report === "string" ? report : `cat << 'SAID'\n${JSON.stringify(report)}\nSAID\n`;
  writeFileSync(
    join(bin, "aisess"),
    `#!/bin/sh\necho "$@" >> "${bin}/asked"\n[ "$1" = agents ] || exit 0\n${text}`,
    { mode: 0o755 },
  );
  return () => readFileSync(join(bin, "asked"), "utf-8").trim().split("\n");
}

const both = (en) => ({ en, sk: `${en} (sk)` });
const proposal = (id, agent, more = {}) => ({
  id,
  agent,
  kind: "rule",
  stage: "candidate",
  text: both(`Rule ${id}.`),
  why: both("Because."),
  save_usd: 2,
  set: null,
  cards: 0,
  ...more,
});
const report = (...suggestions) => ({
  v: 1,
  project: "shop",
  level: "full",
  written: "2026-12-27T03:00:00Z",
  days: 14,
  agents: [],
  suggestions,
});

test("a setting and a lesson go into the agent's file and are there after the next install", (t) => {
  const { root, cli, read } = project(t);
  const tester = [".claude", "agents", "team-tester.md"];
  const before = read(...tester);
  const r = cli("tune", "team-tester", "--model", "sonnet", "--effort", "low", "--cache", "1h");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    cli("tune", "team-tester", "--lesson", "Run the failed test alone first.").status,
    0,
  );
  assert.equal(cli("tune", "*", "--lesson", "Use made-up data.").status, 0);
  const file = read(...tester);
  const [, head] = file.split("---\n");
  assert.match(head, /^model: "sonnet"$/m);
  assert.match(head, /^effort: low$/m);
  assert.match(head, /^experimental:\n  cacheTtl: 1h$/m);
  assert.match(
    file,
    /## Lessons of this project\n\n- Use made-up data\.\n- Run the failed test alone first\.\n$/,
  );
  // All agents get what is for all, also the ones that a person starts.
  const leader = read(".claude", "commands", "task-leader.md");
  assert.match(leader, /## Lessons of this project\n\n- Use made-up data\.\n$/);
  assert.doesNotMatch(leader, /failed test alone/);
  assert.match(
    cli("tune").stdout,
    /team-tester {2}Tester, sonnet, effort low, cache 1h\n {4}1\. Run/,
  );

  assert.equal(cli("use-flow", "delivery").status, 0);
  assert.equal(read(...tester), file, "the flow installed again keeps it");
  cli("tune", "team-tester", "--model", "default", "--effort", "default", "--cache", "default");
  cli("tune", "team-tester", "--forget", "1");
  cli("tune", "*", "--forget", "1");
  assert.equal(read(...tester), before, "nothing set is the flow as it comes");
  assert.equal(existsSync(join(root, "insightFlow", "tuning.json")), false);
});

test("what can't be set is refused, and nothing changes", (t) => {
  const { root, cli, read } = project(t);
  const no = (args, why) => {
    const r = cli("tune", ...args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, why);
  };
  no(["team-nobody", "--model", "sonnet"], /no agent 'team-nobody'.*team-tester/);
  no(["task-leader", "--model", "sonnet"], /Only a subagent/);
  no(["team-tester", "--effort", "huge"], /effort/i);
  no(["team-tester", "--model", 'x"\ntools: Bash'], /one word/);
  no(["team-tester", "--forget", "1"], /no lesson number 1/);
  no(["team-tester", "--lesson"], /needs a value/);
  assert.equal(existsSync(join(root, "insightFlow", "tuning.json")), false);
  writeFileSync(join(root, "insightFlow", "tuning.json"), '{"team-tester":{"colour":"red"}}');
  no([], /tuning\.json can't be used/);
  assert.doesNotMatch(read(".claude", "agents", "team-tester.md"), /red/);
});

test("the step-by-step flow gets its lessons into the role files, and the rest of them stays", (t) => {
  const { root, cli, read } = project(t, "default");
  const role = JSON.parse(read("taskflow.config.json")).rolesDir ?? ".claude/roles";
  const file = join(root, role, "TASK_REVIEWER_ROLE.md");
  const mine = readFileSync(file, "utf-8") + "\nA line of mine.\n";
  writeFileSync(file, mine);
  assert.equal(cli("tune", "task-review", "--lesson", "Read the tests first.").status, 0);
  assert.equal(cli("tune", "task-review", "--lesson", "Then the docs.").status, 0);
  const taught = readFileSync(file, "utf-8");
  assert.ok(taught.startsWith(mine.trimEnd()));
  assert.equal(taught.match(/## Lessons of this project/g).length, 1);
  assert.match(taught, /- Read the tests first\.\n- Then the docs\.\n<!--/);
  cli("tune", "task-review", "--forget", "2");
  cli("tune", "task-review", "--forget", "1");
  assert.equal(readFileSync(file, "utf-8").trimEnd(), mine.trimEnd());
});

test("the agents of a project are written down for other tools", (t) => {
  const { home, root, cli } = project(t);
  cli("tune", "team-tester", "--model", "sonnet");
  const file = join(home, ".insight-flow", "agents.json");
  const { v, projects } = JSON.parse(readFileSync(file, "utf-8"));
  assert.deepEqual([v, projects.length], [1, 1]);
  const [mine] = projects;
  assert.deepEqual([mine.path, mine.flow.title], [root, "Delivery team"]);
  const of = (name) => mine.agents.find((a) => a.name === name);
  assert.deepEqual(
    [of("task-leader").title, of("task-leader").kind, of("task-leader").file],
    ["Leader", "command", ".claude/commands/task-leader.md"],
  );
  assert.deepEqual(
    [of("team-tester").title, of("team-tester").calledBy, of("team-tester").model],
    ["Tester", ["task-leader"], "sonnet"],
  );
  assert.equal(of("team-tester").file, ".claude/agents/team-tester.md");
  // A project that is gone is not in it any more.
  writeFileSync(
    file,
    JSON.stringify({ v, projects: [{ ...mine, path: join(home, "gone") }, mine] }),
  );
  cli("use-flow", "delivery");
  const paths = JSON.parse(readFileSync(file, "utf-8")).projects.map((p) => p.path);
  assert.deepEqual(paths, [root]);
});

test("a proposal becomes a setting, or a lesson that knows where it came from", () => {
  const now = { effort: "low", lessons: [{ text: "Mine." }] };
  const model = proposal("t1", "team-tester", { set: { model: "sonnet", effort: "medium" } });
  assert.deepEqual(withSuggestion(now, model, "x"), { ...now, model: "sonnet", effort: "medium" });
  const once = withSuggestion(now, proposal("t2", null), "Short output.");
  assert.deepEqual(once.lessons[1], { text: "Short output.", from: "ai-session-lab:t2" });
  assert.equal(withSuggestion(once, proposal("t2", null), "Shorter.").lessons.length, 2);
  assert.deepEqual(givenUp(once, { lessons: [{ text: "Mine." }] }), ["t2"]);
  assert.deepEqual(givenUp(once, once), []);
  const tuning = { "*": { lessons: [{ text: "All." }] }, a: { lessons: [{ text: "A." }] } };
  assert.deepEqual(
    lessonsFor(tuning, "a").map((l) => l.text),
    ["All.", "A."],
  );
});

test("the dashboard shows the lab's proposals, and one click puts them into the agent", async (t) => {
  const { home, root, env, read } = project(t);
  const asked = lab(
    home,
    report(
      proposal("t1111111", "team-tester", { kind: "cache", set: { cacheTtl: "1h" } }),
      proposal("t2222222", null),
    ),
  );
  const config = JSON.parse(read("taskflow.config.json"));
  writeFileSync(
    join(root, "taskflow.config.json"),
    JSON.stringify({ ...config, master: { standalone: true } }),
  );
  const port = 9900 + Math.floor(Math.random() * 100);
  const ui = spawn(process.execPath, [CLI, "ui", "--port", String(port)], {
    cwd: root,
    env,
    stdio: "ignore",
  });
  t.after(() => ui.kill());
  const ask = async (path, init) => {
    const res = await fetch(`http://localhost:${port}${path}`, init);
    return [res.status, await res.json()];
  };
  let first;
  for (let i = 0; i < 100 && !first; i++) first = await ask("/api/lab").catch(() => wait(100));
  assert.deepEqual([first[1].state, first[1].suggestions.length], ["ok", 2]);

  const [status, taken] = await ask("/api/lab/t1111111/take", { method: "POST" });
  assert.deepEqual([status, taken.agent, taken.untold], [200, "team-tester", undefined]);
  assert.deepEqual(taken.files, [".claude/agents/team-tester.md"]);
  assert.match(read(".claude", "agents", "team-tester.md"), /cacheTtl: 1h/);
  assert.ok(asked().includes(`rule t1111111 implement --project ${root}`));

  await ask("/api/lab/t2222222/take", { method: "POST" });
  const [, { all, agents }] = await ask("/api/tuning");
  assert.deepEqual(all.lessons[0].from, "ai-session-lab:t2222222");
  assert.deepEqual(agents.find((a) => a.name === "team-tester").set, { cacheTtl: "1h" });
  // Taken out by hand, the lab hears that the project has it no more.
  const put = (agent, body) =>
    ask(`/api/tuning/${encodeURIComponent(agent)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await put("*", { lessons: [] }))[0], 200);
  for (let i = 0; i < 50 && !asked().some((l) => /unimplement/.test(l)); i++) await wait(50);
  assert.ok(asked().includes(`rule t2222222 unimplement --project ${root}`));
  assert.equal((await put("team-tester", { colour: "red" }))[0], 400);
  assert.equal((await ask("/api/lab/t9999999/take", { method: "POST" }))[0], 400);
  assert.equal((await ask("/api/lab/t1111111/refuse", { method: "POST" }))[0], 200);
  assert.ok(asked().includes("rule t1111111 reject"));
  const res = await fetch(`http://localhost:${port}/api/lab/t1111111/take`, {
    method: "POST",
    headers: { Origin: "https://example.com" },
  });
  assert.equal(res.status, 403, "another site can't change an agent");
});
