import type { StructureGrant } from "../structure/structure";

import { type BuilderResult, defineResultReading, type Origin, type ResultReading } from "./builderResults";
import { type Condition, conditionContent, type Conditions, type Operator } from "./conditions";

type Grant<Definition> = Readonly<{ grant: Definition; key: string }>;

/** What the builder of a kind is put together from: the grant and the rules for its results. */
export type BuilderParts<Definition, Content extends Origin> = Grant<Definition> &
  ResultReading<Content> &
  Readonly<{
    /** The grant that a result is built for, which every result holds. */
    origin: Origin;
  }>;

type Built = Origin & Readonly<{ asked: unknown }>;

type Callback<Builder, Content> = (q: Builder) => BuilderResult<Content>;

type Definition<
  GrantDefinition extends StructureGrant,
  Content extends Built,
  Builder,
  Verb extends Operator
> = Readonly<{
  /** The method of the grant reference that takes the condition. */
  verb: Verb;
  /** What `any` and `all` of the builder combine, named when a list is empty. */
  item: string;
  builder: (parts: BuilderParts<GrantDefinition, Content>) => Builder;
}>;

/**
 * Puts together the conditions of one kind of grant. With `direct`, the method also takes an option without a
 * callback.
 */
export function defineConditions<
  GrantDefinition extends StructureGrant,
  Content extends Built,
  Builder,
  Verb extends Operator
>(
  definition: Definition<GrantDefinition, Content, Builder, Verb> &
    Readonly<{
      direct: (params: Grant<GrantDefinition> & { option: string }) => Content["asked"];
    }>
): (grant: Grant<GrantDefinition>) => Conditions<Verb, string | Callback<Builder, Content>>;
export function defineConditions<
  GrantDefinition extends StructureGrant,
  Content extends Built,
  Builder,
  Verb extends Operator
>(
  definition: Definition<GrantDefinition, Content, Builder, Verb>
): (grant: Grant<GrantDefinition>) => Conditions<Verb, Callback<Builder, Content>>;
export function defineConditions({
  builder,
  direct,
  item,
  verb
}: Definition<StructureGrant, Built, unknown, Operator> &
  Readonly<{
    direct?: (params: Grant<StructureGrant> & { option: string }) => unknown;
  }>) {
  return ({ grant, key }: Grant<StructureGrant>) => {
    const reading = defineResultReading<Built>({ grant, item, key });
    const q = builder({ ...reading, grant, key, origin: { grant, key } });

    const read = (choice: string | Callback<unknown, Built>) => {
      if (typeof choice === "function") {
        return reading.readResult(choice(q)).asked;
      }

      // Only plain JavaScript can leave the callback out where the types ask for one.
      if (!direct) {
        throw reading.refuseInvalid();
      }

      return direct({ grant, key, option: choice });
    };

    return {
      [verb]: (choice: string | Callback<unknown, Built>): Condition => ({
        [conditionContent]: { asked: read(choice), key, operator: verb }
      })
    };
  };
}
