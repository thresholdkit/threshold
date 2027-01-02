import type { ReadonlyList } from "@thresholdkit/utilities";

import type { StructureGrant } from "../structure/structure";

import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

/** The key of what the result of a builder holds. It is not exported from the package. */
export const resultContent: unique symbol = Symbol("threshold.result");

/** What the builder of a grant returns. The content is reachable only with the key. */
export type BuilderResult<Content> = { readonly [resultContent]: Content };

export type AtLeastOne<Item> = readonly [Item, ...Item[]];

/** The grant that a result is built for. */
export type Origin = Readonly<{ grant: StructureGrant; key: string }>;

export const isResult = (value: unknown): value is BuilderResult<Origin> =>
  typeof value === "object" && value !== null && resultContent in value;

/** The rules that the builders of every kind share. `item` names what `any` and `all` combine. */
export const defineResultReading = <Content extends Origin>({ grant, item, key }: Origin & { item: string }) => {
  // Grants of one kind can share a type, so the grant of a result is also checked when it is read. The key is not
  // enough: another client can define it with other bounds or options.
  const isOwn = (value: unknown): value is BuilderResult<Content> =>
    isResult(value) && value[resultContent].key === key && value[resultContent].grant === grant;

  const refuseInvalid = () =>
    new ThresholdError({
      code: thresholdErrorCodes.invalidCondition,
      message: `The grant ${JSON.stringify(key)} needs a callback that returns what its builder built.`
    });

  // Only plain JavaScript gets to the refusal: the types let nothing else through.
  const readResult = (value: unknown): Content => {
    if (!isOwn(value)) {
      throw refuseInvalid();
    }

    return value[resultContent];
  };

  // An empty list must never pass: every option of an empty `all` is in any set, so it would be true for everyone.
  const readEach = <Item, Read>({ items, read }: { items: ReadonlyList<Item>; read: (item: Item) => Read }) => {
    if (items.length === 0) {
      throw new ThresholdError({
        code: thresholdErrorCodes.emptyCondition,
        message: `A condition on the grant ${JSON.stringify(key)} needs at least one ${item}, in every \`any\` and \`all\`.`
      });
    }

    return items.map(read);
  };

  const toResult = (content: Content): BuilderResult<Content> => ({ [resultContent]: content });

  return { isOwn, readEach, readResult, refuseInvalid, toResult };
};

export type ResultReading<Content extends Origin> = ReturnType<typeof defineResultReading<Content>>;
