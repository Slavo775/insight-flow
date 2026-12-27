// Links to the same project in the other apps on this Mac: its tasks in Tasks, its sessions in
// AI Session Lab. The servers say which apps are here (core/neighbours.ts). Shared by the
// project dashboard and the hub.
import type { NeighbourApp } from "../../core/neighbours.js";

export type { NeighbourApp };

/** What a page opened on this computer can link to. Another device has none of these apps. */
export function appsHere(
  apps: NeighbourApp[] | undefined,
  host = location.hostname,
): NeighbourApp[] {
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) ? (apps ?? []) : [];
}

export const linkTo = (app: NeighbourApp, place: string): string =>
  `${app.scheme}://project/${encodeURIComponent(place)}`;

/** The words of such a link, by what the app has of the project. */
export const NEIGHBOUR_WORDS: Record<NeighbourApp["id"], { short: string; full: string }> = {
  tasks: { short: "Tasks", full: "Its tasks in Tasks" },
  sessions: { short: "Sessions", full: "Its sessions in AI Session Lab" },
};
