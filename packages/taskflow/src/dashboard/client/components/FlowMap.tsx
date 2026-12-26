// N96 — the project flow map: agents as nodes, lifecycle edges labeled with
// their status/verdict triggers. Layout: BFS layering from the flow's roots
// (no incoming edges); agents outside the flow sit in a trailing column.
// Clicking an agent navigates to /agent/:id. Read-only this iteration.
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import styled, { useTheme } from "styled-components";
import type { ProjectDto } from "../api.js";

const MapBox = styled.div`
  position: relative;
  height: 620px;
  background: ${(p) => p.theme.color.surface};
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.xl};
  overflow: hidden;

  @media (max-width: 768px) {
    height: 70vh;
  }
`;

// N144 — auto/gated/orphan legend for the edge badges (parity with FlowEditor).
const Legend = styled.div`
  position: absolute;
  top: ${(p) => p.theme.space.lg};
  right: ${(p) => p.theme.space.lg};
  z-index: 10;
  display: flex;
  gap: ${(p) => p.theme.space.md};
  background: ${(p) => p.theme.color.bg};
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.lg};
  padding: ${(p) => p.theme.space.sm} ${(p) => p.theme.space.md};
  font-size: ${(p) => p.theme.font.size.xs};
  color: ${(p) => p.theme.color.textMuted};
`;

/** Column per BFS depth from the roots; isolated agents go last. */
function layerAgents(project: ProjectDto): Map<string, number> {
  const inFlow = new Set(project.flow.flatMap((e) => [e.from, e.to]));
  const incoming = new Map<string, number>();
  for (const e of project.flow) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);

  const depth = new Map<string, number>();
  let frontier = project.agents.filter((a) => inFlow.has(a) && !incoming.has(a));
  if (!frontier.length && inFlow.size) frontier = [project.flow[0].from];
  frontier.forEach((a) => depth.set(a, 0));
  let guard = 0;
  while (frontier.length && guard++ < 32) {
    const next: string[] = [];
    for (const e of project.flow) {
      if (frontier.includes(e.from) && !depth.has(e.to)) {
        depth.set(e.to, (depth.get(e.from) ?? 0) + 1);
        next.push(e.to);
      }
    }
    frontier = next;
  }
  const maxDepth = Math.max(0, ...depth.values());
  for (const a of project.agents) {
    if (!depth.has(a)) depth.set(a, maxDepth + 1);
  }
  return depth;
}

const COL_W = 280;
const ROW_H = 110;
const TEAM_W = 200;

/**
 * N109 — resolved node positions: the stored hand-arranged layout wins,
 * missing entries fall back to the BFS auto-layout. Shared by the read-only
 * map and the edit canvas so both render identically.
 */
export function computePositions(project: ProjectDto): Record<string, { x: number; y: number }> {
  const depth = layerAgents(project);
  const byColumn = new Map<number, string[]>();
  for (const a of project.agents) {
    const col = depth.get(a) ?? 0;
    (byColumn.get(col) ?? byColumn.set(col, []).get(col)!).push(a);
  }
  const out: Record<string, { x: number; y: number }> = {};
  for (const a of project.agents) {
    const col = depth.get(a) ?? 0;
    const row = (byColumn.get(col) ?? [a]).indexOf(a);
    out[a] = project.layout?.[a] ?? { x: col * COL_W, y: row * ROW_H };
  }
  return out;
}

