import type { FileMap } from "./file-map.js";
import { mergeFileMaps } from "./file-map.js";
import { apiFiles } from "./api-files.js";
import { cliFiles } from "./cli-files.js";
import { coreFiles } from "./core-files.js";
import { rootFiles } from "./root-files.js";
import { schedulerFiles } from "./scheduler-files.js";
import { storeFiles } from "./store-files.js";

/** Fully-correct Atlas monorepo (~40 TypeScript sources + root config). */
export function correctMonorepo(): FileMap {
  return mergeFileMaps(
    rootFiles(),
    coreFiles(),
    storeFiles(),
    schedulerFiles(),
    apiFiles(),
    cliFiles(),
  );
}

export function countTsSources(files: FileMap): number {
  return Object.keys(files).filter((p) => p.endsWith(".ts")).length;
}
