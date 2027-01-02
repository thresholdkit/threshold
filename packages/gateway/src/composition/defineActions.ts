import type { ActionDef } from "./defineAction";

type Commands = Readonly<Record<string, string>>;

// Keeps each action under the short name of its command and gives it the command's full name. Every command takes one
// action, and an action without a command is refused.
export const defineActions = <const Names extends Commands, Actions extends Record<keyof Names, ActionDef>>({
  actions,
  commands
}: {
  actions: Actions & Record<Exclude<keyof Actions, keyof Names>, never>;
  commands: Names;
}) => {
  const byKey: Readonly<Record<string, ActionDef>> = actions;

  return Object.fromEntries(Object.entries(commands).map(([key, name]) => [key, { ...byKey[key], name }])) as {
    readonly [Key in keyof Names]: Readonly<{ name: Names[Key] }> & Actions[Key];
  };
};
