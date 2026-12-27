/**
 * The Delivery flow: a Leader runs a team of roles, a Release master merges. What it
 * promises, what `init` and `use-flow` leave in a project, and how a project that works
 * step by step gets there and back. Requires a prior build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_PROJECTS,
  COMPOSED_AGENTS,
  DELIVERY_PROJECT,
  MODULE_REGISTRY,
  NEW_PROJECT_FLOW,
  composeAgentById,
  currentFlowNodes,
} from "../dist/index.js";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const COMMANDS = [
  "task-designer.md",
  "task-leader.md",
  "task-release-master.md",
  "task-reviewer.md",
];
const ROLES = [
  "team-designer",
  "team-developer",
  "team-documenter",
  "team-reviewer",
  "team-tester",
];
const RULES = ".claude/skills/delivery-rules/SKILL.md";

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), "if-delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (...args) =>
    execFileSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf-8" });
  const read = (path) => readFileSync(join(dir, path), "utf-8");
  const list = (path) => (existsSync(join(dir, path)) ? readdirSync(join(dir, path)).sort() : []);
  return { dir, cli, read, list, config: () => JSON.parse(read("taskflow.config.json")) };
}

test("a new project gets the team, its rules and nothing of the step-by-step flow", (t) => {
  const p = project(t);
  p.cli("init");
  assert.equal(NEW_PROJECT_FLOW, "delivery");
  assert.equal(p.config().flows.defaultFlow, "delivery");
  assert.deepEqual(p.list(".claude/commands"), COMMANDS);
  assert.deepEqual(
    p.list(".claude/agents"),
    ROLES.map((r) => `${r}.md`),
  );
  assert.match(p.read(RULES), /^---\nname: delivery-rules\n/);
  assert.equal(existsSync(join(p.dir, ".claude/roles")), false);
  assert.match(p.read("CLAUDE.md"), /in the flow \*\*Delivery team\*\*/);
  assert.match(p.read("CLAUDE.md"), /`\/task-leader`/);
  assert.doesNotMatch(p.read("CLAUDE.md"), /task-analyze|taskmaster/);
  assert.match(p.read(".gitignore"), /^\.worktrees\/$/m);
  // A second run changes nothing.
  const before = p.read("CLAUDE.md") + p.read(".claude/settings.json") + p.read(".gitignore");
  p.cli("init");
  assert.equal(
    p.read("CLAUDE.md") + p.read(".claude/settings.json") + p.read(".gitignore"),
    before,
  );
});

test("a task of the flow walks through its own statuses, and through no other", (t) => {
  const p = project(t);
  p.cli("init");
  const made = JSON.parse(p.cli("create", "--title", "Export", "--type", "feat", "--by", "leader"));
  assert.equal(made.flowId, "delivery");
  for (const s of DELIVERY_PROJECT.statuses.map((x) => x.id)) {
    p.cli("status", "--id", made.id, "--status", s, "--by", "leader");
  }
  const wrong = spawnSync(
    process.execPath,
    [CLI, "status", "--id", made.id, "--status", "fixing"],
    {
      cwd: p.dir,
    },
  );
  assert.notEqual(wrong.status, 0);
});

