import { describe, expect, it } from "vitest";

import {
  buildSanitizedCliEnv,
  CLI_ENV_AUTH_ALLOWLIST,
  CLI_ENV_SYSTEM_ALLOWLIST,
} from "./cli-env.js";

describe("buildSanitizedCliEnv", () => {
  it("copies only allowlisted system + auth keys from the parent env", () => {
    const env = buildSanitizedCliEnv({
      base: {
        PATH: "/usr/bin",
        HOME: "/home/agent",
        ANTHROPIC_API_KEY: "sk-ant-test",
        GITHUB_TOKEN: "ghp_should_not_leak",
        AWS_SECRET_ACCESS_KEY: "aws-should-not-leak",
        CI_JOB_TOKEN: "ci-should-not-leak",
        UNRELATED_SECRET: "nope",
      },
      omitAuthFromBase: false,
    });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.HOME).toBe("/home/agent");
    expect(env.ANTHROPIC_API_KEY).toBe("sk-ant-test");
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.CI_JOB_TOKEN).toBeUndefined();
    expect(env.UNRELATED_SECRET).toBeUndefined();
  });

  it("lets overrides win and can omit auth from the parent base", () => {
    const env = buildSanitizedCliEnv({
      base: {
        PATH: "/usr/bin",
        OPENAI_API_KEY: "from-parent",
        GITHUB_TOKEN: "leak",
      },
      omitAuthFromBase: true,
      overrides: {
        OPENAI_API_KEY: "from-override",
        CUSTOM_WORKSPACE_FLAG: "1",
      },
    });
    expect(env.OPENAI_API_KEY).toBe("from-override");
    expect(env.CUSTOM_WORKSPACE_FLAG).toBe("1");
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  it("exposes stable allowlists for documentation / audits", () => {
    expect(CLI_ENV_SYSTEM_ALLOWLIST).toContain("PATH");
    expect(CLI_ENV_AUTH_ALLOWLIST).toContain("ANTHROPIC_API_KEY");
    expect(CLI_ENV_AUTH_ALLOWLIST).not.toContain("GITHUB_TOKEN");
  });
});
