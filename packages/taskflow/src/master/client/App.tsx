import { useEffect, useMemo, useState } from "react";
import styled from "styled-components";
import {
  Button,
  Header,
  ProjectCard,
  SearchInput,
  Section,
  SquareIconButton,
  type ProjectCardPill,
} from "../../dashboard/client/components/index.js";
import type { PublicProjectEntry } from "../types.js";
import {
  fetchNeighbours,
  fetchProjects,
  fetchVersion,
  refreshProjects,
  startProject,
  stopProject,
  type Neighbours,
} from "./api.js";
import { appsHere, linkTo, NEIGHBOUR_WORDS } from "../../dashboard/client/neighbours.js";
import { currentlyWorking, effectiveClaudeStatus, taskText } from "./status.js";
import {
  isMuted,
  loadNotifSettings,
  saveNotifSettings,
  toggleMuted,
  type NotifSettings,
} from "./notif.js";
import { AtWorkSection } from "./AtWorkSection.js";
import { SettingsMenu } from "./SettingsMenu.js";
import { NewProjectModal } from "./NewProjectModal.js";
import { Main, PANEL_GRADIENT } from "./layout.js";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CheckCircleIcon,
  MoonIcon,
  PlayIcon,
  PlusIcon,
  PowerOffIcon,
  RefreshIcon,
  ServerIcon,
  ShieldAlertIcon,
} from "../../dashboard/client/components/icons.js";

// ---- layout ---------------------------------------------------------------

const Root = styled.div`
  min-height: 100dvh;
`;

const SearchBox = styled.div`
  width: 288px;
  max-width: 100%;
`;

const HeroCard = styled.section`
  box-sizing: border-box;
  min-height: 118px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.xl};
  padding: ${(p) => p.theme.space["2xl"]};
  margin-bottom: ${(p) => p.theme.space["3xl"]};
  background: ${PANEL_GRADIENT};
`;

// N251 — informational update-available banner (option A: never executes an
// install; it points the user at `insight-flow update` / `/task-release-rollout`).
const UpdateBanner = styled.div`
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: ${(p) => p.theme.space.lg};
  border: 1px solid ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.lg};
  padding: ${(p) => p.theme.space.lg} ${(p) => p.theme.space.xl};
  margin-bottom: ${(p) => p.theme.space["2xl"]};
  background: ${(p) => p.theme.color.surface};
  font-size: 13px;
`;

const UpdateText = styled.span`
  flex: 1;
`;

const UpdateCmd = styled.code`
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 2px 6px;
  border-radius: ${(p) => p.theme.radius.sm};
  background: ${(p) => p.theme.color.border};
`;

const DismissBtn = styled.button`
  border: none;
  background: transparent;
  cursor: pointer;
  color: ${(p) => p.theme.color.textMuted};
  font-size: 16px;
  line-height: 1;
  padding: 0 4px;
`;

// The hero "Currently working on" label — its own style (the header keeps Eyebrow).
const HeroLabel = styled.p`
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  color: ${(p) => p.theme.color.textMuted};
  margin: 0;
`;

const HeroBody = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: ${(p) => p.theme.space["2xl"]};
  margin-top: ${(p) => p.theme.space.md};
  flex-wrap: wrap;
`;

const HeroName = styled.p`
  font-size: 18px;
  font-weight: 600;
  line-height: 28px;
  margin: 0;
`;

const HeroTask = styled.p`
  font-size: 14px;
  line-height: 20px;
  color: ${(p) => p.theme.color.textMuted};
  margin: 4px 0 0;
`;

const HeroEmpty = styled.p`
  font-size: 14px;
  line-height: 20px;
  color: ${(p) => p.theme.color.textMuted};
  margin: ${(p) => p.theme.space.md} 0 0;
`;

const Stack = styled.ul`
  display: flex;
  flex-direction: column;
  gap: ${(p) => p.theme.space.lg};
`;

const Empty = styled.p`
  border: 1px dashed ${(p) => p.theme.color.border};
  border-radius: ${(p) => p.theme.radius.lg};
  padding: ${(p) => p.theme.space["3xl"]};
  font-size: ${(p) => p.theme.font.size.md};
  color: ${(p) => p.theme.color.textMuted};
`;

// 28×28 rounded box behind the section-header icon (Lovable `size-7`): green for
// online, grey for offline.
const SectionIconBox = styled.span<{ $online: boolean }>`
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: ${(p) => p.theme.radius.xl};
  background: ${(p) => (p.$online ? "oklch(0.28 0.09 150)" : "oklch(0.26 0.02 260)")};
  color: ${(p) => (p.$online ? "oklch(0.95 0.15 155)" : "oklch(0.85 0.02 260)")};
