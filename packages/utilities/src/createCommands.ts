export type Commands<Prefix extends string, Names extends ReadonlyArray<string>> = {
  readonly [Name in Names[number]]: `${Prefix}.${Name}`;
};

export const createCommands = <const Prefix extends string, const Names extends ReadonlyArray<string>>(
  prefix: Prefix,
  names: Names
) => Object.fromEntries(names.map((name) => [name, `${prefix}.${name}`])) as Commands<Prefix, Names>;
