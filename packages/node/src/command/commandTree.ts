import type { ArgsDef, CommandDef } from "citty";

import { type FailureOutput, ok, type SuccessOutput } from "@thresholdkit/utilities";

import { commandErrorCodes, type CommandFailure, failed } from "./commandFailure";

type Result = SuccessOutput<{ line: string }> | FailureOutput<{ failure: CommandFailure }>;

type Command = Readonly<{
  description: string;
  /** The name of the one argument that the command takes. Without it, it takes none. */
  argument?: string;
  run: (given: { argument: string }) => Promise<Result>;
}>;

export type CommandGroup = Readonly<{
  commands: Readonly<Record<string, Command | CommandGroup>>;
  description: string;
}>;

type Named = Readonly<{ command: Command | CommandGroup; name: string }>;

const isOption = (argument: string) => argument.startsWith("-");

const describeArgument = ({ argument }: Command) =>
  argument === undefined ? "takes no arguments" : `takes one argument, <${argument}>`;

// The command that the arguments name, ready to run, or the one whose help to show. No argument is repeated in a
// failure, as any of them can be a key.
export const findCommand = ({
  args,
  isHelp,
  main,
  name
}: {
  args: ReadonlyArray<string>;
  isHelp: boolean;
  main: CommandGroup;
  name: string;
}) => {
  const words = args.filter((argument) => !isOption(argument));
  const path: [Named, ...Named[]] = [{ command: main, name }];
  let current: Command | CommandGroup = main;

  if (words.length < args.length) {
    return failed({
      code: commandErrorCodes.unknownOption,
      message: `Unknown option. \`${name} --help\` shows what there is.`
    });
  }

  while ("commands" in current) {
    const word = words.shift();

    if (word === undefined) {
      return ok({ path, run: null });
    }

    // An own property only: `toString` is not a command for being on every object.
    const next: Command | CommandGroup | undefined = Object.hasOwn(current.commands, word)
      ? current.commands[word]
      : undefined;

    if (next === undefined) {
      const known = path.map((step) => step.name).join(" ");

      return failed({
        code: commandErrorCodes.unknownCommand,
        message: `Unknown command. \`${known} --help\` lists the commands.`
      });
    }

    path.push({ command: next, name: word });
    current = next;
  }

  if (isHelp) {
    return ok({ path, run: null });
  }

  const command = current;
  const [argument, ...rest] = words;
  const wrong = { message: `\`${path.map((step) => step.name).join(" ")}\` ${describeArgument(command)}.` };

  if (command.argument !== undefined && argument === undefined) {
    return failed({ code: commandErrorCodes.missingArgument, ...wrong });
  }

  return rest.length > 0 || (command.argument === undefined && argument !== undefined)
    ? failed({ code: commandErrorCodes.unknownArgument, ...wrong })
    : ok({ path, run: async () => command.run({ argument: argument ?? "" }) });
};

const toDefinition = ({ command, name }: Named): CommandDef<ArgsDef> => ({
  args:
    "argument" in command && command.argument !== undefined
      ? { [command.argument]: { required: true, type: "positional" } }
      : {},
  meta: { description: command.description, name },
  ...("commands" in command && {
    subCommands: Object.fromEntries(
      Object.entries(command.commands).map(([key, value]) => [key, toDefinition({ command: value, name: key })])
    )
  })
});

// What citty renders the help from: the command, and the commands before it as its parent.
export const toUsage = (path: readonly [Named, ...Named[]]): [CommandDef<ArgsDef>, CommandDef<ArgsDef>?] => {
  const [last, ...parents] = path.toReversed();
  const command = toDefinition(last ?? path[0]);

  return parents.length === 0
    ? [command]
    : [
        command,
        {
          meta: {
            name: parents
              .toReversed()
              .map(({ name }) => name)
              .join(" ")
          }
        }
      ];
};
