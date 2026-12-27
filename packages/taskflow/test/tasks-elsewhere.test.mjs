/**
 * A project can keep its tasks in the Tasks app. insight-flow then has none of them and makes no
 * new ones, its pages lead to the same project in the other apps on this Mac, and the hub can
 * stop a project's server as well as start it. Requires a prior build (dist/ present).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { neighbourApps, placeOf } from "../dist/index.js";

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function folder(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "elsewhere-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A project with insight-flow's folder and a tracker without tasks. */
function project(dir, name, meta = {}, config = {}) {
  const root = join(dir, name);
  const work = join(root, "insightFlow", "workTasks");
  mkdirSync(work, { recursive: true });
  writeFileSync(
    join(root, "taskflow.config.json"),
    JSON.stringify({ projectName: name, ...config }),
  );
  const master = join(work, "master.json");
  const all = { nextId: 5, currentTaskId: null, nextIncidentId: 1, shards: [], ...meta };
  writeFileSync(master, JSON.stringify({ meta: all }));
  return { root, master };
}

function app(dir, file, bundle, version) {
  const at = join(dir, file, "Contents");
  mkdirSync(at, { recursive: true });
  writeFileSync(
    join(at, "Info.plist"),
    `<plist><dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>${bundle}</string>\n` +
      `\t<key>CFBundleShortVersionString</key>\n\t<string>${version}</string>\n</dict></plist>\n`,
  );
}

const cli = (cwd, home, args) =>
  spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf-8",
  });

test("no task is created in a project whose tasks were moved, and the reason says where to", (t) => {
  const dir = folder(t);
  const { root, master } = project(dir, "shop", { movedTo: "tasks" });
  const before = readFileSync(master, "utf-8");
  const r = cli(root, dir, ["create", "--title", "Export"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /keeps its tasks in the Tasks app/);
  assert.match(r.stderr, /create_task, or `tasks add`/);
  assert.match(r.stderr, /remove "movedTo" from .*master\.json/);
  assert.equal(readFileSync(master, "utf-8"), before, "nothing was written");
  // An agent that still has the old id learns where the task is.
  const old = cli(root, dir, ["status", "--id", "N03", "--status", "done", "--by", "x"]);
  assert.notEqual(old.status, 0);
  assert.match(old.stderr + old.stdout, /Task N03: .*in the Tasks app.* Look for N03 there/);

  const other = project(dir, "bank", { movedTo: "the board" });
  assert.match(
    cli(other.root, dir, ["create", "--title", "x"]).stderr,
    /keeps its tasks in "the board"/,
  );
  const own = project(dir, "garden");
  assert.equal(cli(own.root, dir, ["create", "--title", "Export"]).status, 0);
  assert.equal(JSON.parse(readFileSync(own.master, "utf-8")).meta.nextId, 6);
});

test("a tracker keeps the note about the move when something else in it changes", (t) => {
  const dir = folder(t);
  const { root, master } = project(dir, "shop", { movedTo: "tasks" });
  assert.equal(cli(root, dir, ["list"]).status, 0, "looking is fine");
  assert.equal(JSON.parse(readFileSync(master, "utf-8")).meta.movedTo, "tasks");
});

test("only apps that are here and can open a project are linked", (t) => {
  const dir = folder(t);
  const [system, own] = [join(dir, "Applications"), join(dir, "home")];
  assert.deepEqual(neighbourApps([system, own]), []);
  app(system, "Tasks.app", "io.github.slavo775.tasks", "0.5.1");
  app(own, "AI Session Lab.app", "io.github.slavo775.ai-session-lab", "0.6.0");
  assert.deepEqual(
    neighbourApps([system, own]).map((a) => a.id),
    ["sessions"],
    "an older one does not know such links",
  );
  app(system, "Tasks.app", "com.example.tasks", "3.0");
  assert.equal(neighbourApps([system, own]).length, 1, "another app of the same name is not it");
  app(system, "Tasks.app", "io.github.slavo775.tasks", "1.0");
  assert.deepEqual(neighbourApps([system, own]), [
    { id: "tasks", name: "Tasks", scheme: "tasks-app" },
    { id: "sessions", name: "AI Session Lab", scheme: "ai-session-lab" },
  ]);
  assert.equal(placeOf("/code/E-shop.v2/áno"), "-code-E-shop-v2--no");
});

test("the hub starts a project, says what it is about and where it is, and stops it", async (t) => {
  const dir = folder(t);
  const hubPort = 9400 + Math.floor(Math.random() * 200);
  const master = { url: `http://127.0.0.1:${hubPort}` };
  const { root } = project(dir, "shop", { movedTo: "tasks" }, { master });
  // Of insight-flow only: what the person who runs the tests has is left alone.
  mkdirSync(join(dir, ".insight-flow"), { recursive: true });
  assert.equal(cli(dir, dir, ["bulk-ui", "--add", "shop", root]).status, 0);
  const hub = spawn(process.execPath, [CLI, "master", "--port", String(hubPort)], {
    env: { ...process.env, HOME: dir, USERPROFILE: dir, INSIGHT_FLOW_NO_OPEN: "1" },
    stdio: "ignore",
  });
  t.after(() => hub.kill());
  const base = `http://127.0.0.1:${hubPort}`;
  const ask = async (path, init) => {
    const r = await fetch(base + path, init);
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const find = async () =>
    (await ask("/api/hub/projects")).body.projects.find((p) => p.label === "shop");
  let shop;
  for (let i = 0; i < 60 && !shop; i++) {
    await wait(150);
    shop = await find().catch(() => undefined);
  }
  assert.equal(shop?.online, false);
  assert.equal(JSON.stringify(shop).includes(root), false, "its folder is not in the public view");

  const near = await ask("/api/hub/neighbours");
  assert.deepEqual([near.status, near.body.places[shop.id]], [200, placeOf(root)]);
  assert.ok(Array.isArray(near.body.apps));
  const evil = { headers: { Origin: "https://example.com" } };
  assert.equal((await ask("/api/hub/neighbours", evil)).status, 403);
  assert.equal(
    (await ask(`/api/hub/projects/${shop.id}/stop`, { ...evil, method: "POST" })).status,
    403,
  );
  assert.equal((await ask("/api/hub/projects/nobody/stop", { method: "POST" })).status, 404);

  const started = await ask(`/api/hub/projects/${shop.id}/start`, { method: "POST" });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const server = started.body.url;
  t.after(() => fetch(`${server}/hub/stop`, { method: "POST" }).catch(() => undefined));
  for (let i = 0; i < 40 && !(await find()).state.flow; i++) await wait(100);
  const on = await find();
  assert.deepEqual(
    [on.online, on.state.currentTaskId, typeof on.state.flow],
    [true, null, "string"],
  );
  const page = await ask(`/project/${encodeURIComponent(on.projectId)}/api/neighbours`);
  assert.deepEqual([page.status, page.body.place], [200, placeOf(root)]);

  // Only the hub knows the word that stops it.
  assert.equal((await fetch(`${server}/hub/stop`, { method: "POST" })).status, 401);
  assert.equal(
    (await fetch(`${server}/hub/stop?token=x`, { method: "POST", ...evil })).status,
    403,
  );
  const stopped = await ask(`/api/hub/projects/${shop.id}/stop`, { method: "POST" });
  assert.deepEqual([stopped.status, stopped.body], [200, { stopped: true }]);
  assert.equal((await find()).online, false);
  await assert.rejects(fetch(`${server}/health`), "its server is gone");
  assert.equal((await ask(`/api/hub/projects/${shop.id}/stop`, { method: "POST" })).status, 200);
});