`;

// Master button palette (Lovable): green CTAs + blue Open/notification.
const CTA_GREEN = "oklch(0.85 0.19 150)";
const CTA_TEXT = "oklch(0.15 0.02 260)";
const BLUE_BORDER = "oklch(0.6 0.14 240)";
const BLUE_FG = "oklch(0.95 0.14 240)";

// Shared metrics for every master button: 44px tall, 14px text, 8px radius.
const actionBase = `
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  text-decoration: none;
`;

// Blue "Open ↗" (online action; the notification bell shares this look).
const OpenLink = styled.a`
  ${actionBase}
  background: oklch(0.28 0.08 240);
  border: 1px solid ${BLUE_BORDER};
  color: ${BLUE_FG};
  &:hover {
    border-color: oklch(0.7 0.14 240);
  }
`;

// Green CTA fill (Start server / New project / Jump to task) — no contrasting border.
const greenCta = `
  ${actionBase}
  background: ${CTA_GREEN};
  border: 1px solid ${CTA_GREEN};
  color: ${CTA_TEXT};
`;

// The same project in another app, and the end of its server: there when needed, and quiet.
const quiet = `
  ${actionBase}
  background: transparent;
  border: 1px solid transparent;
`;

const AppLink = styled.a`
  ${quiet}
  color: ${(p) => p.theme.color.textMuted};
  &:hover {
    color: ${(p) => p.theme.color.text};
    border-color: ${(p) => p.theme.color.border};
  }
