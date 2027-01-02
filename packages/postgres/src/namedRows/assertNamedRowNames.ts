import { namedPolicyName } from "./expressions/namedRowPolicy";

// A name of these characters is printed as it is, or in quotes when it is a keyword. The start check handles both.
// The schema and a list also name a setting. Postgres compares those without case and refuses a `-` in them.
const PLAIN_NAME = /^[a-z_][a-z0-9_]*$/;

// Postgres cuts a longer name, so two names could become one. These characters take one byte each.
const LONGEST_NAME = 63;

// A list is also part of its policy's name.
const longestNames = {
  columns: LONGEST_NAME,
  lists: LONGEST_NAME - namedPolicyName({ named: "" }).length,
  schemas: LONGEST_NAME,
  tables: LONGEST_NAME
};

export const assertNamedRowNames = (
  namesByKind: Readonly<Record<keyof typeof longestNames, ReadonlyArray<string>>>
) => {
  for (const kind of ["schemas", "columns", "lists", "tables"] as const) {
    const names = namesByKind[kind];
    const refused = names.find((name) => !PLAIN_NAME.test(name));

    if (refused !== undefined) {
      throw new TypeError(
        `Named rows cannot use ${refused} among the ${kind}: use lower case letters, digits and _, not starting with a digit`
      );
    }

    const longest = longestNames[kind];
    const tooLong = names.find((name) => name.length > longest);

    if (tooLong !== undefined) {
      throw new TypeError(`Named rows cannot use ${tooLong} among the ${kind}: use at most ${longest} characters`);
    }
  }
};