test("an existing project keeps its flow until somebody switches it, and can go back", (t) => {
  const p = project(t);
  p.cli("init", "--flow", "default");
  const old = p.list(".claude/commands");
  assert.ok(old.includes("task-analyze.md") && !old.includes("task-leader.md"));
  // A config from before there was a choice names no flow.
  const { flows, ...rest } = p.config();
  assert.equal(flows.defaultFlow, "default");
  writeFileSync(join(p.dir, "taskflow.config.json"), JSON.stringify(rest));
  p.cli("init");
  assert.deepEqual(p.list(".claude/commands"), old, "init again changes nothing");

  writeFileSync(join(p.dir, ".claude/commands/task-git.md"), "mine");
  writeFileSync(join(p.dir, ".claude/commands/own.md"), "Then call /task-incident.");
  // What an older version wrote is nobody's change. The first one was called Taskflow.
  const now = p.read(".claude/commands/task-request-changes.md");
  const before = now
    .replace("ROLE: insight-flow", "ROLE: Taskflow")
    .replaceAll("insight-flow", "taskflow");
  writeFileSync(join(p.dir, ".claude/commands/task-request-changes.md"), before);
  // A command that only names its role file is insight-flow's as well, wherever the file is.
  writeFileSync(
    join(p.dir, ".claude/commands/task-review.md"),
    "@docs/roles/TASK_REVIEWER_ROLE.md\n\n$ARGUMENTS\n",
  );
  writeFileSync(
    join(p.dir, ".claude/commands/taskmaster.md"),
    "@TASKMASTER_ROLE.md\n\nINPUT: $ARGUMENTS\n",
  );
  const done = JSON.parse(p.cli("use-flow", "delivery"));
  assert.deepEqual(done.kept, ["task-git", "task-incident"], "changed, and used by another one");
  assert.equal(done.removed.length, 8);
  assert.deepEqual(
    p.list(".claude/commands"),
    ["own.md", "task-git.md", "task-incident.md", ...COMMANDS].sort(),
  );
  assert.equal(p.config().flows.defaultFlow, "delivery");
  assert.doesNotMatch(p.read("CLAUDE.md"), /task-analyze/);

  p.cli("use-flow", "default");
  assert.deepEqual(p.list(".claude/commands"), [...old, "own.md"].sort());
  assert.deepEqual(
    p.list(".claude/agents").filter((f) => f.startsWith("team-")),
    [],
  );
  assert.equal(existsSync(join(p.dir, RULES)), false);
  assert.match(p.read("CLAUDE.md"), /`\/task-analyze`/);

  p.cli("use-flow", "delivery");
  assert.deepEqual(
    p.list(".claude/agents"),
    ROLES.map((r) => `${r}.md`),
    "nothing of the other flow is left behind",
  );
  assert.match(p.read(".claude/settings.json"), /lifecycle-session-start\.sh/);
});

test("a project that started with the team can go step by step", (t) => {
  const p = project(t);
  p.cli("init");
  assert.deepEqual(p.list(".claude/roles"), []);
  p.cli("use-flow", "default");
  const fresh = project(t);
  fresh.cli("init", "--flow", "default");
  for (const dir of [".claude/commands", ".claude/roles"]) {
    assert.deepEqual(p.list(dir), fresh.list(dir), "the same files as in a new project");
  }
  assert.ok(p.list(".claude/roles").includes("TASK_IMPLEMENTER_ROLE.md"));
});

