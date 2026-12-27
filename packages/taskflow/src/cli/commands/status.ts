import type { MasterFile, TaskflowConfig, ParsedArgs } from "../../core/types.js";
import { jsonFileStorage } from "../../core/storage-port.js";
import { getWorkDir, resolveId } from "../../core/storage.js";
import { writeStatus } from "./status-write.js";

export function cmdStatus(config: TaskflowConfig, master: MasterFile, opts: ParsedArgs): void {
  const id = resolveId(master, opts.id as string);
  const { task, shard, shardFile } = jsonFileStorage.loadTaskById(config, master, id);
  const status = opts.status as string;

  if (!status) {
    console.error("--status is required");
    process.exit(1);
  }

  // A mistyped status would drop the task out of its flow without a word.
  try {
    writeStatus(task, status, (opts.by as string) || "manual");
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
  jsonFileStorage.saveShard(getWorkDir(config), shardFile, shard);

  console.log(JSON.stringify({ action: "status-updated", id, status }));
}
