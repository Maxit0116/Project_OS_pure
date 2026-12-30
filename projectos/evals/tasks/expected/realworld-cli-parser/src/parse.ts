import { tokenize } from "./tokens.ts";
import { ROOT_COMMANDS, type CommandSchema } from "./schema.ts";

export type ParsedCommand = {
  command: string;
  flags: Record<string, string | boolean>;
  args: string[];
};

export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

export function parseArgv(
  argv: readonly string[],
  commands: readonly CommandSchema[] = ROOT_COMMANDS,
): ParsedCommand {
  if (argv.length === 0) throw new CliError("missing command");
  const [cmdName, ...rest] = argv;
  const schema = commands.find((c) => c.name === cmdName);
  if (!schema) throw new CliError(`unknown command: ${cmdName}`);

  const tokens = tokenize(rest);
  const flags: Record<string, string | boolean> = {};
  const args: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind === "arg") {
      args.push(tok.value);
      continue;
    }
    const flag =
      schema.flags.find((f) => f.name === tok.name) ??
      schema.flags.find((f) => f.short === tok.name);
    if (!flag) throw new CliError(`unknown flag: ${tok.name}`);
    if (flag.type === "boolean") {
      flags[flag.name] = true;
      continue;
    }
    const value =
      tok.value ??
      (tokens[i + 1]?.kind === "arg"
        ? (tokens[++i] as { value: string }).value
        : undefined);
    if (value === undefined) throw new CliError(`missing value for --${flag.name}`);
    flags[flag.name] = value;
  }
  for (const flag of schema.flags) {
    if (flag.required && flags[flag.name] === undefined) {
      throw new CliError(`missing required flag --${flag.name}`);
    }
  }
  return { command: schema.name, flags, args };
}
