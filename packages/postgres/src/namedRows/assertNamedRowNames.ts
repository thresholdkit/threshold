// The start check compares names as Postgres prints them, and it prints a name of these characters without quotes.
const PLAIN_NAME = /^[a-z_][a-z0-9_]*$/;

export const assertNamedRowNames = (
  namesByKind: Readonly<Record<"columns" | "lists" | "tables", readonly string[]>>
) => {
  for (const [kind, names] of Object.entries(namesByKind)) {
    const refused = names.find((name) => !PLAIN_NAME.test(name));

    if (refused !== undefined) {
      throw new TypeError(
        `Named rows cannot use ${refused} among the ${kind}: use lower case letters, digits and _, not starting with a digit`
      );
    }
  }
};
