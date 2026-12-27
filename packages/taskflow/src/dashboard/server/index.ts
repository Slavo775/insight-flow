import { ZodError } from "zod";
import { createServer, get as httpGet, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, unlinkSync, existsSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { normalize, resolve, sep, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { exec, spawn } from "node:child_process";
import { SseTransport, type Transport } from "../../core/transport.js";
import {
  sendJson,
  readBody,
  serveStaticFile,
  MIME,
  escHtml,
  isHostTrusted,
  isLoopbackPeer,
  isTrustedLocalRequest,
  isTrustedHost,
  headerHost,
  trustedHostSet,
  listenHost,
} from "../../core/http-util.js";

// N274 (A38) — security headers for every HTML response. CSP is defense-in-depth
// behind the markdown sanitizer: `img-src 'self' data:` stops a remote-image
// beacon from agent-written task docs, object/base/frame-ancestors curb
// embedding + clickjacking.
// ponytail: `'unsafe-inline'` for script/style — styled-components injects
// <style> tags and the Vite bundle isn't nonce'd here; tighten with a nonce if a
// stricter policy is ever needed.
const HTML_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
function htmlHeaders(frameSrc?: string): Record<string, string> {
  const csp = [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    `frame-src ${frameSrc ?? "'none'"}`,
  ].join("; ");
  return {
    "Content-Type": MIME[".html"],
    "Content-Security-Policy": csp,
    ...HTML_SECURITY_HEADERS,
  };
}
import type { TaskflowConfig, HookEventInput, ActivityEvent } from "../../core/types.js";
import { getWorkDir, resolveConfig, setDefaultFlow } from "../../core/config.js";
import { claudeStatusFromProjectStatus } from "../../core/activity-status.js";
import { ActivityEngine, NoopActivityEngine } from "./activity.js";
import { getNavHtml, getNavCss, getConfigPageHtml } from "./dashboard.js";
import {
  detectActivityHookStatus,
  type ActivityHookStatus,
  BUNDLED_HOOKS_VERSION,
} from "../../agents/activity-hook.js";
import { EventStore } from "./event-stream.js";
import { HookEventInputSchema } from "../../core/schema/index.js";
import { recordHookEvent } from "../../core/observability/langfuse.js";
import { jsonFileStorage } from "../../core/storage-port.js";
import { setTaskFlow } from "../../cli/commands/set-flow.js";
import {
  MODULE_REGISTRY,
  COMPOSED_AGENTS,
  type AgentModule,
  type ComposedAgent,
} from "../../agents/compose.js";
import { DEFAULT_PROJECT, BUILTIN_PROJECTS, isBuiltinProjectId } from "../../agents/project.js";
import { switchFlow } from "../../agents/switch-flow.js";
import {
  targetArtifacts,
  planFromArtifacts,
  inputsFromArtifacts,
  targetBucketId,
  NotInstallableError,
  UnknownTargetError,
  type InstallTarget,
  type TargetKind,
} from "../../agents/flow-install.js";
import {
  applyArtifacts,
  uninstallPlan,
  uninstallTarget,
  InstallConflictError,
  restoreMcpServer,
} from "../../agents/emit.js";
import { resolveProjectRoot } from "../../core/paths.js";
import { neighbourApps, placeOf } from "../../core/neighbours.js";
import { atWork, isSameFolder, shownAtWork } from "../../core/at-work.js";
import { askLab, tellLab, type LabReport } from "../../core/lab.js";
import { AgentTuningSchema, readTuning } from "../../core/tuning.js";
import { agentsWithTuning, publishAgents } from "../../agents/agent-cards.js";
import { givenUp, takeSuggestion, tuneAgent } from "../../agents/learn.js";
import { writeServerPortPointer, clearServerPortPointer } from "../../core/global-config.js";
import {
  readSecrets,
  writeSecrets,
  ensureMcpGitignored,
  scrubSecrets,
} from "../../core/secrets.js";
import { loadUserRegistries, mergedChains } from "../../agents/user-registry.js";
import { definitionRevision, handleCustomDefsRequest } from "./custom-defs.js";
import type { Project } from "../../agents/project.js";

// N172 — prior `.mcp.json` server entries captured (server-side, unscrubbed)
// before a force overwrite, keyed by server name; drained by /api/mcp-restore.
const overwriteSnapshots = new Map<string, unknown>();

/** N108/N194 — shipped built-in flows + user-space flows; degrades to built-ins only. */
function mergedProjectsView(): Record<string, Project> {
  try {
    return { ...BUILTIN_PROJECTS, ...loadUserRegistries().projects };
  } catch {
    return { ...BUILTIN_PROJECTS };
  }
}

/**
 * N102 — built-ins + the project's user-space registries, loaded per call so
 * file changes appear without a restart. A broken user space never kills the
 * read APIs: degrade to built-ins and surface the error message.
 */
function mergedView(): {
  modules: Record<string, AgentModule>;
  agents: Record<string, ComposedAgent>;
  userSpaceError?: string;
} {
  try {
    const user = loadUserRegistries();
    return {
      modules: { ...MODULE_REGISTRY, ...user.modules },
      agents: { ...COMPOSED_AGENTS, ...user.agents },
    };
  } catch (err) {
    return {
      modules: MODULE_REGISTRY,
      agents: COMPOSED_AGENTS,
      userSpaceError: (err as Error).message,
    };
  }
}

// N85: the Vite-built dashboard SPA ships in dist/dashboard alongside the bundled
// cli.js (import.meta.url resolves to dist/ at runtime), served on the same port.
const DASHBOARD_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "dashboard");

const WATCH_DEBOUNCE_MS = 100;

/** The flow this project works with: the one new tasks are bound to. */
function currentFlowId(flows: Record<string, unknown>): string {
  try {
    const id = resolveConfig(resolveProjectRoot()).flows?.defaultFlow;
    if (id && flows[id]) return id;
  } catch {
    // An unreadable config is reported elsewhere.
  }
  return DEFAULT_PROJECT.id;
}

/** The last answer of AI Session Lab, or the one that is on its way. */
let lab: { at: number; said: Promise<LabReport> } | null = null;

/** What the project's flow is called, for the hub: it says something also where there are no tasks. */
function currentFlowTitle(): string | undefined {
  try {
    const flows = mergedProjectsView();
    return flows[currentFlowId(flows)]?.title;
  } catch {
    return undefined;
  }
}

/**
 * Inflate a shard JSON string with reviews/incidents loaded from each task's
 * side files. Falls back gracefully if a side file is absent or unreadable —
 * the dashboard sees the pre-split shape (`task.reviews`, `task.incidents`)
 * regardless of which storage schema is on disk.
 */
function hydrateShardJson(raw: string, workDir: string): string {
  let parsed: { tasks?: Array<Record<string, unknown>> };
  try {
    parsed = JSON.parse(raw) as { tasks?: Array<Record<string, unknown>> };
  } catch {
    return raw;
  }
  if (!parsed || !Array.isArray(parsed.tasks)) return raw;

  const workDirGuard = normalize(workDir) + sep;
  for (const task of parsed.tasks) {
    const folder = typeof task.folder === "string" ? task.folder : null;
    if (!folder) continue;
    // Folder prefixes vary by layout era ("workTasks/...", "insightFlow/workTasks/...");
    // the basename against the live workDir is canonical (N101).
    const tail = folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
    const folderPath = normalize(resolve(workDir, tail));
    if (!folderPath.startsWith(workDirGuard) && folderPath !== normalize(workDir)) {
      task.reviews = Array.isArray(task.reviews) ? task.reviews : [];
      task.incidents = Array.isArray(task.incidents) ? task.incidents : [];
      continue;
    }

    if (!Array.isArray(task.reviews)) {
      const reviewsPath = resolve(folderPath, "reviews.json");
      if (existsSync(reviewsPath)) {
        try {
          const file = JSON.parse(readFileSync(reviewsPath, "utf-8")) as {
            reviews?: unknown[];
          };
          task.reviews = Array.isArray(file.reviews) ? file.reviews : [];
        } catch {
          task.reviews = [];
        }
      } else {
        task.reviews = [];
      }
    }

    if (!Array.isArray(task.incidents)) {
      const incidentsPath = resolve(folderPath, "incidents.json");
      if (existsSync(incidentsPath)) {
        try {
          const file = JSON.parse(readFileSync(incidentsPath, "utf-8")) as {
            incidents?: unknown[];
          };
          task.incidents = Array.isArray(file.incidents) ? file.incidents : [];
        } catch {
          task.incidents = [];
        }
      } else {
        task.incidents = [];
      }
    }
  }

  return JSON.stringify(parsed);
}

function listSubdirs(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => resolve(root, d.name));
  } catch {
    return [];
  }
}

interface WatchSession {
  close: () => void;
}

