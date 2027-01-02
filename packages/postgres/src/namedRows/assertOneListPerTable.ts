// A policy is named after its list, so a second use of a list on a table would fail only in the migration.
export const assertOneListPerTable = (tables: Readonly<Record<string, ReadonlyArray<{ named: string }>>>) => {
  for (const [table, specs] of Object.entries(tables)) {
    const lists = specs.map(({ named }) => named);
    const repeated = lists.find((list, index) => lists.indexOf(list) !== index);

    if (repeated !== undefined) {
      throw new TypeError(`Table ${table} uses the list ${repeated} twice: a table takes one policy for each list`);
    }
  }
};
