// The agents of the project's flow: what the project sets for each, how its work goes as AI Session
// Lab sees it, and the lab's proposals, which one click puts into the agent.
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import styled from "styled-components";
import type { AgentCard } from "../../agents/agent-cards.js";
import type { LabAgent, LabChange, LabReport, LabSuggestion } from "../../core/lab.js";
import type { AgentTuning } from "../../core/tuning.js";
import { answerLab, fetchLab, fetchTuning, saveTuning, type TuningResponse } from "./api.js";
import { Button, Text } from "./components/index.js";

const Rows = styled.ul`
  list-style: none;
  margin: ${(p) => p.theme.space.xl} 0 0;
  padding: 0;
`;

const Row = styled.li`
  padding: ${(p) => p.theme.space.xl} 0;
  border-top: 1px solid ${(p) => p.theme.color.border};
  font-size: ${(p) => p.theme.font.size.base};
  line-height: 1.55;
  overflow-wrap: anywhere;
`;

const Head = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: ${(p) => p.theme.space.sm} ${(p) => p.theme.space.xl};
`;

const Quiet = styled.span`
  color: ${(p) => p.theme.color.textMuted};
  font-size: ${(p) => p.theme.font.size.md};
`;

const Bad = styled.div`
  color: ${(p) => p.theme.color.red};
`;

const Lessons = styled.ul`
  margin: ${(p) => p.theme.space.sm} 0 0;
  padding-left: 18px;
`;

const Proposal = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: ${(p) => p.theme.space.md} ${(p) => p.theme.space.xl};
  margin-top: ${(p) => p.theme.space.md};
  padding: ${(p) => p.theme.space.md} ${(p) => p.theme.space.lg};
  border-left: 3px solid ${(p) => p.theme.color.accent};
  background: ${(p) => p.theme.color.bg};

  > div:first-child {
    flex: 1 1 320px;
    min-width: 0;
  }
  > div:last-child {
    display: flex;
    gap: ${(p) => p.theme.space.md};
  }
`;

const Form = styled.form`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: ${(p) => p.theme.space.lg};
  margin-top: ${(p) => p.theme.space.lg};

  label {
    display: grid;
    gap: ${(p) => p.theme.space.xs};
    font-size: ${(p) => p.theme.font.size.sm};
    color: ${(p) => p.theme.color.textMuted};
  }
  input,
  select,
  textarea {
    box-sizing: border-box;
    width: 100%;
    padding: 7px 9px;
    font: inherit;
    font-size: ${(p) => p.theme.font.size.md};
    color: ${(p) => p.theme.color.text};
    background: ${(p) => p.theme.color.bg};
    border: 1px solid ${(p) => p.theme.color.border};
    border-radius: ${(p) => p.theme.radius.md};
  }
  .wide {
    grid-column: 1 / -1;
  }
`;

const VERDICT: Record<LabChange["verdict"], string> = {
  worse: "worse",
  better: "better",
  same: "no difference",
  few: "too few runs to tell",
  early: "too early to tell",
};

const money = (usd: number): string => `$${usd >= 10 ? Math.round(usd) : usd.toFixed(1)}`;
const upper = (s: string): string => s && s[0].toUpperCase() + s.slice(1);
const moves = (list: LabChange["worse"]): string =>
  list.map((m) => `${m.what.en} ${m.before} % → ${m.after} %`).join(", ");

/** How an agent did, in one line: 42 runs, 30 PASS, 4 FAIL, about $12 a week on Opus. */
export function workLine(a: LabAgent): string {
  const results = Object.entries(a.results).sort((x, y) => y[1] - x[1]);
  const cost = a.week_usd >= 0.1 ? `about ${money(a.week_usd)} a week` : "";
  return [
    `${a.runs} ${a.runs === 1 ? "run" : "runs"}`,
    ...results.map(([name, n]) => `${n} ${name.replace(/_/g, " ")}`),
    cost && (a.model ? `${cost} on ${upper(a.model)}` : cost),
  ]
    .filter(Boolean)
    .join(", ");
}

