import { readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";

/**
 * Two other apps on the same Mac know the same projects: Tasks holds their tasks, and AI
 * Session Lab shows the sessions of Claude Code in them. Our pages link to a project there.
 * An app that is not installed, or is too old to follow such a link, is left out, and on any
 * other system there are none. We only read the app's own description, and start nothing.
 */
export interface NeighbourApp {
  id: "tasks" | "sessions";
  name: string;
  /** The scheme of the app's links, such as `tasks-app://project/shop`. */
  scheme: string;
}

const APPS: (NeighbourApp & { file: string; bundle: string })[] = [
  {
    id: "tasks",
    name: "Tasks",
    scheme: "tasks-app",
    file: "Tasks.app",
    bundle: "io.github.slavo775.tasks",
  },
  {
    id: "sessions",
    name: "AI Session Lab",
    scheme: "ai-session-lab",
    file: "AI Session Lab.app",
    bundle: "io.github.slavo775.ai-session-lab",
  },
];

/** Since this version both apps can open a project by a link. */
const OLDEST = [0, 6];

function knowsProjects(plist: string, bundle: string): boolean {
  const value = (key: string): string =>
    new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1] ?? "";
  if (value("CFBundleIdentifier") !== bundle) return false;
  const [major = 0, minor = 0] = value("CFBundleShortVersionString").split(".").map(Number);
  return major > OLDEST[0] || (major === OLDEST[0] && minor >= OLDEST[1]);
}

const APP_FOLDERS =
  platform() === "darwin" ? ["/Applications", join(homedir(), "Applications")] : [];

export function neighbourApps(folders: string[] = APP_FOLDERS): NeighbourApp[] {
  return APPS.filter(({ file, bundle }) =>
    folders.some((folder) => {
      try {
        const plist = readFileSync(join(folder, file, "Contents", "Info.plist"), "utf-8");
        return knowsProjects(plist, bundle);
      } catch {
        return false;
      }
    }),
  ).map(({ id, name, scheme }) => ({ id, name, scheme }));
}

/**
 * A project's folder the way Claude Code writes it: `/code/shop` is `-code-shop`. Both apps find
 * the project by it, also when two projects have the same name.
 */
export function placeOf(projectDir: string): string {
  return projectDir.replace(/[^A-Za-z0-9]/g, "-");
}
