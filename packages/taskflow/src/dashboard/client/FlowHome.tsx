// The start page of a project that keeps no tasks in insight-flow: the flow it works with, as a
// map of the agents, and where its tasks are when they were moved to another app.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { deriveCommandName, fetchAtWork, fetchProject, type ProjectDto } from "./api.js";
import { AgentsPanel } from "./AgentsPanel.js";
import { AtWorkList, useWhileSeen, type AtWorkView } from "./AtWorkList.js";
import { Text } from "./components/index.js";
import { FlowMap } from "./components/FlowMap.js";

const Panel = styled.section`
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.lg};
  background: ${(p) => p.theme.color.surface};
  padding: ${(p) => p.theme.space["2xl"]};
  margin-bottom: ${(p) => p.theme.space["2xl"]};
`;

const Head = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: ${(p) => p.theme.space.md} ${(p) => p.theme.space["2xl"]};
`;

const Links = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: ${(p) => p.theme.space.xl};
  font-size: ${(p) => p.theme.font.size.md};

  a {
    color: ${(p) => p.theme.color.accent};
    text-decoration: none;
  }
  a:hover {
    text-decoration: underline;
  }
`;

const Map = styled.div`
  margin-top: ${(p) => p.theme.space["2xl"]};
`;

/** Where the tasks are, or how the first one starts. */
export function noTasksText(movedTo: string | null, flow: ProjectDto | null): string {
  if (movedTo === "tasks") return "The tasks of this project are in the Tasks app.";
  if (movedTo) return `The tasks of this project are in ${movedTo}.`;
  const start = flow?.entryAgents?.[0];
  return start ? `No tasks yet. Start one with /${start}.` : "No tasks yet.";
}

/** The agents of the map that work now: the one whose command a session runs, and its subagents. */
export function workingNodes(flow: ProjectDto, sessions: AtWorkView[]): string[] {
  const busy = sessions.filter((who) => who.state !== "idle");
  const names = new Set(busy.flatMap((who) => [who.agent, ...who.team.map((t) => t.agent)]));
  return [
    ...flow.agents.filter((id) => names.has(deriveCommandName(id))),
    ...(flow.team ?? []).filter((t) => names.has(t.name ?? t.id)).map((t) => t.id),
  ];
}

export function FlowHome({ movedTo }: { movedTo: string | null }) {
  const [flow, setFlow] = useState<ProjectDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<AtWorkView[]>([]);
  const look = useCallback(() => {
    fetchAtWork().then(setSessions, () => undefined); // the page is whole without them
  }, []);
  useWhileSeen(look);

  useEffect(() => {
    let alive = true;
    fetchProject().then(
      (p) => alive && setFlow(p),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <Panel role="alert">{error}</Panel>;
  if (!flow) return null;
  return (
    <Panel aria-labelledby="home-flow">
      <Head>
        <Text as="h2" $variant="h2" id="home-flow">
          {flow.title}
        </Text>
        <Links>
          <Link to={`/project/${flow.id}`}>Edit or change the flow</Link>
          <Link to="/agent">Agents</Link>
          <Link to="/module">Modules</Link>
        </Links>
      </Head>
      <Text as="p" $variant="subtitle">
        {[flow.description, noTasksText(movedTo, flow)].filter(Boolean).join(" ")}
      </Text>
      {sessions.length > 0 && (
        <Map>
          <AtWorkList sessions={sessions} />
        </Map>
      )}
      <Map>
        <FlowMap project={flow} highlightNodes={workingNodes(flow, sessions)} />
      </Map>
      <Map>
        <AgentsPanel />
      </Map>
    </Panel>
  );
}