function Work({ agent }: { agent: LabAgent }) {
  const { trend } = agent;
  const moved = trend && (trend.verdict === "worse" || trend.verdict === "better");
  // The newest three say enough. The lab has them all.
  const changes = agent.changes.slice(0, 3);
  return (
    <>
      <div>{workLine(agent)}</div>
      {moved &&
        (trend.verdict === "worse" ? (
          <Bad>Worse in the last two weeks: {moves(trend.worse)}</Bad>
        ) : (
          <div>Better in the last two weeks: {moves(trend.better)}</div>
        ))}
      {changes.map((c) => (
        <div key={c.id}>
          <Quiet>
            Since {c.at.slice(0, 10)}: {c.what.en.replace(/\.$/, "")}.{" "}
          </Quiet>
          {upper(VERDICT[c.verdict])}
          {c.verdict === "worse" && `: ${moves(c.worse)}`}
          {c.verdict === "better" && `: ${moves(c.better)}`}
        </div>
      ))}
    </>
  );
}

/** One thing at a time: while it runs the buttons wait, and what went wrong stays on the screen. */
function useAction(): [boolean, string, (run: () => Promise<unknown>) => void] {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = (run: () => Promise<unknown>): void => {
    setBusy(true);
    setError("");
    run()
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return [busy, error, act];
}

function Suggestion({ s, onDone }: { s: LabSuggestion; onDone: () => Promise<unknown> }) {
  const [busy, error, act] = useAction();
  const [untold, setUntold] = useState("");
  const answer = (what: "take" | "refuse"): void =>
    act(async () => {
      const said = await answerLab(s.id, what);
      if (said.untold) setUntold(said.untold);
      await onDone();
    });
  return (
    <Proposal>
      <div>
        <div>{s.text.en}</div>
        <Quiet>{s.why.en || `From ${s.cards} sessions.`}</Quiet>
        {error && <Bad role="alert">{error}</Bad>}
        {untold && <Bad role="alert">The agent has it, but AI Session Lab does not: {untold}</Bad>}
      </div>
      <div>
        <Button type="button" $variant="primary" disabled={busy} onClick={() => answer("take")}>
          {busy ? "Wait…" : "Use it"}
        </Button>
        <Button type="button" $variant="secondary" disabled={busy} onClick={() => answer("refuse")}>
          Not this
        </Button>
      </div>
    </Proposal>
  );
}

function Editor({
  tuning,
  settings,
  onSave,
  onClose,
}: {
  tuning: AgentTuning;
  /** A command runs on the session's own model, so only a subagent has these. */
  settings: boolean;
  onSave: (t: AgentTuning) => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, error, act] = useAction();
  const models = useId();
  const had = tuning.lessons ?? [];
  const save = (form: HTMLFormElement): void => {
    const said = new FormData(form);
    const word = (key: string): string | undefined =>
      String(said.get(key) ?? "").trim() || undefined;
    const lessons = String(said.get("lessons") ?? "")
      .split("\n")
      .map((text) => text.trim())
      .filter(Boolean)
      // A lesson that is still there keeps where it came from.
      .map((text) => had.find((l) => l.text === text) ?? { text });
    act(async () => {
      await onSave({
        model: word("model"),
        effort: word("effort") as AgentTuning["effort"],
        cacheTtl: word("cacheTtl") as AgentTuning["cacheTtl"],
        lessons,
      });
      onClose();
    });
  };
  return (
    <Form
      onSubmit={(e) => {
        e.preventDefault();
        save(e.currentTarget);
      }}
    >
      {settings && (
        <>
          <label>
            Model
            <input
              name="model"
              list={models}
              defaultValue={tuning.model}
              placeholder="the session's"
            />
            <datalist id={models}>
              {["inherit", "haiku", "sonnet", "opus", "fable"].map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label>
            Effort
            <select name="effort" defaultValue={tuning.effort ?? ""}>
              <option value="">the session's</option>
              {["low", "medium", "high", "xhigh", "max"].map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
          <label>
            Prompt cache
            <select name="cacheTtl" defaultValue={tuning.cacheTtl ?? ""}>
              <option value="">the default</option>
              <option value="5m">5 minutes</option>
              <option value="1h">1 hour</option>
            </select>
          </label>
        </>
      )}
      <label className="wide">
        Lessons, one on each line
        <textarea name="lessons" rows={4} defaultValue={had.map((l) => l.text).join("\n")} />
      </label>
      <div className="wide">
        <Button type="submit" $variant="primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>{" "}
        <Button type="button" $variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {error && <Bad role="alert">{error}</Bad>}
      </div>
    </Form>
  );
}

function AgentRow({
  title,
  about,
  tuning,
  settings,
  onSave,
  children,
}: {
  title: string;
  about: string;
  tuning: AgentTuning;
  settings: boolean;
  onSave: (t: AgentTuning) => Promise<unknown>;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const lessons = tuning.lessons ?? [];
  return (
    <Row>
      <Head>
        <span>
          <strong>{title}</strong> <Quiet>{about}</Quiet>
        </span>
        {!open && (
          <Button
            type="button"
            $variant="nav"
            aria-label={`Change ${title}`}
            onClick={() => setOpen(true)}
          >
            Change
          </Button>
        )}
      </Head>
      {children}
      {open ? (
        <Editor
          tuning={tuning}
          settings={settings}
          onSave={onSave}
          onClose={() => setOpen(false)}
        />
      ) : (
        lessons.length > 0 && (
          <Lessons>
            {lessons.map((l) => (
              <li key={l.text}>{l.text}</li>
            ))}
          </Lessons>
        )
      )}
    </Row>
  );
}

const about = (a: AgentCard, titles: Map<string, string>): string =>
  [
    a.kind === "command" ? `/${a.name}` : a.name,
    a.calledBy.length ? `called by ${a.calledBy.map((n) => titles.get(n) ?? n).join(", ")}` : "",
    a.model,
    a.effort && `effort ${a.effort}`,
    a.cacheTtl && `cache ${a.cacheTtl}`,
  ]
    .filter(Boolean)
    .join(", ");

/** What stands above the list when the lab has nothing to say, or how old its numbers are. */
export function labLine(lab: LabReport): string {
  if (lab.state === "missing") return "";
  if (lab.state === "old") {
    return "AI Session Lab can say how they do from version 0.7 on. Open it, and it offers the update.";
  }
  if (lab.state === "failed")
    return "AI Session Lab did not answer, so there is nothing about their work.";
  if (!lab.level) return "AI Session Lab has no sessions of this project yet.";
  if (lab.level !== "full") {
    return "AI Session Lab keeps this project without names, so it says nothing about its agents.";
  }
  const when = lab.written ? `, measured ${lab.written.slice(0, 10)}` : "";
  return `Their work in the last ${lab.days ?? 14} days, from AI Session Lab${when}.`;
}

export function AgentsPanel() {
  const [set, setSet] = useState<TuningResponse | null>(null);
  const [lab, setLab] = useState<LabReport | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const asked = fetchLab().then(setLab, () => undefined); // the list is whole without it
    setSet(await fetchTuning());
    await asked;
  }, []);
  useEffect(() => {
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  if (error) return <Bad role="alert">{error}</Bad>;
  if (!set) return null;
  const titles = new Map(set.agents.map((a) => [a.name, a.title]));
  const work = new Map(lab?.agents.map((a) => [a.name, a]));
  const forAgent = (name: string | null): ReactNode =>
    lab?.suggestions
      // The lab may know an agent that this flow does not have. That proposal stays there.
      .filter((s) => s.agent === name)
      .map((s) => <Suggestion key={s.id} s={s} onDone={load} />);
  const save =
    (agent: string) =>
    async (t: AgentTuning): Promise<void> =>
      setSet(await saveTuning(agent, t));
  return (
    <section aria-labelledby="agents-h">
      <Text as="h2" $variant="h2" id="agents-h">
        The agents
      </Text>
      {lab && labLine(lab) && (
        <Text as="p" $variant="subtitle">
          {labLine(lab)}
        </Text>
      )}
      <Rows>
        <AgentRow
          title="All agents"
          about="what each of them gets"
          tuning={set.all}
          settings={false}
          onSave={save("*")}
        >
          {forAgent(null)}
        </AgentRow>
        {set.agents.map((a) => (
          <AgentRow
            key={a.name}
            title={a.title}
            about={about(a, titles)}
            tuning={a.set}
            settings={a.kind === "subagent"}
            onSave={save(a.name)}
          >
            {work.has(a.name) && <Work agent={work.get(a.name)!} />}
            {forAgent(a.name)}
          </AgentRow>
        ))}
      </Rows>
    </section>
  );
}
