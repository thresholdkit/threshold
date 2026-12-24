import { type Expression, expressionBuilder } from "kysely";

import { type createKeySubject, subjectPrefixes } from "../subject";

const expression = expressionBuilder<never>();

// The subject of the key that has this id: the counterpart of `keyIdOf`. The cast holds because `keys.id` is a uuid,
// which Postgres prints in the lowercase form that the subject pattern asks for.
export const keySubject = (id: Expression<string>) =>
  expression(expression.val<string>(subjectPrefixes.key), "||", expression.cast<string>(id, "text")).$castTo<
    ReturnType<typeof createKeySubject>
  >();
