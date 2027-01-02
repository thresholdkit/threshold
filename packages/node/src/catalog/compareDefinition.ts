import type { ReadonlyList } from "@thresholdkit/utilities";

import { type GrantType, grantTypes } from "@thresholdkit/domain";
import { match, P } from "ts-pattern";

import type { StructureGrant } from "../structure/structure";
import type { GrantDefinition } from "./grantDefinition";
import type { requestCatalog } from "./requestCatalog";

import { ThresholdError, thresholdErrorCodes } from "../client/thresholdError";

// The server has a grant of this name, of another type than the structure says.
const ofAnotherType = <const Type extends GrantType>(type: Type) => ({
  expected: { type },
  found: { type: P.not(type) }
});

const lostOptions = ({ expected, found }: { expected: ReadonlyList<string>; found: ReadonlyList<string> }) =>
  expected.flatMap((option) => (!found.includes(option) ? [JSON.stringify(option)] : []));

// What the server has for one grant of the structure, or a `ThresholdError` when the structure no longer holds for it.
export const compareDefinition = ({
  catalog: { grants, requestId, status },
  expected,
  key
}: {
  catalog: Awaited<ReturnType<typeof requestCatalog>>;
  expected: StructureGrant;
  key: string;
}): GrantDefinition => {
  const name = JSON.stringify(key);
  const failed = ({ code, message }: Pick<ThresholdError, "code" | "message">) =>
    new ThresholdError({ code, message, requestId, status });
  const changed = (message: string) => failed({ code: thresholdErrorCodes.grantChanged, message });

  const result = match({ expected, found: grants.get(key) })
    .returnType<GrantDefinition | ThresholdError>()
    .with({ found: undefined }, () =>
      failed({ code: thresholdErrorCodes.grantMissing, message: `The server has no grant ${name}.` })
    )
    .with({ found: null }, () => changed(`The grant ${name} is on the server in a form that this client cannot read.`))
    .with(
      ofAnotherType(grantTypes.boolean),
      ofAnotherType(grantTypes.enum),
      ofAnotherType(grantTypes.enumSet),
      ofAnotherType(grantTypes.number),
      ({ expected: { type }, found }) =>
        changed(`The grant ${name} is of the type ${found.type} on the server, not ${type}.`)
    )
    .with({ expected: { type: grantTypes.boolean }, found: P.select({ type: grantTypes.boolean }) }, (found) => ({
      ...found,
      key
    }))
    .with(
      {
        expected: { type: grantTypes.number, valueType: P.select("valueType") },
        found: P.select("found", { type: grantTypes.number })
      },
      ({ found, valueType }) =>
        found.valueType === valueType
          ? { ...found, key }
          : changed(`The grant ${name} has ${found.valueType} values on the server, not ${valueType}.`)
    )
    .with(
      { expected: { type: grantTypes.enum }, found: { type: grantTypes.enum } },
      { expected: { type: grantTypes.enumSet }, found: { type: grantTypes.enumSet } },
      ({ expected: { options }, found }) => {
        const lost = lostOptions({ expected: options, found: found.options });

        return lost.length === 0
          ? { ...found, key }
          : changed(`The grant ${name} lost options on the server: ${lost.join(", ")}.`);
      }
    )
    .exhaustive();

  if (result instanceof ThresholdError) {
    throw result;
  }

  return result;
};