function watchWorkDir(workDir: string, onChange: () => void): WatchSession {
  const watchers = new Set<FSWatcher>();

  const platform = process.platform;
  if (platform === "darwin" || platform === "win32") {
    try {
      const w = watch(workDir, { recursive: true }, () => onChange());
      // N282 (A50) — a watcher 'error' (EPERM/ENOSPC/EMFILE) must not crash the
      // process; log once and drop the watcher.
      w.on("error", (e) => {
        // #1 — the recursive watcher has no polling fallback, so live file-change
        // SSE stops until restart; say so rather than fail silently.
        console.error(
          "[dashboard] file watcher error:",
          (e as Error).message,
          "— restart the dashboard to resume live updates",
        );
        try {
          w.close();
        } catch {
          /* ignore */
        }
      });
      watchers.add(w);
      return {
        close: () => {
          for (const w2 of watchers) w2.close();
          watchers.clear();
        },
      };
    } catch {
      // fall through to per-subdir fallback if recursive isn't available
    }
  }

  const rootWatcher = watch(workDir, { recursive: false }, () => {
    onChange();
    refreshSubdirs();
  });
  rootWatcher.on("error", (e) => {
    console.error(
      "[dashboard] root watcher error:",
      (e as Error).message,
      "— restart the dashboard to resume live updates",
    );
    try {
      rootWatcher.close();
    } catch {
      /* ignore */
    }
  });
  watchers.add(rootWatcher);

  const subdirWatchers = new Map<string, FSWatcher>();

  function refreshSubdirs(): void {
    const subdirs = listSubdirs(workDir);
    const seen = new Set(subdirs);
    for (const [path, w] of subdirWatchers) {
      if (!seen.has(path)) {
        try {
          w.close();
        } catch {
          /* ignore */
        }
        subdirWatchers.delete(path);
        watchers.delete(w);
      }
    }
    for (const dir of subdirs) {
      if (subdirWatchers.has(dir)) continue;
      try {
        const w = watch(dir, { recursive: false }, () => onChange());
        w.on("error", () => {
          try {
            w.close();
          } catch {
            /* ignore */
          }
          subdirWatchers.delete(dir);
          watchers.delete(w);
        });
        subdirWatchers.set(dir, w);
        watchers.add(w);
      } catch {
        /* ignore unreadable folder */
      }
    }
  }

  refreshSubdirs();

  return {
    close: () => {
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          /* ignore */
        }
      }
      watchers.clear();
      subdirWatchers.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Master server integration (N20)
// ---------------------------------------------------------------------------

const MASTER_LOCK_DIR = resolve(homedir(), ".insight-flow");
const MASTER_LOCK_PATH = resolve(MASTER_LOCK_DIR, "master.lock");

interface MasterLock {
  pid: number;
  port: number;
}

function readMasterLock(): MasterLock | null {
  try {
    return JSON.parse(readFileSync(MASTER_LOCK_PATH, "utf-8")) as MasterLock;
  } catch {
    return null;
  }
}

function clearMasterLock(): void {
  try {
    unlinkSync(MASTER_LOCK_PATH);
  } catch {
    /* ignore */
  }
}

function isMasterPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function findMasterBin(): string | null {
  // N81: the master server is folded into this package and runs via the
  // `insight-flow master` subcommand. This file is bundled into dist/cli.js,
  // so the CLI bin sits right beside it — works both in-repo and installed.
  const __dir = dirname(fileURLToPath(import.meta.url));
  const selfBin = resolve(__dir, "cli.js");
  if (existsSync(selfBin)) return selfBin;
  return null;
}

async function waitForMaster(port: number): Promise<boolean> {
  // N272 — 127.0.0.1, not `localhost`: the master binds loopback IPv4 by default,
  // and `localhost` can resolve to ::1 first (older Node) → ECONNREFUSED here.
  const url = `http://127.0.0.1:${port}/overview`;
  for (let i = 0; i < 10; i++) {
    await new Promise<void>((r) => setTimeout(r, 300));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (res.ok || res.status === 404) return true;
    } catch {
      /* not ready */
    }
  }
  return false;
}

function pushStatusToMaster(masterUrl: string, id: string, token: string, status: string): void {
  void fetch(`${masterUrl}/api/projects/${id}/status?token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
    signal: AbortSignal.timeout(2000),
  }).catch(() => {});
}

async function registerWithMaster(
  masterUrl: string,
  projectId: string,
  label: string,
  projectUrl: string,
  path?: string,
): Promise<{ id: string; token: string } | null> {
  try {
    const res = await fetch(`${masterUrl}/api/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, label, url: projectUrl, path }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; token?: string };
    return data.id && data.token ? { id: data.id, token: data.token } : null;
  } catch {
    return null;
  }
}