test("somebody else's file is never replaced without being asked", (t) => {
  const p = project(t);
  mkdirSync(join(p.dir, ".claude/agents"), { recursive: true });
  writeFileSync(join(p.dir, ".claude/agents/team-tester.md"), "my own tester");
  p.cli("init");
  assert.equal(p.read(".claude/agents/team-tester.md"), "my own tester");
  assert.deepEqual(p.list(".claude/commands"), [], "all or nothing");
  const r = spawnSync(process.execPath, [CLI, "use-flow", "delivery"], {
    cwd: p.dir,
    encoding: "utf-8",
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /team-tester\.md.*--force/);
  p.cli("use-flow", "delivery", "--force");
  assert.match(p.read(".claude/agents/team-tester.md"), /You are the \*\*Tester\*\*/);
});

test("without hooks when somebody does not want them", (t) => {
  const p = project(t);
  p.cli("init", "--flow", "default");
  rmSync(join(p.dir, ".claude/settings.json"));
  rmSync(join(p.dir, ".claude/taskflow-managed.json"));
  p.cli("use-flow", "delivery", "--no-hooks");
  assert.equal(existsSync(join(p.dir, ".claude/settings.json")), false);
  assert.deepEqual(p.list(".claude/commands"), COMMANDS);
});

test("a project for Cursor alone starts step by step", (t) => {
  const p = project(t);
  p.cli("init", "--editor", "cursor");
  assert.equal(p.config().flows.defaultFlow, "default");
  assert.equal(existsSync(join(p.dir, ".claude")), false);
});

test("with both editors, Cursor gets the same commands", (t) => {
  const p = project(t);
  p.cli("init", "--editor", "all");
  assert.deepEqual(
    p.list(".cursor/skills"),
    COMMANDS.map((c) => c.replace(".md", "")),
  );
  const leader = p.read(".cursor/skills/task-leader/SKILL.md");
  assert.match(leader, /^---\nname: task-leader\n/);
  assert.doesNotMatch(leader, /\$ARGUMENTS/);
  assert.match(p.read("AGENTS.md"), /Delivery team/);

  p.cli("use-flow", "default");
  assert.ok(p.list(".cursor/skills").includes("task-analyze"));
  assert.ok(!p.list(".cursor/skills").includes("task-leader"));
  p.cli("use-flow", "delivery");
  assert.deepEqual(
    p.list(".cursor/skills"),
    COMMANDS.map((c) => c.replace(".md", "")),
  );
});

test("no role can do another role's job", () => {
  const role = (name) => MODULE_REGISTRY[`delivery/${name}`];
  assert.deepEqual(
    COMPOSED_AGENTS.leader.subagents.map((id) => MODULE_REGISTRY[id].name).sort(),
    ROLES,
  );
  for (const id of COMPOSED_AGENTS.leader.subagents) {
    const m = MODULE_REGISTRY[id];
    assert.match(m.content, /delivery-rules\/SKILL\.md/, `${m.name} reads the rules first`);
    assert.match(m.content, /End with exactly one line: `RESULT: /, `${m.name} ends with a result`);
  }
  assert.match(role("developer").content, /Never tests/);
  assert.match(role("tester").content, /Never product code/);
  for (const tool of ["Edit", "Write", "NotebookEdit", "Task"]) {
    assert.ok(!role("reviewer").tools.includes(tool), `the Reviewer has no ${tool}`);
  }
  const release = composeAgentById("release-master");
  assert.match(release, /never merge without the owner's yes/i);
  // Every merge and every way back waits for a person.
  for (const id of DELIVERY_PROJECT.agents) {
    for (const m of COMPOSED_AGENTS[id].modules.map((x) => MODULE_REGISTRY[x])) {
      if (m.kind === "handover") assert.equal(m.mode, "gated", m.id);
    }
  }
});

test("every status says who works in it, and the map can show that one", () => {
  const { agents, flow, layout, states, statuses } = DELIVERY_PROJECT;
  const team = COMPOSED_AGENTS.leader.subagents;
  for (const s of statuses.filter((x) => !x.terminal)) {
    assert.ok([...agents, ...team].includes(s.by), `${s.id} is ${s.by}'s`);
    assert.deepEqual(currentFlowNodes(flow, s.id, states, statuses), [s.by]);
  }
  for (const id of team)
    assert.ok(
      statuses.some((s) => s.by === id),
      `${id} has a step`,
    );
  for (const id of [...agents, ...team]) assert.ok(layout[id], `${id} has a place on the map`);
});

test("its prompts name every step of the flow, and no tool of one technology", () => {
  const board = MODULE_REGISTRY["delivery-board"].body;
  for (const s of DELIVERY_PROJECT.statuses) assert.ok(board.includes(`\`${s.id}\``), s.id);
  for (const s of ["todo", "doing", "review", "done", "dropped"]) {
    assert.ok(board.includes(`\`${s}\``), `Tasks: ${s}`);
  }
  const texts = [
    MODULE_REGISTRY["delivery/rules"].content,
    ...DELIVERY_PROJECT.agents.map((id) => composeAgentById(id)),
    ...COMPOSED_AGENTS.leader.subagents.map((id) => MODULE_REGISTRY[id].content),
  ];
  const named =
    /\b(?:npx|pnpm|yarn|npm run|tsc|gh pr|glab|github\.com|gitlab\.com|Trello|Jira|Swift|React)\b/;
  for (const text of texts) assert.doesNotMatch(text, named);
  assert.deepEqual(Object.keys(BUILTIN_PROJECTS), ["delivery", "default", "composer-authoring"]);
});