`;

const StopBtn = styled.button`
  ${quiet}
  cursor: pointer;
  color: ${(p) => p.theme.color.textMuted};
  &:hover {
    color: ${(p) => p.theme.color.red};
    border-color: ${(p) => p.theme.color.red};
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`;

const StartBtn = styled.button`
  ${greenCta}
  &:hover {
    opacity: 0.9;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`;

// Green anchor for the hero "Jump to task" CTA.
const GreenLink = styled.a`
  ${greenCta}
  &:hover {
    opacity: 0.9;
  }
`;

// The header "New project" button — green CTA on the shared Button.
const NewProjectBtn = styled(Button)`
  min-height: 44px;
  padding: 0 16px;
  gap: 8px;
  border-radius: 8px;
  font-size: 14px;
  background: ${CTA_GREEN};
  border: 1px solid ${CTA_GREEN};
  color: ${CTA_TEXT};
  &:hover {
    opacity: 0.9;
  }
`;

// N244 — link to the debug logs page (a full navigation; the master serves the
// same shell at /logs and main.tsx renders LogsPage there).
const LogsLink = styled.a`
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  padding: 0 14px;
  border-radius: 8px;
  font-size: 14px;
  text-decoration: none;
  color: ${(p) => p.theme.color.textMuted};
  border: 1px solid ${(p) => p.theme.color.border};
  background: ${(p) => p.theme.color.surface};
  &:hover {
    color: ${(p) => p.theme.color.text};
  }
`;

// ---- component ------------------------------------------------------------

function rowPill(p: PublicProjectEntry): ProjectCardPill {
  const s = effectiveClaudeStatus(p);
  if (s === "active") return { tone: "active", label: "Active", icon: <ActivityIcon size={14} /> };
  if (s === "permission-required")
    return {
      tone: "permission",
      label: "Permission required",
      icon: <ShieldAlertIcon size={14} />,
    };
  if (s === "awaiting-permission")
    return {
      tone: "awaiting-permission",
      label: "Awaiting permission",
      icon: <ShieldAlertIcon size={14} />,
    };
  if (s === "done") return { tone: "done", label: "Done", icon: <CheckCircleIcon size={14} /> };
  return { tone: "idle", label: "Idle", icon: <MoonIcon size={14} /> };
}

export function App() {
  const [projects, setProjects] = useState<PublicProjectEntry[]>([]);
  const [query, setQuery] = useState("");
  const [, setTick] = useState(0);
  const [newOpen, setNewOpen] = useState(false);
  const [starting, setStarting] = useState<Set<string>>(() => new Set());
  const [stopping, setStopping] = useState<Set<string>>(() => new Set());
  // The other apps on this Mac, and where each project is in them. Null until they answer.
  const [there, setThere] = useState<Neighbours | null>(null);
  const [settings, setSettings] = useState<NotifSettings>(() => loadNotifSettings());
  // N251 — the latest version to advertise, or null when up-to-date / dismissed.
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);

  const upsert = (p: PublicProjectEntry): void => {
    setProjects((prev) => {
      const idx = prev.findIndex((x) => x.id === p.id);
      if (idx < 0) return [...prev, p];
      const next = prev.slice();
      next[idx] = p;
      return next;
    });
    if (p.online) {
      setStarting((s) => {
        if (!s.has(p.id)) return s;
        const n = new Set(s);
        n.delete(p.id);
        return n;
      });
    }
  };

  // Initial load + on-demand refresh, then the live stream.
  useEffect(() => {
    let alive = true;
    fetchProjects()
      .then((list) => alive && setProjects(list))
      .catch(() => {});
    refreshProjects()
      .then((list) => alive && setProjects(list))
      .catch(() => {});

    fetchNeighbours()
      .then((n) => alive && setThere(n))
      .catch(() => {}); // the page is whole without them

    // N251 — advertise a newer published version once (respects the dismissed
    // version in localStorage so it doesn't nag on every reload).
    fetchVersion()
      .then((v) => {
        if (!alive || !v.updateAvailable || !v.latest) return;
        if (localStorage.getItem("tf-dismissed-update") === v.latest) return;
        setUpdateVersion(v.latest);
      })
      .catch(() => {});

    const es = new EventSource("/events");
    es.addEventListener("project-update", (e) => {
      try {
        upsert(JSON.parse((e as MessageEvent).data) as PublicProjectEntry);
      } catch {
        /* ignore malformed frame */
      }
    });

    // Re-render every 30s so stale (>60s) projects decay to neutral even when no
    // other update arrives (ported from overview.ts refreshStaleCards).
    const timer = setInterval(() => alive && setTick((t) => t + 1), 30000);

    return () => {
      alive = false;
      es.close();
      clearInterval(timer);
    };
  }, []);

  const onDismissUpdate = (): void => {
    if (updateVersion) {
      try {
        localStorage.setItem("tf-dismissed-update", updateVersion);
      } catch {
        /* private mode — just hide for this session */
      }
    }
    setUpdateVersion(null);
  };

  const onRefresh = (): void => {
    refreshProjects()
      .then(setProjects)
      .catch(() => {});
  };

  const onStart = (p: PublicProjectEntry): void => {
    setStarting((s) => new Set(s).add(p.id));
    setTimeout(() => {
      setStarting((s) => {
        if (!s.has(p.id)) return s;
        const n = new Set(s);
        n.delete(p.id);
        return n;
      });
    }, 20000);
    startProject(p.id)
      .then((d) => {
        if (d.url) {
          window.location.href = `/project/${encodeURIComponent(p.projectId)}/`;
        } else if (!d.starting) {
          setStarting((s) => {
            const n = new Set(s);
            n.delete(p.id);
            return n;
          });
        }
      })
      .catch(() =>
        setStarting((s) => {
          const n = new Set(s);
          n.delete(p.id);
          return n;
        }),
      );
  };

  const onStop = (p: PublicProjectEntry): void => {
    const done = (): void =>
      setStopping((s) => {
        const n = new Set(s);
        n.delete(p.id);
        return n;
      });
    setStopping((s) => new Set(s).add(p.id));
    stopProject(p.id)
      .then((d) => {
        if (d.error) window.alert(`${p.label}: ${d.error}`);
        return refreshProjects().then(setProjects);
      })
      .catch(() => {})
      .finally(done);
  };

  const onToggleMute = (id: string): void => {
    setSettings((prev) => {
      const next = toggleMuted(prev, id);
      saveNotifSettings(next);
      return next;
    });
  };

  const onSettingsChange = (next: NotifSettings): void => {
    saveNotifSettings(next);
    setSettings(next);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? projects.filter((p) => p.label.toLowerCase().includes(q)) : projects;
  }, [projects, query]);

  const online = filtered.filter((p) => p.online);
  const offline = filtered.filter((p) => !p.online);
  const current = currentlyWorking(projects);

  /** From a session to its project. A server that is off starts first. */
  const openProject = (projectId: string) => {
    const p = projects.find((x) => x.projectId === projectId);
    if (!p) return null;
    return p.online ? (
      <Button as="a" $variant="secondary" href={`/project/${encodeURIComponent(p.projectId)}/`}>
        Open the project
      </Button>
    ) : (
      <Button
        type="button"
        $variant="secondary"
        disabled={starting.has(p.id)}
        onClick={() => onStart(p)}
      >
        {starting.has(p.id) ? "Starting…" : "Open the project"}
      </Button>
    );
  };

  const renderRow = (p: PublicProjectEntry) => {
    const place = there?.places[p.id];
    const links = place
      ? appsHere(there.apps).map((app) => (
          <AppLink key={app.id} href={linkTo(app, place)} title={NEIGHBOUR_WORDS[app.id].full}>
            {NEIGHBOUR_WORDS[app.id].short}
          </AppLink>
        ))
      : null;
    const action = p.online ? (
      <>
        <StopBtn
          type="button"
          disabled={stopping.has(p.id)}
          aria-label={`Stop server for ${p.label}`}
          onClick={() => onStop(p)}
        >
          {stopping.has(p.id) ? "Stopping…" : "Stop"}
        </StopBtn>
        <OpenLink href={`/project/${encodeURIComponent(p.projectId)}/`}>
          Open <ArrowUpRightIcon size={14} />
        </OpenLink>
      </>
    ) : (
      <StartBtn
        type="button"
        disabled={starting.has(p.id)}
        aria-label={`Start server for ${p.label}`}
        onClick={() => onStart(p)}
      >
        <PlayIcon size={13} />
        {starting.has(p.id) ? "Starting…" : "Start server"}
      </StartBtn>
    );
    return (
      <ProjectCard
        key={p.id}
        label={p.label}
        pill={rowPill(p)}
        taskText={taskText(p)}
        muted={isMuted(settings, p.id)}
        onToggleMute={() => onToggleMute(p.id)}
        links={links}
        action={action}
      />
    );
  };

  return (
    <Root>
      <Header icon={<ServerIcon size={20} />} eyebrow="Insight Flow" title="Projects overview">
        <SearchBox>
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects…"
            aria-label="Search projects"
          />
        </SearchBox>
        <SquareIconButton
          type="button"
          aria-label="Refresh"
          title="Re-check which projects are running"
          onClick={onRefresh}
        >
          <RefreshIcon size={16} />
        </SquareIconButton>
        <LogsLink href="/logs" title="Debug logs">
          Logs
        </LogsLink>
        <SettingsMenu settings={settings} onChange={onSettingsChange} />
        <NewProjectBtn type="button" $variant="success" onClick={() => setNewOpen(true)}>
          <PlusIcon size={14} />
          New project
        </NewProjectBtn>
      </Header>

      <Main>
        {updateVersion && (
          <UpdateBanner role="status">
            <UpdateText>
              insight-flow <strong>{updateVersion}</strong> is available — run{" "}
              <UpdateCmd>insight-flow update</UpdateCmd> or{" "}
              <UpdateCmd>/task-release-rollout</UpdateCmd>
            </UpdateText>
            <DismissBtn type="button" aria-label="Dismiss update notice" onClick={onDismissUpdate}>
              ×
            </DismissBtn>
          </UpdateBanner>
        )}

        <AtWorkSection
          open={openProject}
          otherwise={
            <HeroCard aria-labelledby="hero-h">
              <HeroLabel id="hero-h">Currently working on</HeroLabel>
              {current ? (
                <HeroBody>
                  <div>
                    <HeroName>{current.label}</HeroName>
                    <HeroTask>{taskText(current)}</HeroTask>
                  </div>
                  <GreenLink href={`/project/${encodeURIComponent(current.projectId)}/`}>
                    {current.state.currentTaskId ? "Jump to task" : "Open project"}{" "}
                    <ArrowUpRightIcon size={14} />
                  </GreenLink>
                </HeroBody>
              ) : (
                <HeroEmpty>No project is currently active.</HeroEmpty>
              )}
            </HeroCard>
          }
        />

        <Section
          title="Online servers"
          count={online.length}
          icon={
            <SectionIconBox $online>
              <ServerIcon size={16} />
            </SectionIconBox>
          }
          titleVariant="heading"
        >
          {online.length ? (
            <Stack>{online.map(renderRow)}</Stack>
          ) : (
            <Empty>No servers are online right now.</Empty>
          )}
        </Section>

        <Section
          title="Offline servers"
          count={offline.length}
          icon={
            <SectionIconBox $online={false}>
              <PowerOffIcon size={16} />
            </SectionIconBox>
          }
          titleVariant="heading"
        >
          {offline.length ? (
            <Stack>{offline.map(renderRow)}</Stack>
          ) : (
            <Empty>All servers are online.</Empty>
          )}
        </Section>
      </Main>

      {newOpen ? <NewProjectModal onClose={() => setNewOpen(false)} /> : null}
    </Root>
  );
}
