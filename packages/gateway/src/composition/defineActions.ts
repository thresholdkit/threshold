import type { ActionDef } from "./defineAction";

type Commands = Readonly<Record<string, string>>;

// Puts each command's action under the command's full name. Every command takes one action, and an action without a
// command is refused.
export const defineActions = <const Names extends Commands, Actions extends Record<keyof Names, ActionDef>>({
  actions,
  commands
}: {
  actions: Actions & Record<Exclude<keyof Actions, keyof Names>, never>;
  commands: Names;
}) => {
  const byName: Readonly<Record<string, ActionDef>> = actions;

  return Object.fromEntries(Object.entries(commands).map(([name, command]) => [command, byName[name]])) as {
    readonly [Name in keyof Names as Names[Name]]: Actions[Name];
  };
};
