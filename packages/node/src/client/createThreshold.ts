import type { Structure } from "../structure/structure";

import { defineGrantReference, type GrantReference } from "./grantReference";
import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

// The names that the grants have at run time: a name written as a number, `{ 123: ... }`, is the text "123".
type GrantKey<Given extends Structure> = `${keyof Given["grants"] & (string | number)}`;

type NumberOf<Key extends string> = Key extends `${infer Name extends number}` ? Name : never;

type GrantOf<Given extends Structure, Key extends string> = Given["grants"][Extract<
  Key | NumberOf<Key>,
  keyof Given["grants"]
>];

export type Threshold<Given extends Structure> = Readonly<{
  grant: <Key extends GrantKey<Given>>(key: Key) => GrantReference<Key, GrantOf<Given, Key>>;
}>;

// The overload carries the type of the grant: TypeScript cannot follow a name from its text back to a number.
function findGrant<Given extends Structure, Key extends string>(params: {
  structure: Given;
  key: Key;
}): GrantOf<Given, Key> | undefined;
function findGrant({ structure: { grants }, key }: { structure: Structure; key: string }) {
  // Own keys only: a name such as `toString` is not a grant for being on every object.
  return Object.hasOwn(grants, key) ? grants[key] : undefined;
}

export const createThreshold = <const Given extends Structure>({
  structure
}: {
  structure: Given;
}): Threshold<Given> => ({
  grant: <Key extends GrantKey<Given>>(key: Key) => {
    const definition = findGrant({ key, structure });

    if (definition === undefined) {
      throw new ThresholdError({
        code: thresholdErrorCodes.unknownGrant,
        message: `The structure has no grant ${JSON.stringify(key)}.`
      });
    }

    return defineGrantReference({ definition, key });
  }
});
