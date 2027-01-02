export type Permissions<Resource extends string, Verbs extends ReadonlyArray<string>> = {
  readonly [Verb in Verbs[number]]: `${Resource}:${Verb}`;
};

// Names a module's permissions, as createCommands names its commands: each verb becomes "<resource>:<verb>".
export const createPermissions = <const Resource extends string, const Verbs extends ReadonlyArray<string>>(
  resource: Resource,
  verbs: Verbs
) => Object.fromEntries(verbs.map((verb) => [verb, `${resource}:${verb}`])) as Permissions<Resource, Verbs>;