async function pushStateToMaster(
  masterUrl: string,
  id: string,
  token: string,
  state: Record<string, unknown>,
): Promise<number> {
  try {
    const res = await fetch(
      `${masterUrl}/api/projects/${id}/update?token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
        signal: AbortSignal.timeout(3000),
      },
    );
    return res.status;
  } catch {
    return 0;
  }
}

/**
 * N214 — hold a passive liveness connection to the master so it can mark this
 * project online while the connection is open and offline the moment it drops.
 * Reconnects with capped backoff; stops when a re-register mints a new token.
 */
function holdLiveness(
  masterUrl: string,
  id: string,
  token: string,
  reregister: () => Promise<boolean>,
): void {
  // N219 review-fix — claim the active slot and close any prior connection, so
  // there is never more than one open `/api/hub/live`. A loop is superseded once
  // a newer holdLiveness() bumps the epoch (or the token changes); superseded
  // loops must NOT reconnect. Keyed on epoch, not just token, because a
  // reconciled re-register returns the SAME token — token equality alone would
  // fail to supersede the old loop.
  const myEpoch = ++livenessEpoch;
  if (activeLivenessReq) {
    try {
      activeLivenessReq.destroy();
    } catch {
      /* already gone */
    }
    activeLivenessReq = null;
  }
  const superseded = (): boolean => myEpoch !== livenessEpoch || masterToken !== token;
  let attempts = 0;
  const reconnect = (): void => {
    if (superseded()) return;
    attempts += 1;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 5));
    setTimeout(connect, delay).unref();
  };
  const connect = (): void => {
    if (superseded()) return;
    const liveUrl = `${masterUrl}/api/hub/live?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`;
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      reconnect();
    };
    const req = httpGet(liveUrl, (res) => {
      if (res.statusCode === 200) {
        attempts = 0;
      } else if (res.statusCode === 401) {
        // N218 — the master no longer knows us (it restarted with a fresh
        // registry / new tokens). Re-register instead of retrying a dead token;
        // on success a new liveness loop starts and this one is superseded.
        settled = true;
        res.resume();
        void reregister().then((ok) => {
          if (!ok) reconnect();
        });
        return;
      }
      res.on("data", () => {});
      res.on("end", done);
      res.on("error", done);
    });
    activeLivenessReq = req;
    req.on("error", done);
    req.setTimeout(0);
  };
  connect();
}

/**
 * N227 — project an activity-feed "Event" row (hook-sourced) onto the
 * {@link HookEventInput} the {@link EventStore} derives status from. Non-Event
 * rows (Tool / Skill / Phase) carry no hook-level state and return null. Shared
 * by the startup seed loop and the live `activity.onEvent` handler so both
 * funnel through the same `statusFromEvent` vocabulary.
 */
function activityRowToHookEvent(event: ActivityEvent, seq: number): HookEventInput | null {
  if (event.tool !== "Event" || typeof event.action !== "string") return null;
  return {
    id: `act_${event.ts}_${seq}`,
    timestamp: event.ts,
    // Pass the dash-case derived action directly; `statusFromEvent` accepts both
    // the raw Claude/Cursor hook names and these derived names.
    type: event.action,
    payload: {},
  };
}

function buildProjectState(
  config: TaskflowConfig,
  activity: ActivityEngine | NoopActivityEngine,
  eventStore: EventStore,
): Record<string, unknown> {
  const workDir = getWorkDir(config);
  let currentTaskId: string | null = null;
  let currentTaskTitle: string | null = null;
  let currentTaskStatus: string | null = null;
  const taskCounts: Record<string, number> = {};

  try {
    const masterJson = JSON.parse(readFileSync(resolve(workDir, "master.json"), "utf-8")) as {
      meta?: { currentTaskId?: string; shards?: string[] };
    };
    currentTaskId = masterJson.meta?.currentTaskId ?? null;

    for (const shardFile of masterJson.meta?.shards ?? []) {
      const shardPath = resolve(workDir, shardFile);
      if (!existsSync(shardPath)) continue;
      const shard = JSON.parse(readFileSync(shardPath, "utf-8")) as {
        tasks?: Array<{ id: string; title?: string; status: string }>;
      };
      for (const task of shard.tasks ?? []) {
        taskCounts[task.status] = (taskCounts[task.status] ?? 0) + 1;
        if (task.id === currentTaskId) {
          currentTaskTitle = task.title ?? null;
          currentTaskStatus = task.status;
        }
      }
    }
  } catch {
    /* ignore */
  }

  return {
    currentTaskId,
    currentTaskTitle,
    currentTaskStatus,
    taskCounts,
    flow: currentFlowTitle(),
    recentActivity: activity.getRecentEvents().slice(-50),
    // N227 — the authoritative agent status so the master overview renders the
    // same value as the dashboard instead of re-deriving it from recentActivity.
    agentStatus: claudeStatusFromProjectStatus(eventStore.getStatus()),
  };
}

let masterId: string | null = null;
let masterToken: string | null = null;
// N219 — exposed so the `POST /hub/reregister` route (the master's boot
// handshake, Diagram 1) can trigger a real re-register. Null until master
// integration is set up, or when running standalone.
let masterReregister: (() => Promise<boolean>) | null = null;

// N243 — the master's base URL, captured so the debug-log forwarders (client
// /log route + uncaught handlers) can reach it. Set once master integration runs.
let masterLogUrl: string | null = null;
// N243 review-fix — install the process-level error handlers once per process,
// so repeated startServer() calls don't stack listeners.
let serverErrorHandlersInstalled = false;

/**
 * N243 — forward a debug log to the master's `/log`, keyed by this project's
 * registration token. Fire-and-forget; a no-op until we've registered (no key
 * yet). A logging path must never throw into whatever it's logging for.
 */
function forwardLogToMaster(log: { type: string; message: string; data?: unknown }): void {
  if (!masterLogUrl || !masterToken) return;
  try {
    void fetch(`${masterLogUrl}/log`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: masterToken, log }),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
  } catch {
    /* never let logging crash the caller */
  }
}
// N219 review-fix (blocker 1) — guarantee at most ONE liveness connection is
// ever open. Each holdLiveness() claims a new epoch and tears down the prior
// open request; older-epoch loops stop instead of reconnecting. Without this,
// repeatedly triggering re-register (e.g. via /hub/reregister) leaked one open
// `/api/hub/live` connection + heartbeat per call on both project and master.
let livenessEpoch = 0;
let activeLivenessReq: ReturnType<typeof httpGet> | null = null;

async function setupMasterIntegration(
  config: TaskflowConfig,
  serverPort: number,
  activity: ActivityEngine | NoopActivityEngine,
  eventStore: EventStore,
): Promise<(() => void) | null> {
  const masterCfg = config.master;
  if (masterCfg?.standalone) return null;

  const masterUrl = masterCfg?.url ?? "http://127.0.0.1:6100";
  const masterPort = masterCfg?.port ?? 6100;
  const startLocally = masterCfg?.startMasterLocally !== false;

  // Auto-start master locally if needed
  if (startLocally) {
    const lock = readMasterLock();
    const running = lock && isMasterPidAlive(lock.pid);
    if (!running) {
      if (lock) clearMasterLock();
      const binPath = findMasterBin();
      if (binPath) {
        const child = spawn(process.execPath, [binPath, "master", "--port", String(masterPort)], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        await waitForMaster(masterPort);
      } else {
        console.log("  [master] insight-flow CLI not found, skipping overview auto-start");
      }
    }
  }

  // Register with master (N214 — send our project path so the hub can reconcile
  // a seeded/bulk-ui entry by path, and receive our per-project token).
  // N272 — advertise 127.0.0.1 (not `localhost`): the master reaches this URL
  // server-to-server, and with the server bound to 127.0.0.1 a `localhost` that
  // resolves to ::1 first could fail to connect on older Node. The dashboard is
  // only ever reached directly by the master on the same machine, so an explicit
  // loopback IPv4 host is always correct.
  const projectUrl = `http://127.0.0.1:${serverPort}`;
  let projectPath: string | undefined;
  try {
    projectPath = resolveProjectRoot();
  } catch {
    projectPath = undefined;
  }
  const regStartedAt = new Date().toISOString();
  const reg = await registerWithMaster(
    masterUrl,
    config.projectName,
    config.projectName,
    projectUrl,
    projectPath,
  );
  if (!reg) {
    console.log(
      "  [master] Could not register with master at " + masterUrl + " — overview disabled",
    );
    return null;
  }
  masterId = reg.id;
  masterToken = reg.token;
  masterLogUrl = masterUrl;

  console.log("  [master] Registered with " + masterUrl + " (id: " + masterId.slice(0, 8) + "...)");

  // N243 — log the registration handshake (project side). "start" is sent after
  // the fact because the log key doesn't exist until registration returns it.
  forwardLogToMaster({
    type: "info",
    message: "registration start",
    data: { project: config.projectName, startedAt: regStartedAt, masterUrl },
  });
  forwardLogToMaster({
    type: "info",
    message: "registration finished",
    data: { project: config.projectName, id: masterId, finishedAt: new Date().toISOString() },
  });

  // N218 — re-register when the master stops recognizing us (it restarted): a
  // fresh register, restart the liveness loop, re-push state, so a running
  // dashboard comes back online after a master restart.
  //
  // N219 review-fix (blocker 1) — single-flight + throttle. Concurrent callers
  // (the liveness-401 path AND the /hub/reregister route can both fire) share
  // one in-flight registration; a successful re-register within the cooldown
  // short-circuits to `true` (the token is already fresh + a liveness loop is
  // live), so hammering /hub/reregister no longer spawns a register + liveness
  // connection per call.
  let reregisterInFlight: Promise<boolean> | null = null;
  let lastReregisterOkAt = 0;
  const REREGISTER_COOLDOWN_MS = 5000;
  const reregister = async (): Promise<boolean> => {
    if (reregisterInFlight) return reregisterInFlight;
    if (Date.now() - lastReregisterOkAt < REREGISTER_COOLDOWN_MS) return true;
    reregisterInFlight = (async () => {
      const r = await registerWithMaster(
        masterUrl,
        config.projectName,
        config.projectName,
        projectUrl,
        projectPath,
      );
      if (!r) return false;
      masterId = r.id;
      masterToken = r.token;
      holdLiveness(masterUrl, masterId, masterToken, reregister);
      void pushStateToMaster(
        masterUrl,
        masterId,
        masterToken,
        buildProjectState(config, activity, eventStore),
      );
      // N240 — re-push the raw claudeStatus on reconnect too. A fresh registration
      // (after a master restart/crash) resets the master's registry claudeStatus to
      // null, and pushStateToMaster only carries `agentStatus`. hub-notify.js reads
      // `claudeStatus`, so without this it stays null and "Claude finished" / "needs
      // permission" notifications never fire for a reconnected project until the next
      // live transition. Mirrors the initial-registration push below.
      pushStatusToMaster(masterUrl, masterId, masterToken, eventStore.getStatus());
      return true;
    })();
    try {
      const ok = await reregisterInFlight;
      if (ok) lastReregisterOkAt = Date.now();
      return ok;
    } finally {
      reregisterInFlight = null;
    }
  };

  // N219 — let the `/hub/reregister` route drive this same closure.
  masterReregister = reregister;

  // N214 — hold the passive liveness connection (online while open).
  holdLiveness(masterUrl, masterId, masterToken, reregister);

  // Push initial state
  const state = buildProjectState(config, activity, eventStore);
  void pushStateToMaster(masterUrl, masterId, masterToken, state);
  // N227 — push the real seeded status (not a hardcoded "idle") so the master
  // reflects an already-active agent from the first registration.
  let lastPushedStatus = eventStore.getStatus();
  pushStatusToMaster(masterUrl, masterId, masterToken, lastPushedStatus);

  // N238 — the status push is transition-only, so the stuck-active decay (an
  // `active` turn gone silent past STUCK_ACTIVE_MS → idle) would never reach the
  // hub without a tick. Poll getStatus() and push on change. unref() so it never
  // keeps the process alive.
  setInterval(() => {
    if (!masterId || !masterToken) return;
    const now = eventStore.getStatus();
    if (now !== lastPushedStatus) {
      lastPushedStatus = now;
      pushStatusToMaster(masterUrl, masterId, masterToken, now);
    }
  }, 60_000).unref();

  // Return push function to call on file-change
  return async function pushOnChange(): Promise<void> {
    if (!masterId || !masterToken) return;
    const s = buildProjectState(config, activity, eventStore);
    const status = await pushStateToMaster(masterUrl, masterId, masterToken, s);
    if (status === 401) {
      if (await reregister()) {
        await pushStateToMaster(masterUrl, masterId!, masterToken!, s);
      }
    }
  };
}

export function startServer(config: TaskflowConfig, port?: number): void {
  const serverPort = port || config.server.port;
  const workDir = getWorkDir(config);
  const activityConfig = config.activityEngine ?? {
    enabled: false,
    logFile: ".taskflow-activity.jsonl",
    maxEvents: 200,
  };
  const activityLogPath = resolve(process.cwd(), activityConfig.logFile);

  if (!existsSync(workDir)) {
    console.error("Work directory not found: " + workDir);
    console.error("Run 'taskflow init' first.");
    process.exit(1);
  }

  const configEnabled = activityConfig.enabled === true;
  const hookStatus: ActivityHookStatus = configEnabled
    ? detectActivityHookStatus(process.cwd())
    : "ok";

  const activity = configEnabled
    ? new ActivityEngine(activityLogPath, activityConfig)
    : new NoopActivityEngine();

  activity.start();

  // N68: in-memory hook-event store driving derived project status.
  const eventStore = new EventStore();

  // N227 — seed the status store from the durable activity feed (N225) that
  // `activity.start()` just restored, so the derived active/idle status is
  // correct on the very first dashboard load / master push instead of
  // defaulting to "idle" until the next live event arrives. `activitySeq` then
  // continues past the seeded rows for the live `activity.onEvent` handler.
  let activitySeq = 0;
  for (const ev of activity.getRecentEvents()) {
    const synthetic = activityRowToHookEvent(ev, activitySeq);
    if (synthetic) {
      eventStore.insert(synthetic);
      activitySeq++;
    }
  }

  const masterUrl = config.master?.url ?? "http://127.0.0.1:6100";

  // Master integration — runs async, non-blocking
  let pushToMaster: (() => void) | null = null;
  void setupMasterIntegration(config, serverPort, activity, eventStore).then((fn) => {
    pushToMaster = fn;
  });

  // N151 — the request dispatch lives in a named function so the createServer
  // callback can wrap it in a handler-wide error boundary (below).
  function dispatch(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url || "/", "http://localhost:" + serverPort);

    // N272 — trust gate (the same check the hub uses, from core/http-util). Runs
    // before everything, incl. the SSE handoff, so no route is reachable
    // cross-origin or from the LAN by default.
    //  - Behind the hub proxy the real peer is the hub's loopback socket and the
    //    browser's Host was rewritten, so honor the hub's `X-Forwarded-Host` —
    //    but only from a loopback peer, so a direct LAN caller can't forge it.
    //  - Every request: the (effective) Host must be loopback/allowlisted, else
    //    421 — defeats DNS rebinding.
    //  - Non-GET: also require same-origin (no foreign Origin, no cross-site
    //    Sec-Fetch), else 403 — defeats CSRF. A cross-site POST, incl. a
    //    text/plain "simple request", always carries a foreign Origin, so this
    //    closes the hook-install chain without needing a Content-Type check.
    // N272 fix (review blocker 1): validate the REAL peer Host FIRST — a browser
    // page (a loopback peer) that rebinds a hostname to 127.0.0.1 could otherwise
    // send `X-Forwarded-Host: localhost` and overwrite its own untrusted Host
    // before this check, re-opening the read side of the gate. Only AFTER the
    // real Host passes do we honor a forwarded host, and only one that is itself
    // trusted (the hub forwards the browser's already-validated Host).
    if (!isHostTrusted(req)) {
      sendJson(res, 421, { error: "untrusted host" });
      return;
    }
    const fwdHost = req.headers["x-forwarded-host"];
    if (typeof fwdHost === "string" && fwdHost && isLoopbackPeer(req)) {
      if (!isTrustedHost(headerHost(fwdHost), trustedHostSet())) {
        sendJson(res, 421, { error: "untrusted host" });
        return;
      }
      req.headers.host = fwdHost;
    }
    const method = req.method ?? "GET";
    if (
      method !== "GET" &&
      method !== "HEAD" &&
      method !== "OPTIONS" &&
      !isTrustedLocalRequest(req)
    ) {
      sendJson(res, 403, { error: "forbidden" });
      return;
    }

    // N83: native SSE stream (replaced socket.io). Hand matching requests off
    // to the transport, which takes over the response and keeps it open.
    if (transport.handleRequest(req, res)) return;

    // N272 — removed `Access-Control-Allow-Origin: *` / `-Allow-Methods`: the SPA
    // is same-origin and the hub proxies same-origin, so nothing legitimately
    // reads the dashboard cross-origin. Keeping ACAO would let any website read
    // every task shard, doc and the activity SSE stream.

    // N214/N218 — GET /health: liveness + identity, always readable (localhost).
    // The master's startup handshake probes this WITHOUT our token (a fresh
    // master doesn't know it yet), so it must always answer with who we are; the
    // `authed` flag just notes whether the caller's token matched.
    if (url.pathname === "/health") {
      const token = url.searchParams.get("token");
      sendJson(res, 200, {
        status: "ok",
        projectName: config.projectName,
        authed: !masterToken || token === masterToken,
      });
      return;
    }

    // POST /hub/stop — the hub's "Stop" button: ends this server the way Ctrl+C does. Gated like
    // /hub/reregister below, and it takes the token that the hub gave this project, so nothing
    // else on this computer ends it by accident.
    if (url.pathname === "/hub/stop" && req.method === "POST") {
      const site = req.headers["sec-fetch-site"];
      if (!isLoopbackPeer(req) || req.headers.origin || (site && site !== "none")) {
        sendJson(res, 403, { error: "request refused" });
        return;
      }
      if (!masterToken || url.searchParams.get("token") !== masterToken) {
        sendJson(res, 401, { error: "bad token" });
        return;
      }
      res.on("finish", () => process.kill(process.pid, "SIGTERM"));
      sendJson(res, 200, { stopping: true });
      return;
    }

    // N219 — POST /hub/reregister: the master's boot handshake (Diagram 1) asks
    // this project to register itself. We run the real re-register (single-flight
    // + throttled, restarts liveness); a standalone project — or one whose master
    // integration never came up — declines. Either way the master takes no further
    // action; online state comes from the real register + the liveness channel,
    // never a fabricated mark.
    //
    // N219 review-fix (blocker 2) — this is a control-plane endpoint for the
    // master (a server-to-server Node fetch), never for a browser. Reject:
    //   - non-loopback callers (`req.socket.remoteAddress`), and
    //   - any request carrying browser fetch-metadata (`Origin` /
    //     `Sec-Fetch-Site`) — a CSRF POST from a page the user has open would
    //     otherwise pass the loopback gate. The master's Node fetch sends
    //     neither header, so the real handshake is unaffected.
    // The master proxy is separately blocked from forwarding `/hub/*` (so a LAN
    // peer can't reach this via `/p/<id>/hub/reregister`).
    if (url.pathname === "/hub/reregister" && req.method === "POST") {
      const remote = req.socket.remoteAddress ?? "";
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) {
        sendJson(res, 403, { error: "reregister is localhost-only" });
        return;
      }
      const secFetchSite = req.headers["sec-fetch-site"];
      if (req.headers.origin || (secFetchSite && secFetchSite !== "none")) {
        sendJson(res, 403, { error: "cross-site request refused" });
        return;
      }
      if (config.master?.standalone || !masterReregister) {
        sendJson(res, 200, { declined: true });
        return;
      }
      void masterReregister();
      sendJson(res, 200, { ok: true });
      return;
    }

    // N85: React dashboard (Vite build in dist/dashboard), served on the same
    // port. Hashed assets at /assets/*; the SPA shell is served by the catch-all
    // fallthrough at the end of this handler (so / and any client route resolve
    // to it). API/SSE/config/overview routes return before reaching it.
    if (url.pathname.startsWith("/assets/")) {
      const assetPath = resolve(DASHBOARD_DIR, url.pathname.replace(/^\/+/, ""));
      if (assetPath !== DASHBOARD_DIR && !assetPath.startsWith(DASHBOARD_DIR + sep)) {
        res.writeHead(403);
        res.end();
        return;
      }
      serveStaticFile(res, assetPath, "public, max-age=31536000, immutable");
      return;
    }

    // N85: read-only markdown for a task's generated docs. `folder` is the task's
    // tracker folder (e.g. workTasks/N85-...); resolved against cwd and required
    // to stay inside workDir (traversal guard). Names are whitelisted.
    if (url.pathname === "/api/task-doc") {
      const DOC_WHITELIST: Record<string, string> = {
        TASK: "TASK.md",
        CHECKLIST: "CHECKLIST.md",
        REVIEW: "REVIEW.md",
        ANALYSIS: "ANALYSIS.md",
      };
      const fileName = DOC_WHITELIST[url.searchParams.get("name") || ""];
      const folder = url.searchParams.get("folder") || "";
      if (!fileName) {
        sendJson(res, 400, { error: "name must be one of TASK|CHECKLIST|REVIEW|ANALYSIS" });
        return;
      }
      // Resolve via the live workDir + folder basename so pre-migration folder
      // values ("workTasks/Nxx-...") keep working after migrate-layout (N101).
      const folderTail = folder.split(/[\\/]/).filter(Boolean).pop() ?? "";
      const docPath = resolve(workDir, folderTail, fileName);
      if (docPath !== workDir && !docPath.startsWith(workDir + sep)) {
        sendJson(res, 400, { error: "folder outside work directory" });
        return;
      }
      if (!existsSync(docPath)) {
        sendJson(res, 404, { error: fileName + " not found" });
        return;
      }
      try {
        res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
        res.end(readFileSync(docPath, "utf-8"));
      } catch {
        sendJson(res, 500, { error: "Failed to read doc" });
      }
      return;
    }

    // /config — project config viewer
    if (url.pathname === "/config") {
      res.writeHead(200, htmlHeaders());
      res.end(getConfigPageHtml(config));
      return;
    }

    // /overview — iframe proxy to master server
    if (url.pathname === "/overview") {
      if (config.master?.standalone) {
        sendJson(res, 404, { error: "Overview not available in standalone mode" });
        return;
      }
      const overviewCss =
        "*{margin:0;padding:0;box-sizing:border-box}" +
        "html,body{height:100%;background:#0a0a0a;font-family:'SF Mono','Fira Code',monospace;}" +
        ":root{--bg:#0a0a0a;--surface:#141414;--border:#262626;--text:#e5e5e5;--text-muted:#737373;--accent:#3b82f6}" +
        getNavCss() +
        ".top-nav{margin:0;top:0;}";
      // N274 (A78) — masterUrl comes from config; only embed an http(s) origin,
      // escaped, so a cloned `master.url` can't break out of the attribute and
      // inject markup. frame-src is scoped to that same origin.
      // N272 — browser-facing default is `localhost:6100` (not the 127.0.0.1 used
      // for server-to-server registration) so the embedded overview shares the
      // hub's own origin — SW/Notification state is per-origin, else it double-
      // notifies. An explicit `master.url` is respected for both.
      const masterBrowserUrl = config.master?.url ?? "http://localhost:6100";
      const safeMaster = /^https?:\/\//i.test(masterBrowserUrl)
        ? masterBrowserUrl
        : "http://localhost:6100";
      const masterOrigin = new URL(safeMaster).origin;
      const iframeHtml =
        '<!DOCTYPE html><html><head><meta charset="UTF-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
        "<style>" +
        overviewCss +
        "</style>" +
        "</head><body>" +
        getNavHtml(config.projectName || "", "overview") +
        '<iframe src="' +
        escHtml(safeMaster) +
        '/overview" style="width:100%;height:calc(100vh - 48px);border:none;display:block"></iframe>' +
        "</body></html>";
      res.writeHead(200, htmlHeaders(masterOrigin));
      res.end(iframeHtml);
      return;
    }

    // The same project in the other apps on this Mac, for the links on the start page.
    if (url.pathname === "/api/neighbours" && (req.method ?? "GET") === "GET") {
      sendJson(res, 200, { apps: neighbourApps(), place: placeOf(resolveProjectRoot()) });
      return;
    }

    // Who works in this project now. Nobody as long as the person has not switched it on.
    if (url.pathname === "/api/at-work" && (req.method ?? "GET") === "GET") {
      const root = resolveProjectRoot();
      const sessions = atWork().filter((who) => isSameFolder(who.project, root));
      sendJson(res, 200, { sessions: sessions.map((who) => shownAtWork(who)) });
      return;
    }

    // The agents of the project's flow, with what the project sets for each. A PUT sets it for
    // one of them, `*` for all, and writes the agents' files anew.
    if (url.pathname === "/api/tuning" && (req.method ?? "GET") === "GET") {
      sendJson(res, 200, agentsWithTuning(resolveProjectRoot()));
      return;
    }
    const tuned = /^\/api\/tuning\/([^/]+)$/.exec(url.pathname);
    if (tuned && req.method === "PUT") {
      const agent = decodeURIComponent(tuned[1]);
      void readBody(req, res).then((body) => {
        if (body === null) return;
        const root = resolveProjectRoot();
        try {
          const tuning = AgentTuningSchema.parse(JSON.parse(body));
          const before = readTuning(root)[agent] ?? {};
          tuneAgent(root, agent, tuning);
          transport.emit("custom-defs-changed", { at: new Date().toISOString() });
          lab = null;
          // Nobody waits for this: without the lab the project's setting is just as good.
          for (const id of givenUp(before, tuning)) {
            tellLab(id, "unimplement", root).catch(() => undefined);
          }
          sendJson(res, 200, agentsWithTuning(root));
        } catch (err) {
          const why =
            err instanceof ZodError
              ? err.issues.map((i) => i.message).join("; ")
              : (err as Error).message;
          sendJson(res, 400, { error: why });
        }
      });
      return;
    }

    // What AI Session Lab knows about the work of these agents. It takes a second or two, so an
    // answer is kept for a minute. A POST takes one of its proposals, or turns it down.
    if (url.pathname === "/api/lab" && (req.method ?? "GET") === "GET") {
      if (!lab || Date.now() - lab.at > 60_000) {
        lab = { at: Date.now(), said: askLab(resolveProjectRoot()) };
      }
      void lab.said.then((report) => sendJson(res, 200, report));
      return;
    }
    const proposal = /^\/api\/lab\/([A-Za-z0-9]{2,40})\/(take|refuse)$/.exec(url.pathname);
    if (proposal && req.method === "POST") {
      const root = resolveProjectRoot();
      const [, id, what] = proposal;
      const done = what === "take" ? takeSuggestion(root, id) : tellLab(id, "reject", root);
      done
        .then((result) => {
          transport.emit("custom-defs-changed", { at: new Date().toISOString() });
          sendJson(res, 200, { ok: true, ...result });
        })
        .catch((err: Error) => sendJson(res, 400, { error: err.message }))
        .finally(() => (lab = null));
      return;
    }

    if (url.pathname === "/api/work-tasks") {
      try {
        const files = readdirSync(workDir).filter((f) => f.endsWith(".json"));
        sendJson(res, 200, files);
      } catch {
        sendJson(res, 500, { error: "Failed to list files" });
      }
      return;
    }

    if (url.pathname.startsWith("/api/work-tasks/")) {
      const fileName = url.pathname.replace("/api/work-tasks/", "");
      // N272 — only `*.json` files directly in workDir. The old `..`/`/` denylist
      // missed Windows drive-relative names (`C:x`) and non-JSON files at the
      // workDir root. Allow a safe JSON basename, then confirm the resolved path
      // stays inside workDir (same guard as /api/task-doc). (No realpath, so a
      // symlink inside the user's own workDir is not resolved — not a concern:
      // only the user controls workDir.)
      if (!/^[\w.-]+\.json$/.test(fileName)) {
        sendJson(res, 400, { error: "Invalid filename" });
        return;
      }
      const filePath = resolve(workDir, fileName);
      if (!filePath.startsWith(resolve(workDir) + sep)) {
        sendJson(res, 400, { error: "Invalid filename" });
        return;
      }
      if (!existsSync(filePath)) {
        sendJson(res, 404, { error: "File not found" });
        return;
      }
      try {
        const content = readFileSync(filePath, "utf-8");
        if (/^tasks-N\d+-N\d+\.json$/.test(fileName)) {
          res.writeHead(200, { "Content-Type": MIME[".json"] });
          res.end(hydrateShardJson(content, workDir));
        } else {
          res.writeHead(200, { "Content-Type": MIME[".json"] });
          res.end(content);
        }
      } catch {
        sendJson(res, 500, { error: "Failed to read file" });
      }
      return;
    }

    // N284 (A65) — `/api/activity` removed: it had no client caller (activity is
    // delivered in the SSE snapshot's recentActivity). The /logs + status surfaces
    // cover the rest.

    // N272 — `/api/config` removed: it returned the whole TaskflowConfig, which
    // can include `observability.langfuse.secretKey` and the `events.hooks` shell
    // commands. No caller in src/ or test/ used it (the /config HTML page is
    // server-rendered). If a client ever needs config, add a field-filtered route.

    // N172 — undo an install overwrite: restore a `.mcp.json` server entry to its
    // prior config. POST { name, config }.
    if (url.pathname === "/api/mcp-restore" && req.method === "POST") {
      void readBody(req, res).then((body) => {
        if (body === null) return;
        try {
          const { name } = JSON.parse(body || "{}") as { name?: string };
          if (!name) {
            sendJson(res, 400, { ok: false, error: "name is required" });
            return;
          }
          // N172 — restore from the server-side snapshot (the real prior value),
          // not the client's secret-scrubbed copy. No snapshot ⇒ nothing to undo.
          if (!overwriteSnapshots.has(name)) {
            sendJson(res, 409, { ok: false, error: `no overwrite to undo for '${name}'` });
            return;
          }
          const action = restoreMcpServer(resolveProjectRoot(), name, overwriteSnapshots.get(name));
          overwriteSnapshots.delete(name);
          sendJson(res, 200, { ok: true, name, action });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: (err as Error).message });
        }
      });
      return;
    }

    // N167 — set the binding default flow (so new tasks use a custom flow without
    // needing entryAgents). POST { flowId }. Validates the flow exists.
    if (url.pathname === "/api/default-flow" && req.method === "POST") {
      void readBody(req, res).then((body) => {
        if (body === null) return;
        try {
          const flowId = (JSON.parse(body || "{}") as { flowId?: string }).flowId;
          if (!flowId || !mergedProjectsView()[flowId]) {
            sendJson(res, 400, { ok: false, error: `unknown flow '${flowId ?? ""}'` });
            return;
          }
          setDefaultFlow(flowId);
          sendJson(res, 200, { ok: true, defaultFlow: flowId });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: (err as Error).message });
        }
      });
      return;
    }

    // Make this project work with a flow, in one step: install its files, bind new
    // tasks to it, write its commands into CLAUDE.md. The same as `use-flow`.
    if (url.pathname === "/api/use-flow" && req.method === "POST") {
      void readBody(req, res).then((body) => {
        if (body === null) return;
        try {
          const flowId = (JSON.parse(body || "{}") as { flowId?: string }).flowId;
          if (!flowId || !mergedProjectsView()[flowId]) {
            sendJson(res, 400, { ok: false, error: `unknown flow '${flowId ?? ""}'` });
            return;
          }
          const { reports, removed, kept } = switchFlow(flowId, resolveProjectRoot());
          transport.emit("custom-defs-changed", { at: new Date().toISOString() });
          sendJson(res, 200, {
            ok: true,
            flow: flowId,
            files: reports.filter((r) => r.action !== "unchanged").length,
            removed,
            kept,
          });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: (err as Error).message });
        }
      });
      return;
    }

    // N96 — the project layer: agents, flow edges, global install.
    // N108 — `?id=` selects any flow from the merged view (default when absent,
    // keeping N96/N104 consumers untouched); /api/projects lists them all.
    if (url.pathname === "/api/project") {
      const { modules: moduleRegistry, agents: composedAgents } = mergedView();
      const projects = mergedProjectsView();
      const requestedId = url.searchParams.get("id") ?? currentFlowId(projects);
      const project = projects[requestedId];
      if (!project) {
        sendJson(res, 404, { error: `unknown project '${requestedId}'` });
        return;
      }
      const agentTitle = (id: string): string => composedAgents[id]?.title ?? id;
      sendJson(res, 200, {
        ...project,
        source: isBuiltinProjectId(project.id) ? "builtin" : "custom",
        // N121 — true when a user-space override file shadows a shipped def
        // (drives the "Revert to shipped" affordance for a built-in flow).
        ejected: definitionRevision("projects", project.id) !== null,
        // N111 — optimistic-concurrency token; PUTs echo it via x-revision.
        revision: isBuiltinProjectId(project.id)
          ? undefined
          : (definitionRevision("projects", project.id) ?? undefined),
        agentTitles: Object.fromEntries(project.agents.map((a) => [a, agentTitle(a)])),
        team: [...new Set(project.agents.flatMap((a) => composedAgents[a]?.subagents ?? []))].map(
          (id) => {
            const mod = moduleRegistry[id];
            return {
              id,
              // What Claude Code calls it.
              name: mod?.kind === "subagent" ? mod.name : id,
              title: mod?.title ?? id,
              calledBy: project.agents.filter((a) => composedAgents[a]?.subagents?.includes(id)),
            };
          },
        ),
        installModules: project.install.map((id) => {
          const mod = moduleRegistry[id];
          return { id, title: mod?.title ?? id, kind: mod?.kind ?? "unknown" };
        }),
      });
      return;
    }

    // N174 — install plan for any target (flow | agent | module): the mcp / hook /
    // skill / command artifacts it would write + the `${VAR}` inputs to collect.
    // A module of a non-installable kind (section/include/…) → 400; unknown id → 404.
    if (url.pathname === "/api/install-plan" && (req.method ?? "GET") === "GET") {
      const kind = (url.searchParams.get("kind") ?? "") as TargetKind;
      const id = url.searchParams.get("id") ?? "";
      if (!["flow", "agent", "module"].includes(kind) || !id) {
        sendJson(res, 400, { error: "kind (flow|agent|module) and id are required" });
        return;
      }
      const target: InstallTarget = { kind, id };
      try {
        // Compose the target once; derive both the plan and the required inputs.
        const art = targetArtifacts(target);
        const stored = readSecrets(resolveProjectRoot());
        const reqInputs = inputsFromArtifacts(art).map((inp) => ({
          ...inp,
          saved: Boolean(stored[inp.name] && stored[inp.name].length > 0),
        }));
        sendJson(res, 200, { kind, id, plan: planFromArtifacts(art), requiredInputs: reqInputs });
      } catch (err) {
        const status =
          err instanceof NotInstallableError ? 400 : err instanceof UnknownTargetError ? 404 : 500;
        sendJson(res, status, { error: (err as Error).message });
      }
      return;
    }

    // N174 — run the install plan for any target, over the target's manifest
    // bucket: `${VAR}` input resolution, conflict (409), N172 force snapshot, and
    // per-step SSE progress.
    if (url.pathname === "/api/install" && req.method === "POST") {
      void readBody(req, res, 16 * 1024).then((body) => {
        if (body === null) return;
        let secretValues: string[] = [];
        try {
          const parsed = body
            ? (JSON.parse(body) as {
                kind?: TargetKind;
                id?: string;
                values?: Record<string, string>;
                force?: boolean;
              })
            : {};
          const kind = parsed.kind as TargetKind;
          const id = parsed.id ?? "";
          if (!["flow", "agent", "module"].includes(kind) || !id) {
            sendJson(res, 400, { ok: false, error: "kind and id are required" });
            return;
          }
          const target: InstallTarget = { kind, id };
          const projectRoot = resolveProjectRoot();

          // Compose the target once; reuse for inputs, snapshot, plan, and apply.
          const artifacts = targetArtifacts(target);

          // N165 — resolve `${VAR}` inputs (submitted win over stored; new ones
          // persist gitignored so a re-install doesn't re-prompt).
          const required = inputsFromArtifacts(artifacts);
          const submitted = parsed.values ?? {};
          const stored = readSecrets(projectRoot);
          const values: Record<string, string> = {};
          const toPersist: Record<string, string> = {};
          for (const inp of required) {
            const v = submitted[inp.name] ?? stored[inp.name];
            if (v !== undefined) values[inp.name] = v;
            if (submitted[inp.name] !== undefined) toPersist[inp.name] = submitted[inp.name];
          }
          // N273 (A36) — the submitted secrets are persisted AFTER a successful
          // apply (see below), not here, so a failed/conflicting install never
          // writes the user's keys to disk.
          secretValues = [
            ...required.filter((i) => i.secret).map((i) => values[i.name]),
            ...Object.values(stored),
          ].filter((v): v is string => typeof v === "string" && v.length > 0);

          // N172 — snapshot prior .mcp.json entries (real values) before a force
          // overwrite so the immediate "Undo overwrite" button can restore them.
          if (parsed.force === true) {
            const mcpPath = resolve(projectRoot, ".mcp.json");
            if (existsSync(mcpPath)) {
              try {
                const current = (
                  JSON.parse(readFileSync(mcpPath, "utf-8")) as {
                    mcpServers?: Record<string, unknown>;
                  }
                ).mcpServers;
                for (const m of artifacts.mcpServers) {
                  if (current && current[m.name] !== undefined) {
                    overwriteSnapshots.set(m.name, current[m.name]);
                  }
                }
              } catch {
                /* unreadable .mcp.json — nothing to snapshot */
              }
            }
          }

          const plan = planFromArtifacts(artifacts);
          transport.emit("install-progress", { phase: "started", kind, id, plan });
          const reports = applyArtifacts(
            artifacts,
            projectRoot,
            targetBucketId(target),
            { INSIGHT_FLOW_BIN: "insight-flow", ...values },
            { force: parsed.force === true },
          );
          // N273 (A36) — apply succeeded. Ensure .mcp.json is gitignored whenever
          // a secret-substituted server was written — even a re-install that
          // reused only stored secrets writes one (review #4) — then persist any
          // newly-submitted secrets so a re-install doesn't re-prompt. A failure
          // HERE must not report the already-applied install as failed (review
          // #5): the artifacts are on disk, so surface a warning and keep 200.
          let persistWarning: string | undefined;
          try {
            // Review #6 — only when an MCP config actually uses a resolved value.
            const mcpUsesValue = artifacts.mcpServers.some((m) =>
              Object.keys(values).some((k) => JSON.stringify(m).includes("${" + k + "}")),
            );
            if (mcpUsesValue) {
              const w = ensureMcpGitignored(projectRoot);
              if (w) persistWarning = w;
            }
            if (Object.keys(toPersist).length) writeSecrets(projectRoot, toPersist);
          } catch (err) {
            persistWarning = scrubSecrets((err as Error).message, secretValues);
          }
          for (const r of reports) {
            transport.emit("install-progress", {
              phase: "step",
              target: r.target,
              action: r.action,
            });
          }
          transport.emit("install-progress", {
            phase: "done",
            kind,
            id,
            reports,
            warning: persistWarning,
          });
          sendJson(res, 200, { ok: true, kind, id, reports, warning: persistWarning });
        } catch (err) {
          if (err instanceof InstallConflictError) {
            transport.emit("install-progress", { phase: "failed", error: err.message });
            sendJson(res, 409, { ok: false, conflict: scrubSecrets(err.conflict, secretValues) });
            return;
          }
          const status =
            err instanceof NotInstallableError
              ? 400
              : err instanceof UnknownTargetError
                ? 404
                : 500;
          const message = scrubSecrets((err as Error).message, secretValues);
          transport.emit("install-progress", { phase: "failed", error: message });
          sendJson(res, status, { ok: false, error: message });
        }
      });
      return;
    }

    // N174 — uninstall plan for any target: which owned artifacts get removed vs
    // retained (still owned by another target). Read-only.
    if (url.pathname === "/api/uninstall-plan" && (req.method ?? "GET") === "GET") {
      const kind = (url.searchParams.get("kind") ?? "") as TargetKind;
      const id = url.searchParams.get("id") ?? "";
      if (!["flow", "agent", "module"].includes(kind) || !id) {
        sendJson(res, 400, { error: "kind (flow|agent|module) and id are required" });
        return;
      }
      const plan = uninstallPlan(resolveProjectRoot(), targetBucketId({ kind, id }));
      sendJson(res, 200, { kind, id, plan });
      return;
    }

    // N174 — run the uninstall for any target (reference-safe removal) over SSE.
    if (url.pathname === "/api/uninstall" && req.method === "POST") {
      void readBody(req, res).then((body) => {
        if (body === null) return;
        try {
          const parsed = body ? (JSON.parse(body) as { kind?: TargetKind; id?: string }) : {};
          const kind = parsed.kind as TargetKind;
          const id = parsed.id ?? "";
          if (!["flow", "agent", "module"].includes(kind) || !id) {
            sendJson(res, 400, { ok: false, error: "kind and id are required" });
            return;
          }
          const target: InstallTarget = { kind, id };
          transport.emit("uninstall-progress", {
            phase: "started",
            kind,
            id,
            plan: uninstallPlan(resolveProjectRoot(), targetBucketId(target)),
          });
          const reports = uninstallTarget(resolveProjectRoot(), targetBucketId(target));
          for (const r of reports) {
            transport.emit("uninstall-progress", {
              phase: "step",
              target: r.target,
              action: r.action,
            });
          }
          transport.emit("uninstall-progress", { phase: "done", kind, id, reports });
          sendJson(res, 200, { ok: true, kind, id, reports });
        } catch (err) {
          const message = (err as Error).message;
          transport.emit("uninstall-progress", { phase: "failed", error: message });
          sendJson(res, 500, { ok: false, error: message });
        }
      });
      return;
    }

    if (url.pathname === "/api/projects" && (req.method ?? "GET") === "GET") {
      const view = mergedProjectsView();
      const current = currentFlowId(view);
      const projects = Object.values(view).map((p) => ({
        id: p.id,
        // The flow that new tasks are bound to.
        current: p.id === current,
        title: p.title,
        description: p.description,
        source: isBuiltinProjectId(p.id) ? "builtin" : "custom",
        agentCount: p.agents.length,
        flowCount: p.flow.length,
        // N122 — empty ⇒ not selectable by agent (only by type / explicit).
        entryAgents: p.entryAgents,
        // N128/N129 — the flow's status set drives the kanban columns.
        statuses: p.statuses,
      }));
      sendJson(res, 200, { projects });
      return;
    }

    // N267 — chains (flow-of-flows). A broken chain file degrades to an empty
    // list with the error surfaced, never a dead endpoint.
    if (url.pathname === "/api/chains" && (req.method ?? "GET") === "GET") {
      try {
        sendJson(res, 200, { chains: Object.values(mergedChains()) });
      } catch (err) {
        sendJson(res, 200, { chains: [], userSpaceError: (err as Error).message });
      }
      return;
    }

    // N103 — CRUD for custom definitions (POST/PUT/DELETE on
    // /api/{modules,agents,projects}). Reads fall through to the handlers
    // below; successful writes notify connected dashboards.
    if (
      handleCustomDefsRequest(req, res, url, () =>
        // Dedicated SSE event so the client can drop its registry cache; a
        // write in one tab is then reflected on the next registry navigation
        // in any connected tab (full live re-render is a later iteration).
        transport.emit("custom-defs-changed", { at: new Date().toISOString() }),
      )
    ) {
      return;
    }

    // N93 — composer registry browser; N102 — merged with the project's
    // user-space registries (insightFlow/{modules,agents}), reloaded per
    // request so CRUD writes appear live. An invalid user space degrades to
    // built-ins with the error surfaced, never a dead endpoint.
    if (url.pathname === "/api/modules") {
      const { modules: moduleRegistry, agents: composedAgents, userSpaceError } = mergedView();
      const referencedBy: Record<string, string[]> = {};
      for (const def of Object.values(composedAgents)) {
        for (const id of def.modules) (referencedBy[id] ??= []).push(def.id);
        // N190 (review-fix) — an orchestrator references a subagent module via
        // its `subagents` array, so count those too (else the dashboard shows
        // "referenced by 0 agents" for a subagent that task-review delegates to).
        for (const id of def.subagents ?? []) {
          if (!(referencedBy[id] ??= []).includes(def.id)) referencedBy[id].push(def.id);
        }
      }
      sendJson(res, 200, {
        modules: Object.values(moduleRegistry),
        referencedBy,
        ...(userSpaceError ? { userSpaceError } : {}),
      });
      return;
    }

    if (url.pathname === "/api/agents") {
      const { modules: moduleRegistry, agents: composedAgents, userSpaceError } = mergedView();
      const agents = Object.values(composedAgents).map((def) => ({
        id: def.id,
        title: def.title,
        description: def.description,
        source: def.id.startsWith("custom:") ? "custom" : "builtin",
        // N138 — surface the installable-command opt-in so the edit form repopulates.
        ...(def.command ? { command: def.command } : {}),
        modules: def.modules.map((id) => {
          const mod = moduleRegistry[id];
          return {
            id,
            title: mod?.title ?? id,
            kind: mod?.kind ?? "unknown",
            description: mod?.description,
          };
        }),
        // N191 (review-fix) — surface an orchestrator's declared subagents so the
        // agent detail view can show what it fans out to.
        ...(def.subagents && def.subagents.length
          ? {
              subagents: def.subagents.map((id) => {
                const mod = moduleRegistry[id];
                return {
                  id,
                  title: mod?.title ?? id,
                  kind: mod?.kind ?? "unknown",
                  description: mod?.description,
                };
              }),
            }
          : {}),
      }));
      sendJson(res, 200, { agents, ...(userSpaceError ? { userSpaceError } : {}) });
      return;
    }

    // N93 R2 — serve the markdown content behind an include module's @ref so
    // the UI can render a formatted preview. Strictly whitelisted: only refs
    // registered as include modules are readable (never arbitrary paths).
    if (url.pathname === "/api/include-doc") {
      const ref = url.searchParams.get("ref") || "";
      const allowed = new Set(
        Object.values(MODULE_REGISTRY)
          .filter((m) => m.kind === "include")
          .map((m) => (m.kind === "include" ? m.ref : "")),
      );
      if (!allowed.has(ref)) {
        sendJson(res, 404, { error: "Unknown include ref" });
        return;
      }
      // The include target lives at the project root (canonical repo) or in
      // rolesDir (consumer projects scaffolded by init).
      const candidates = [
        resolve(process.cwd(), ref),
        config.rolesDir ? resolve(process.cwd(), config.rolesDir, ref) : null,
      ].filter((p): p is string => p !== null);
      for (const path of candidates) {
        if (!existsSync(path)) continue;
        res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
        res.end(readFileSync(path, "utf-8"));
        return;
      }
      sendJson(res, 404, { error: "Include file not found in this project" });
      return;
    }

    // N117 — reassign a task's flow from the dashboard (ready-only). Same
    // guards as the CLI `set-flow` via the shared setTaskFlow core.
    if (url.pathname === "/api/task-flow" && req.method === "POST") {
      void readBody(req, res, 16 * 1024).then((body) => {
        if (body === null) return;
        let parsed: { id?: string; flow?: string };
        try {
          parsed = JSON.parse(body);
        } catch {
          sendJson(res, 400, { ok: false, error: "invalid JSON" });
          return;
        }
        if (!parsed.id || !parsed.flow) {
          sendJson(res, 400, { ok: false, error: "id and flow are required" });
          return;
        }
        // N151 — async body callback: guard the master read/setTaskFlow so a
        // malformed master.json returns 500 instead of crashing the process
        // (the handler-wide boundary can't catch a throw in this later tick).
        try {
          const master = jsonFileStorage.loadMaster(config);
          const result = setTaskFlow(config, master, parsed.id, parsed.flow);
          const status = result.ok
            ? 200
            : result.error === "not-found"
              ? 404
              : result.error === "locked"
                ? 409
                : 400;
          if (result.ok) transport.emit("file-change", { at: new Date().toISOString() });
          sendJson(res, status, result.ok ? { ok: true, flowId: result.flowId } : result);
        } catch (err) {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: (err as Error).message });
          }
        }
      });
      return;
    }

    if (url.pathname === "/api/agent-done" && req.method === "POST") {
      if (config.notifications?.browser !== false) {
        transport.emit("agent-done", { ts: Date.now() });
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // N79: direct browser permission toast (mirrors agent-done; Cursor approval gate).
    if (url.pathname === "/api/agent-permission" && req.method === "POST") {
      if (config.notifications?.browser !== false) {
        transport.emit("agent-permission", { ts: Date.now() });
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // N68: hook event ingestion. Hooks POST one event per fire; server orders
    // by `timestamp`, derives status, broadcasts an `event` frame on fresh
    // events and a `status` frame only on transitions, then forwards to
    // master.
    if (url.pathname === "/log/events" && req.method === "POST") {
      void readBody(req, res, 64 * 1024).then((body) => {
        if (body === null) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(body);
        } catch {
          sendJson(res, 400, { ok: false, error: "invalid JSON" });
          return;
        }
        const validated = HookEventInputSchema.safeParse(parsed);
        if (!validated.success) {
          sendJson(res, 400, {
            ok: false,
            error: "validation failed",
            issues: validated.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          });
          return;
        }
        // N151 — guard the post-parse work (eventStore.insert writes to disk;
        // the master push does I/O). A throw here runs in a later tick the
        // handler-wide boundary can't catch, so return 500 instead of crashing
        // this high-traffic endpoint.
        try {
          const event = validated.data;
          const { duplicate, from, to } = eventStore.insert(event);

          // Skip socket emit on duplicates so retried hooks don't double-render
          // in the dashboard. Status frame still gated on a real transition.
          if (!duplicate) {
            // N157 — opt-in Langfuse sink (no-op when disabled; fire-and-forget,
            // fail-open). Only events carrying a taskId are exported.
            recordHookEvent(config, event);
            transport.emit("event", { kind: "event", event });
            if (from !== to) {
              const statusAt = new Date().toISOString();
              transport.emit("status", {
                kind: "status",
                from,
                to,
                at: statusAt,
                latestEventId: event.id,
              });
              if (masterId && masterToken) pushStatusToMaster(masterUrl, masterId, masterToken, to);
            }
          }

          sendJson(res, 200, { ok: true, status: to, duplicate });
        } catch (err) {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: (err as Error).message });
          }
        }
      });
      return;
    }

    // N68: read-only inspection — current derived status + recent event window.
    if (url.pathname === "/log/status") {
      sendJson(res, 200, {
        status: eventStore.getStatus(),
        events: eventStore.getEvents(),
      });
      return;
    }

    // N243 — POST /log: the project's own client (error boundary) sends a debug
    // log here; the server forwards it to the master keyed by our token (the
    // browser never sees the master key). Body: { log: { type, message, data? } }.
    if (url.pathname === "/log" && req.method === "POST") {
      // N243 review-fix — CSRF guard. This server sets ACAO:*, so without this a
      // page the user visits could POST a `text/plain` log (a CORS-safe request,
      // no preflight) and have it forwarded to the master under this project's
      // token. Sec-Fetch-Site is browser-set and unforgeable by page JS; reject
      // cross-site. Same-origin browser + server-to-server (no header) still pass.
      const site = req.headers["sec-fetch-site"];
      if (site && site !== "same-origin" && site !== "none") {
        sendJson(res, 403, { error: "request refused" });
        return;
      }
      void readBody(req, res).then((body) => {
        if (body === null) return;
        try {
          const parsed = JSON.parse(body) as {
            log?: { type: string; message: string; data?: unknown };
          };
          if (
            parsed.log &&
            typeof parsed.log.type === "string" &&
            typeof parsed.log.message === "string"
          ) {
            forwardLogToMaster(parsed.log);
          }
        } catch {
          /* ignore malformed client log */
        }
        sendJson(res, 202, { ok: true });
      });
      return;
    }

    if (url.pathname.startsWith("/sounds/")) {
      const soundFile = url.pathname.replace("/sounds/", "");
      if (!soundFile || soundFile.includes("..") || !soundFile.endsWith(".mp3")) {
        res.writeHead(404);
        res.end();
        return;
      }
      const soundPath = resolve(dirname(fileURLToPath(import.meta.url)), "sounds", soundFile);
      serveStaticFile(res, soundPath);
      return;
    }

    // N284 (A64) — an unknown /api/* path is a JSON 404, not the SPA shell. The
    // old fallthrough returned 200 + HTML for a mistyped/removed API route, which
    // a fetch client then tried to JSON.parse.
    if (url.pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    // N85 cutover: / (and any unmatched NON-api route) serves the React SPA shell
    // from dist/dashboard. The client owns view state; all API/SSE/asset/config
    // routes above return before reaching this fallthrough.
    try {
      res.writeHead(200, htmlHeaders());
      res.end(readFileSync(resolve(DASHBOARD_DIR, "index.html"), "utf-8"));
    } catch {
      sendJson(res, 500, { error: "Dashboard build not found. Run `pnpm build`." });
    }
  }

  // N243 — server-side "error boundary": forward uncaught exceptions / rejections
  // to the master's debug log (keyed by our token) so a crash is visible in /logs.
  // A rejection is logged and the process stays up (a rejection is usually a
  // localised async error; this is the "keep the dev server alive" choice). An
  // uncaughtException leaves the process in an undefined state, so we log then
  // EXIT — preserving Node's default crash instead of silently limping on.
  // Guarded so repeated startServer() calls in one process don't stack listeners.
  if (!serverErrorHandlersInstalled) {
    serverErrorHandlersInstalled = true;
    process.on("unhandledRejection", (reason) => {
      // N282 (A50) — also print to stderr; forwarding to the hub is a no-op
      // before registration, so without this the error was invisible.
      console.error("[dashboard] unhandledRejection:", reason);
      forwardLogToMaster({
        type: "error",
        message: "unhandledRejection: " + String(reason instanceof Error ? reason.message : reason),
        data: {
          stack: reason instanceof Error ? reason.stack : undefined,
          project: config.projectName,
        },
      });
    });
    process.on("uncaughtException", (err) => {
      console.error("[dashboard] uncaughtException:", err);
      forwardLogToMaster({
        type: "error",
        message: "uncaughtException: " + err.message,
        data: { stack: err.stack, project: config.projectName },
      });
      // Exit on the next tick so the fire-and-forget forward flushes first.
      setImmediate(() => process.exit(1));
    });
  }

  // N151 — handler-wide error boundary: an unhandled throw anywhere in dispatch
  // (e.g. a malformed/missing master.json read) returns 500 instead of crashing
  // the long-running dashboard process. Async body callbacks guard themselves
  // (they run after dispatch returns) — see /api/task-flow.
  const server = createServer((req, res) => {
    try {
      dispatch(req, res);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: (err as Error).message });
      }
    }
  });

  // N83: native Server-Sent Events (replaced socket.io). The browser subscribes
  // with EventSource('/sse'); requests are routed in via transport.handleRequest
  // at the top of the HTTP handler. EventSource handles reconnection natively.
  const transport: Transport = new SseTransport();

  transport.onConnection((client) => {
    client.emit("snapshot", {
      activity: activity.getRecentEvents(),
      // N227 — the derived agent status so the badge is correct on first paint.
      // Previously the client defaulted to "idle" until the next live event,
      // even though the seeded activity feed already implied "active".
      agentStatus: claudeStatusFromProjectStatus(eventStore.getStatus()),
      hookStatus,
      configEnabled,
      // N85: read-only config flags the React SPA needs (the legacy dashboard
      // had these injected server-side into getDashboardHtml). Sent on every
      // (re)connect alongside the existing snapshot fields.
      projectName: config.projectName || "",
      browserNotifications: config.notifications?.browser !== false,
      soundsEnabled: config.notifications?.sounds?.enabled !== false,
      verbosity: config.activityEngine?.verbosity ?? "both",
    });
  });

  // N68 round-3 fix: activity-engine events ALSO feed the EventStore so the
  // master overview gets status updates even when hooks call an unmigrated
  // (pre-N68) `insight-flow` binary that doesn't POST to `/log/events`. Both
  // paths funnel through the same `statusFromEvent` derivation, so the
  // four-state vocabulary stays unified — the activity path is just a
  // fallback writer keyed off the dash-case derived names (`agent-idle`,
  // `approval-required`, …) which `statusFromEvent` already knows.
  let activityDebounceTimer: NodeJS.Timeout | null = null;
  activity.onEvent((event) => {
    transport.emit("activity", event);

    // Only forward Event-tool activity rows (hook-sourced) — Tool/Skill/Phase
    // activity rows don't carry hook-level state and would just add noise.
    // `activitySeq` continues from the startup seed loop above.
    const synthetic = activityRowToHookEvent(event, activitySeq);
    if (synthetic) {
      activitySeq++;
      const { duplicate, from, to } = eventStore.insert(synthetic);
      if (!duplicate && from !== to) {
        transport.emit("status", {
          kind: "status",
          from,
          to,
          at: new Date().toISOString(),
          latestEventId: synthetic.id,
        });
        if (masterId && masterToken) pushStatusToMaster(masterUrl, masterId, masterToken, to);
      }
    }

    // Debounce master state push so rapid tool events don't flood it.
    if (activityDebounceTimer) clearTimeout(activityDebounceTimer);
    activityDebounceTimer = setTimeout(() => {
      activityDebounceTimer = null;
      if (pushToMaster) void pushToMaster();
    }, 2000);
  });

  let debounceTimer: NodeJS.Timeout | null = null;
  function scheduleFileChangeBroadcast(): void {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      transport.emit("file-change", null);
      if (pushToMaster) void pushToMaster();
    }, WATCH_DEBOUNCE_MS);
  }

  const watcher = watchWorkDir(workDir, scheduleFileChangeBroadcast);

  // N225 — advertise the ACTUAL port so `log-event` (a separate process that
  // only knows config.server.port) posts /log/events here even when the hub
  // started us on an assigned port. Keyed by project root; cleared on shutdown.
  const portPointerRoot = resolveProjectRoot();

  // N272 — bind loopback only (127.0.0.1) by default; all interfaces only when
  // the user opted into LAN access via INSIGHT_FLOW_TRUSTED_HOSTS. A browser
  // reaching `http://localhost:<port>` still connects via happy-eyeballs.
  const bindHost = listenHost();
  const onListen = (): void => {
    writeServerPortPointer(portPointerRoot, serverPort);
    publishAgents([portPointerRoot]);
    const engineStatus = configEnabled ? "Activity engine ON" : "Activity engine OFF";
    console.log("\n  Taskflow Dashboard\n");
    console.log("  Local:   http://localhost:" + serverPort);
    console.log("  Data:    " + workDir);
    console.log("  Live:    SSE at /sse");
    console.log("  Engine:  " + engineStatus);
    if (configEnabled) {
      console.log("  Hook:    " + hookStatus);
    }
    if (!config.master?.standalone) {
      console.log("  Overview: http://localhost:" + serverPort + "/overview");
    }
    const installedHooksVersion = typeof config.hooksVersion === "number" ? config.hooksVersion : 0;
    if (installedHooksVersion < BUNDLED_HOOKS_VERSION) {
      console.log(
        "  Hooks:   installed v" +
          installedHooksVersion +
          " < bundled v" +
          BUNDLED_HOOKS_VERSION +
          " — run `insight-flow migrate-hooks` to upgrade",
      );
    }
    console.log("");

    // Open the user's default browser, unless suppressed (INSIGHT_FLOW_NO_OPEN=1)
    // — e.g. tests, CI, or headless environments. Default behavior is unchanged.
    if (process.env.INSIGHT_FLOW_NO_OPEN !== "1") {
      const openCmd =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
            ? "start"
            : "xdg-open";
      exec(openCmd + " http://localhost:" + serverPort);
    }
  };
  // N282 (A50) — a clear message + non-zero exit on a BIND failure (e.g. the
  // port is already held), instead of an unhandled 'error' that vanishes.
  // (#4) A post-listen accept error (EMFILE/ENFILE on accept) is logged, not
  // fatal — only a pre-listen failure exits.
  server.on("error", (err: NodeJS.ErrnoException) => {
    const bindFailed = !server.listening;
    console.error(
      err.code === "EADDRINUSE"
        ? `[dashboard] port ${serverPort} is already in use`
        : `[dashboard] server error: ${err.message}`,
    );
    if (bindFailed) process.exit(1);
  });
  if (bindHost) server.listen(serverPort, bindHost, onListen);
  else server.listen(serverPort, onListen);

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    activity.stop();
    watcher.close();
    if (debounceTimer) clearTimeout(debounceTimer);
    transport.close();
    clearServerPortPointer(portPointerRoot); // N225
    // N225 — keep the activity log on shutdown (the engine trims it to the tail
    // on next start), so the feed survives a hub-driven restart on a new port.
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown); // N225 — the hub stops projects via SIGTERM
}
