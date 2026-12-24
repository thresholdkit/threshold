import {
  allSet,
  appendedText,
  emptyText,
  keptOrEmptyText,
  keptOrUnnamedText,
  setSetting,
  unnamedText,
  valuesText
} from "./expressions/namedSettings";
import { type NamedRows, type NamedType, namedSetting } from "./namedRowPolicy";

// What a naming does with a list that it names, with another list of a named table, and with every other list.
export const namingStyles = {
  // A transaction that adds up.
  adding: { named: appendedText, sibling: keptOrEmptyText, unnamed: keptOrUnnamedText },
  // Nothing from before counts: a statement on its own, or a transaction that replaces.
  afresh: { named: valuesText, sibling: emptyText, unnamed: unnamedText },
  // Rows found by the statement itself come on top of what it already named, and leave the other tables alone.
  found: { named: appendedText, sibling: keptOrEmptyText, unnamed: null }
} as const;

export type NamingStyle = (typeof namingStyles)[keyof typeof namingStyles];

export type ListDefinition = NamedRows & { names: Readonly<Record<string, NamedType>> };

// Every list of each table that has one of its lists named. Postgres reads all the lists of a table, so the others
// of such a table must hold no value rather than be unnamed. A list that only written rows must match opens nothing.
const listsOfNamedTables = ({ named, tables }: { named: ReadonlyMap<string, unknown> } & Pick<NamedRows, "tables">) =>
  new Set(
    Object.values(tables).flatMap((policies) =>
      policies.some((policy) => named.has(policy.named)) ? policies.map((policy) => policy.named) : []
    )
  );

// The values of a list are one parameter, or the expression that collects them.
export const nameLists = ({
  definition: { names, schema, tables },
  named,
  style
}: {
  definition: ListDefinition;
  named: ReadonlyMap<string, unknown>;
  style: NamingStyle;
}) => {
  const siblings = listsOfNamedTables({ named, tables });
  const settings = Object.entries(names).flatMap(([list, type]) => {
    const setting = namedSetting({ named: list, schema });
    const text = { setting, type };

    if (named.has(list)) {
      return [setSetting({ setting, value: style.named({ ...text, values: named.get(list) }) })];
    }

    const rest = siblings.has(list) ? style.sibling : style.unnamed;

    return rest === null ? [] : [setSetting({ setting, value: rest(text) })];
  });

  return allSet(settings);
};
