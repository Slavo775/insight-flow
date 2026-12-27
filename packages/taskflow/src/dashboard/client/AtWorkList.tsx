// Who works on what now: one row for each Claude Code session, with its subagents. Shared by the
// overview of all projects and by the start page of one.
import { useEffect, type ReactNode } from "react";
import styled from "styled-components";
import type { AtWorkView } from "../../core/at-work.js";
import { StatusPill, type StatusTone } from "./components/index.js";

export type { AtWorkView };

const Rows = styled.ul`
  display: flex;
  flex-direction: column;
  gap: ${(p) => p.theme.space.md};
  margin: 0;
  padding: 0;
  list-style: none;
`;

const Row = styled.li`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: ${(p) => p.theme.space.md} ${(p) => p.theme.space.xl};
  padding: ${(p) => p.theme.space.lg} ${(p) => p.theme.space.xl};
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.lg};
  background: ${(p) => p.theme.color.surface};
`;

const State = styled.div`
  flex: 0 0 112px;
`;

const What = styled.div`
  flex: 1 1 240px;
  min-width: 0;
  overflow-wrap: anywhere;
  line-height: 1.45;
`;

const Quiet = styled.div`
  color: ${(p) => p.theme.color.textMuted};
  font-size: ${(p) => p.theme.font.size.md};
`;

const STATES: Record<AtWorkView["state"], { tone: StatusTone; label: string }> = {
  working: { tone: "active", label: "Working" },
  waiting: { tone: "permission", label: "Waits for you" },
  idle: { tone: "idle", label: "Idle" },
};

export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d`;
}

/** Those who do something first, and the ones that only stand open last. */
export function inOrder(sessions: AtWorkView[]): AtWorkView[] {
  const rank = { waiting: 0, working: 1, idle: 2 };
  return [...sessions].sort((a, b) => rank[a.state] - rank[b.state]);
}

/** Asks again every few seconds while somebody looks. The question must not change between renders. */
export function useWhileSeen(ask: () => void, seconds = 5): void {
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState === "visible") ask();
    };
    look();
    const timer = setInterval(look, seconds * 1000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [ask, seconds]);
}

export function AtWorkList({
  sessions,
  action,
}: {
  sessions: AtWorkView[];
  /** What stands at the end of a session's row, such as a link to its project. */
  action?: (who: AtWorkView) => ReactNode;
}) {
  return (
    <Rows>
      {inOrder(sessions).map((who) => (
        <Row key={who.session}>
          <State>
            <StatusPill tone={STATES[who.state].tone}>{STATES[who.state].label}</StatusPill>
          </State>
          <What>
            <strong>
              {who.title}
              {who.task ? ` on ${who.task}` : ""}
            </strong>
            {who.team.map((t) => (
              <div key={`${t.agent} ${t.since}`}>
                {t.title}, {ago(t.since)}
              </div>
            ))}
            <Quiet>
              {[
                who.name,
                who.branch,
                who.profile,
                who.state === "idle" ? `quiet for ${ago(who.last)}` : ago(who.since),
              ]
                .filter(Boolean)
                .join(", ")}
            </Quiet>
          </What>
          {action?.(who)}
        </Row>
      ))}
    </Rows>
  );
}
