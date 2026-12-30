import type { FileMap } from "./file-map.js";

/** Root package metadata + TypeScript config for the Atlas monorepo. */
export function rootFiles(): FileMap {
  return {
    "package.json": `${JSON.stringify(
      {
        name: "atlas-job-platform",
        private: true,
        type: "module",
        description:
          "Multi-tenant job orchestration monorepo (core/store/scheduler/api/cli)",
      },
      null,
      2,
    )}\n`,
    "tsconfig.json": `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          allowImportingTsExtensions: true,
          lib: ["ES2022", "DOM"],
        },
        include: ["packages/**/*.ts"],
      },
      null,
      2,
    )}\n`,
  };
}