export function FlowMap({
  project,
  highlightNodes,
  secondaryHighlightNodes,
  readOnly = false,
}: {
  project: ProjectDto;
  /** N104: node ids rendered with the "task is here" accent (📍 badge). */
  highlightNodes?: string[];
  /** N105: suggested next agents — dashed accent (▶ badge). */
  secondaryHighlightNodes?: string[];
  /** N135 — suppress node-click navigation when embedded in an edit/create surface. */
  readOnly?: boolean;
}) {
  const theme = useTheme();
  const navigate = useNavigate();

  const { nodes, edges } = useMemo(() => {
    const positions = computePositions(project);

    const agentNodes: Node[] = project.agents.map((a) => {
      const isCurrent = highlightNodes?.includes(a) ?? false;
      const isSuggested = !isCurrent && (secondaryHighlightNodes?.includes(a) ?? false);
      // N134 — start-point agents (entryAgents) carry a leading ★.
      const isEntry = project.entryAgents?.includes(a) ?? false;
      const badge = `${isEntry ? "★ " : ""}${isCurrent ? "📍 " : isSuggested ? "▶ " : ""}`;
      return {
        id: a,
        position: positions[a],
        data: { label: `${badge}⚙ ${project.agentTitles[a] ?? a}` },
        style: {
          background: isCurrent ? `${theme.color.accent}2e` : theme.color.bg,
          color: theme.color.text,
          border: isCurrent
            ? `2px solid ${theme.color.accent}`
            : isSuggested
              ? `2px dashed ${theme.color.accent}`
              : `1px solid ${theme.color.accent}`,
          borderRadius: theme.radius.xl,
          fontFamily: theme.font.family,
          fontSize: theme.font.size.md,
          padding: "10px 14px",
          width: 220,
        },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
      };
    });

    // The subagents that the agents call: the people behind a Leader. A flow can place
    // them by hand; otherwise they stand in a row under the map.
    const team = project.team ?? [];
    const lowest = Math.max(0, ...project.agents.map((a) => positions[a]?.y ?? 0));
    const teamNodes: Node[] = team.map((t, i) => {
      const isCurrent = highlightNodes?.includes(t.id) ?? false;
      return {
        id: t.id,
        position: project.layout?.[t.id] ?? { x: i * (TEAM_W + 40), y: lowest + 1.5 * ROW_H },
        data: { label: `${isCurrent ? "📍 " : ""}${t.title.replace(/ \(.*\)$/, "")}` },
        style: {
          background: isCurrent ? `${theme.color.accent}2e` : theme.color.bg,
          color: theme.color.text,
          border: isCurrent
            ? `2px solid ${theme.color.accent}`
            : `1px dashed ${theme.color.textMuted}`,
          borderRadius: theme.radius.xl,
          fontFamily: theme.font.family,
          fontSize: theme.font.size.sm,
          padding: "8px 12px",
          width: TEAM_W,
        },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
      };
    });
    const teamEdges: Edge[] = team.flatMap((t) =>
      t.calledBy.map((from) => {
        // The first status that this one works in names the call; its color marks the line.
        const status = project.statuses?.find((s) => s.by === t.id);
        const stroke = status?.color ?? theme.color.textMuted;
        return {
          id: `${from}->${t.id}:calls`,
          source: from,
          target: t.id,
          label: status?.title,
          labelStyle: { fill: stroke, fontFamily: theme.font.family, fontSize: 10 },
          labelBgStyle: { fill: theme.color.surface },
          style: { stroke, strokeWidth: 1.5 },
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 },
        };
      }),
    );

    const edges: Edge[] = project.flow.map((e) => {
      // N112 — a custom-state trigger renders its title and color.
      const state =
        project.states?.find((s) => s.id === e.on) ?? project.statuses?.find((s) => s.id === e.on);
      // N150 — the edge self-defines: a handover edge shows its auto/gated badge
      // (green/accent); a plain status-change edge shows just its trigger.
      const ho = e.handover;
      const base = state?.title ?? e.on ?? "";
      const tag = ho ? `· ${ho.mode}` : "";
      const stroke = ho
        ? ho.mode === "auto"
          ? theme.color.green
          : theme.color.accent
        : (state?.color ?? theme.color.border);
      const label = base && tag ? `${base}  ${tag}` : base || tag;
      return {
        id: `${e.from}->${e.to}:${e.on ?? "handoff"}`,
        source: e.from,
        target: e.to,
        animated: true,
        label,
        labelStyle: {
          fill: state?.color ?? theme.color.textMuted,
          fontFamily: theme.font.family,
          fontSize: 10,
        },
        labelBgStyle: { fill: theme.color.surface },
        style: { stroke, strokeWidth: 1.5 },
        // N163 — directional arrowhead so the flow reads left-to-right.
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 },
      };
    });

    // N166 — terminal "done" nodes: declared terminal statuses that an agent
    // edge ends at, rendered as circles in a trailing column. They represent the
    // flow's end states (done / handed-off / rejected) — multiple are allowed,
    // and the edge into each carries the status transition that reaches it.
    const wiredTerminals = (project.statuses ?? []).filter(
      (s) => s.terminal && project.flow.some((e) => e.to === s.id),
    );
    const maxAgentX = Math.max(0, ...project.agents.map((a) => positions[a]?.x ?? 0));
    const terminalNodes: Node[] = wiredTerminals.map((t, i) => ({
      id: t.id,
      position: project.layout?.[t.id] ?? { x: maxAgentX + COL_W, y: i * ROW_H },
      data: { label: `◉ ${t.title}` },
      style: {
        background: theme.color.bg,
        color: t.color ?? theme.color.green,
        border: `2px solid ${t.color ?? theme.color.green}`,
        borderRadius: theme.radius.pill,
        fontFamily: theme.font.family,
        fontSize: theme.font.size.sm,
        fontWeight: theme.font.weight.semibold,
        padding: "12px 18px",
        width: 140,
        textAlign: "center" as const,
      },
      targetPosition: Position.Left,
    }));

    return {
      nodes: [...agentNodes, ...teamNodes, ...terminalNodes],
      edges: [...edges, ...teamEdges],
    };
  }, [project, theme, highlightNodes, secondaryHighlightNodes]);

  const hasEdges = project.flow.length > 0;
  const isTeam = (id: string): boolean => project.team?.some((t) => t.id === id) ?? false;

  return (
    <MapBox>
      {hasEdges ? (
        <Legend>
          <span style={{ color: theme.color.textMuted }}>— status change</span>
          <span style={{ color: theme.color.green }}>● handover (auto)</span>
          <span style={{ color: theme.color.accent }}>● handover (gated)</span>
          {project.team?.length ? <span>┄ called as a subagent</span> : null}
        </Legend>
      ) : null}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        minZoom={0.2}
        nodesConnectable={false}
        nodesDraggable
        onNodeClick={
          readOnly
            ? undefined
            : (_, node) => navigate(`${isTeam(node.id) ? "/module" : "/agent"}/${node.id}`)
        }
        colorMode="dark"
      >
        <Background gap={24} />
        <Controls showInteractive={false} />
        {typeof window !== "undefined" && window.innerWidth > 768 ? (
          <MiniMap pannable zoomable />
        ) : null}
      </ReactFlow>
    </MapBox>
  );
}
