export type FlagSchema = {
  name: string;
  short?: string;
  type: "boolean" | "string";
  required?: boolean;
};

export type CommandSchema = {
  name: string;
  flags: FlagSchema[];
  args?: { name: string; required?: boolean }[];
};

export const ROOT_COMMANDS: CommandSchema[] = [
  {
    name: "build",
    flags: [
      { name: "target", short: "t", type: "string", required: true },
      { name: "verbose", short: "v", type: "boolean" },
    ],
    args: [{ name: "path", required: false }],
  },
  {
    name: "test",
    flags: [
      { name: "watch", short: "w", type: "boolean" },
      { name: "filter", short: "f", type: "string" },
    ],
  },
];
