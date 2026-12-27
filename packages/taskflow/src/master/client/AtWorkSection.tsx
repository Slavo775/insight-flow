// Who works on what now, in all projects on this computer, and the switch for it. It is off until
// the person switches it on, because that puts a script into the settings of Claude Code.
import { useCallback, useState, type ReactNode } from "react";
import styled from "styled-components";
import { AtWorkList, useWhileSeen } from "../../dashboard/client/AtWorkList.js";
import { Button, Section } from "../../dashboard/client/components/index.js";
import { askAtWork, type AtWorkNow } from "./api.js";

const Line = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: ${(p) => p.theme.space.lg} ${(p) => p.theme.space.xl};
  color: ${(p) => p.theme.color.textMuted};
  font-size: ${(p) => p.theme.font.size.md};
  line-height: 1.5;

  p {
    flex: 1 1 320px;
    margin: 0;
  }
  ul + & {
    margin-top: ${(p) => p.theme.space.lg};
  }
`;

const list = (names: string[]): string => names.join(", ").replace(/, ([^,]*)$/, " and $1");

export function AtWorkSection({
  otherwise,
  open,
}: {
  /** What stands in its place until it is switched on. */
  otherwise: ReactNode;
  /** The way to a project, for the end of a row. */
  open: (projectId: string) => ReactNode;
}) {
  const [now, setNow] = useState<AtWorkNow | null>(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => {
    askAtWork().then(setNow, () => undefined); // the page is whole without it
  }, []);
  useWhileSeen(look);
  if (!now?.profiles.length) return otherwise;

  const { profiles, sessions } = now;
  const on = profiles.some((p) => p.on);
  // Only this computer can change its settings of Claude Code.
  const here = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const change = (): void => {
    setBusy(true);
    askAtWork(!on)
      .then(setNow, (e: unknown) => window.alert(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  const names = list(profiles.map((p) => p.profile));
  const text = [
    !on &&
      `See which agent works on which task, in every project, here and in Tasks. This adds one ` +
        `small script to your Claude Code settings (${names}). It keeps no words of yours, and ` +
        `nothing leaves this computer.`,
    on && !sessions.length && "Nobody works right now.",
    ...profiles.map((p) => p.error && `${p.profile}: ${p.error}`),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      {!on && otherwise}
      <Section title="At work now" titleVariant="heading">
        {on && sessions.length > 0 && (
          <AtWorkList sessions={sessions} action={(who) => who.projectId && open(who.projectId)} />
        )}
        <Line>
          {text && <p>{text}</p>}
          {here && (
            <Button type="button" $variant="secondary" disabled={busy} onClick={change}>
              {on ? "Switch it off" : "Switch it on"}
            </Button>
          )}
        </Line>
      </Section>
    </>
  );
}
