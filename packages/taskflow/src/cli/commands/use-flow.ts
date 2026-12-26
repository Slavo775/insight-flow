import type { ParsedArgs } from "../../core/types.js";
import { resolveProjectRoot } from "../../core/paths.js";
import { switchFlow } from "../../agents/switch-flow.js";

/**
 * `insight-flow use-flow <id>` — make this project work with a flow: install it, bind
 * new tasks to it and write its commands into CLAUDE.md / AGENTS.md. Run it again to
 * bring the installed files up to date.
 */
export function cmdUseFlow(opts: ParsedArgs): void {
  const id = (opts._?.[0] ?? opts.flow) as string | undefined;
  try {
    if (!id) throw new Error("Usage: insight-flow use-flow <flow-id> [--force] [--no-hooks]");
    const root = resolveProjectRoot();
    const result = switchFlow(id, root, {
      force: !!opts.force,
      hooks: opts["no-hooks"] ? false : undefined,
    });
    const files = result.reports
      .filter((r) => r.action !== "unchanged")
      .map((r) => ({ target: r.target, result: r.action }));
    console.log(
      JSON.stringify(
        { action: "use-flow", flow: id, files, removed: result.removed, kept: result.kept },
        null,
        2,
      ),
    );
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
