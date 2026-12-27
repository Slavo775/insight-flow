import { execFileSync } from "node:child_process";

const fastest = (args, cwd) => {
  const times = [1, 2, 3, 4, 5].map(() => {
    const start = performance.now();
    execFileSync(process.execPath, args, { cwd, timeout: 5000, stdio: "ignore" });
    return performance.now() - start;
  });
  return Math.min(...times);
};

/**
 * How many milliseconds a command adds to the start of an empty Node program: the fastest
 * of five runs of each, so that neither a slow computer nor its other work decides.
 */
export const ownTime = (args, cwd) => Math.round(fastest(args, cwd) - fastest(["-e", "0"], cwd));
