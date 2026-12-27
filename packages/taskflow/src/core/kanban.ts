// N129 — kanban columns derived from flows' status sets. Pure + zod-free so
// both the dashboard client and the test harness (dist barrel) share one
// source of truth. Canonical statuses keep today's 6-column grouping, so a
// default-only workspace renders byte-identically; each NON-canonical custom
// status (N128) becomes its own column.

export interface FlowStatus {
  id: string;
  title: string;
  color?: string;
  terminal?: boolean;
  /** Who works on a task while it is there: an agent of the flow or a subagent. */
  by?: string;
}

export interface Column {
  key: string;
  label: string;
  /** Status ids that land in this column. */
  matches: string[];
}

// The canonical 6-column board (pre-N129 hardcoded `COLUMNS`). Every canonical
// status maps into exactly one of these, preserving today's layout verbatim.
export const CANONICAL_COLUMNS: Column[] = [
  { key: "ready", label: "Ready", matches: ["ready"] },
  {
    key: "progress",
    label: "In Progress",
    matches: ["in-progress", "implemented", "changes-implementing", "changes-implemented"],
  },
  { key: "review", label: "Review", matches: ["reviewing"] },
  {
    key: "fix",
    label: "Fix",
    matches: ["fix-needed", "fixing", "fixed", "changes-requested", "request-changes"],
  },
  { key: "approved", label: "Approved", matches: ["approved", "ai-approved", "pushed"] },
  { key: "merged", label: "Done", matches: ["merged", "done"] },
];

const CANONICAL_STATUS_IDS = new Set(CANONICAL_COLUMNS.flatMap((c) => c.matches));

/**
 * Derive the board's columns from the flows' status sets. Canonical statuses
 * keep the 6-column grouping above; each non-canonical custom status becomes
 * its own column, appended in flow + declaration order and deduped across
 * flows. A default-only workspace yields exactly `CANONICAL_COLUMNS`.
 */
export function buildColumns(flows: { statuses?: FlowStatus[] }[]): Column[] {
  const columns = CANONICAL_COLUMNS.map((c) => ({ ...c, matches: [...c.matches] }));
  const claimed = new Set(CANONICAL_STATUS_IDS);
  for (const flow of flows) {
    for (const status of flow.statuses ?? []) {
      if (claimed.has(status.id)) continue;
      claimed.add(status.id);
      columns.push({ key: status.id, label: status.title, matches: [status.id] });
    }
  }
  return columns;
}

/** What the board needs to know about a flow. */
export interface BoardFlow {
  id: string;
  statuses?: FlowStatus[];
  /** The flow that new tasks are bound to. */
  current?: boolean;
}

/**
 * The columns for the flows that are in use: the one new tasks are bound to, and those of
 * the tasks that are still open. When that is a single flow with statuses of its own, the
 * board is that flow: its statuses in its order, with finished tasks of an earlier flow in
 * the same last column. Flows that only come with the package add no empty columns.
 */
export function boardColumns(
  flows: BoardFlow[],
  tasks: { status: string; flowId?: string }[] = [],
): Column[] {
  const ended = new Set(CANONICAL_COLUMNS.find((c) => c.key === "merged")?.matches);
  for (const f of flows) for (const s of f.statuses ?? []) if (s.terminal) ended.add(s.id);
  const open = new Set(tasks.filter((t) => !ended.has(t.status)).map((t) => t.flowId ?? "default"));
  const used = flows.filter((f) => f.current || open.has(f.id));
  const own = used.length === 1 ? (used[0].statuses ?? []) : [];
  if (!own.some((s) => !CANONICAL_STATUS_IDS.has(s.id))) return buildColumns(used);
  const columns = own.map((s) => ({ key: s.id, label: s.title, matches: [s.id] }));
  const last = own.findIndex((s) => s.terminal);
  if (last >= 0) {
    const taken = new Set(own.map((s) => s.id));
    columns[last].matches.push(...["merged", "done"].filter((id) => !taken.has(id)));
  }
  return columns;
}

/** Whether a status is one of the canonical lifecycle values (board grouping). */
export function isCanonicalStatus(status: string): boolean {
  return CANONICAL_STATUS_IDS.has(status);
}

// N130 — resolve a status's display from the relevant flow's status set
// (N128), falling back to the raw id / no color. The shipped default flow
// declares title === id and the canonical colors, so a default-only workspace
// resolves byte-identically to today's badges/timeline.

/** The status's display label: the flow status def's title, else the raw id. */
export function statusLabel(status: string, statuses?: FlowStatus[]): string {
  return statuses?.find((s) => s.id === status)?.title ?? status;
}

/** The status's color from the flow status def, or undefined (caller falls back). */
export function statusColor(status: string, statuses?: FlowStatus[]): string | undefined {
  return statuses?.find((s) => s.id === status)?.color;
}

/**
 * Task statuses matched by no column — orphans the board collects into a
 * trailing "Other" column. Order-preserving and deduped; empty for a
 * default-only workspace (every canonical status has a home).
 */
export function orphanStatuses(statuses: string[], columns: Column[]): string[] {
  const matched = new Set(columns.flatMap((c) => c.matches));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of statuses) {
    if (matched.has(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}
