import type { Nullable } from "@thresholdkit/utilities";

import { type ArgDef, type ArgsDef, type CommandDef, defineCittyPlugin, parseArgs, type Resolvable } from "citty";

import { commandErrorCodes, type CommandFailure, failed } from "./commandFailure";

export const NAME = "threshold";
const HELP_FLAGS = ["--help", "-h"];

/** Stops a command before it runs: to fail with `failure`, or, without one, to show its help. */
export class CommandStopError extends Error {
  readonly command: CommandDef;
  readonly failure: Nullable<CommandFailure>;

  constructor({ command, failure }: Pick<CommandStopError, "command" | "failure">) {
    super("The command stopped before it ran.");
    this.name = "CommandStopError";
    this.command = command;
    this.failure = failure;
  }
}

// citty takes a value, a promise of it or a function that gives either.
const resolveValue = async <Value extends object>(value: Resolvable<Value>): Promise<Value> =>
  typeof value === "function" ? value() : value;

const camelCase = (name: string) => name.replaceAll(/-(?<letter>\w)/g, (_, letter: string) => letter.toUpperCase());

// citty ignores what a command does not declare, so a typo in an option such as --dry-run would run for real.
// No message repeats an argument, as any of them can be a key.
export const strictArguments = defineCittyPlugin({
  name: "strict-arguments",
  setup: async ({ cmd, rawArgs }) => {
    const { name: commandName } = await resolveValue(cmd.meta ?? {});
    const help = () => new CommandStopError({ command: cmd, failure: null });
    const refuse = ({ code, message }: { code: CommandFailure["code"]; message: string }) =>
      new CommandStopError({ command: cmd, failure: failed({ code, message }).failure });
    const unknownOption = () =>
      refuse({
        code: commandErrorCodes.unknownOption,
        message: `Unknown option. \`${NAME} --help\` shows what there is.`
      });

    // A group takes no options, so its first argument names its command.
    if (cmd.subCommands !== undefined) {
      const [word] = rawArgs;

      if (word === undefined || HELP_FLAGS.includes(word)) {
        throw help();
      }

      if (word.startsWith("-")) {
        throw unknownOption();
      }

      // An own key only: citty would take `toString` for a command.
      if (!Object.hasOwn(await resolveValue(cmd.subCommands), word)) {
        throw refuse({
          code: commandErrorCodes.unknownCommand,
          message: `Unknown command. \`${commandName} --help\` lists the commands.`
        });
      }

      return;
    }

    if (rawArgs.some((argument) => HELP_FLAGS.includes(argument))) {
      throw help();
    }

    const declared = Object.entries<ArgDef>(await resolveValue<ArgsDef>(cmd.args ?? {}));
    const options = declared.filter(([, { type }]) => type !== "positional");
    // Without the positionals, as citty puts them among the options: `new add_sso --name=x` would pass.
    const given = parseArgs(rawArgs, Object.fromEntries(options));
    const known = new Set(["_", ...options.flatMap(([name]) => [name, camelCase(name)])]);

    if (Object.keys(given).some((key) => !known.has(key))) {
      throw unknownOption();
    }

    // Every positional is required here: citty's own check would run before this plugin, with citty's message.
    const positionals = declared.flatMap(([name, { type }]) => (type === "positional" ? [name] : []));
    const takes = positionals.length === 0 ? "takes no arguments" : `takes one argument, <${positionals[0]}>`;
    const message = `\`${commandName}\` ${takes}.`;

    if (given._.length > positionals.length) {
      throw refuse({ code: commandErrorCodes.unknownArgument, message });
    }

    if (given._.length < positionals.length) {
      throw refuse({ code: commandErrorCodes.missingArgument, message });
    }
  }
});
