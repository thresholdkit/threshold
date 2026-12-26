export type Commands<Prefix extends string, Names extends readonly string[]> = {
  readonly [Name in Names[number]]: `${Prefix}.${Name}`;
};

export const createCommands = <const Prefix extends string, const Names extends readonly string[]>(
  prefix: Prefix,
  names: Names
) => Object.fromEntries(names.map((name) => [name, `${prefix}.${name}`])) as Commands<Prefix, Names>;
