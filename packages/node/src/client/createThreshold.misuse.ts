// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createThreshold } from "./createThreshold";

const connection = { host: "https://threshold.example.com", key: "key" };
const structure = { grants: { sso: { type: "boolean" } }, version: 1 } as const;
const th = createThreshold({ ...connection, structure });

export const unknownGrant = () =>
  // @ts-expect-error the structure has no grant of this name
  th.grant("unknown");

export const inheritedName = () =>
  // @ts-expect-error a member of every object is not a grant
  th.grant("constructor");

export const unknownType = () =>
  createThreshold({
    ...connection,
    structure: {
      grants: {
        // @ts-expect-error a grant is a boolean, a number, an enum or an enum set
        sso: { type: "text" }
      },
      version: 1
    }
  });

export const numberWithoutValueType = () =>
  createThreshold({
    ...connection,
    structure: {
      grants: {
        // @ts-expect-error a number says whether it is an integer or a decimal
        "history-days": { max: null, min: null, type: "number" }
      },
      version: 1
    }
  });

export const optionsOfBoolean = async () => {
  const definition = await th.grant("sso").definition();

  // @ts-expect-error the definition of a boolean has no options
  return definition.options;
};

export const withoutHost = () =>
  // @ts-expect-error a client needs the host of a server
  createThreshold({ key: connection.key, structure });

export const withoutKey = () =>
  // @ts-expect-error a client needs an API key
  createThreshold({ host: connection.host, structure });
