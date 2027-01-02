import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { type FieldPath, refusedFields } from "./inputRefusal";

// Where each refused field is, and never what it held. An unknown field is named by its own path.
const fieldsOf = ({ issues }: z.core.$ZodError): ReadonlyArray<FieldPath> =>
  issues.flatMap((issue) => {
    const path = issue.path.map((part) => (typeof part === "number" ? part : String(part)));

    return issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...path, key]) : [path];
  });

export const checked = async <Schema extends z.core.$ZodType>({
  schema,
  value
}: {
  schema: Schema;
  value: unknown;
}) => {
  const parsed = await z.safeParseAsync(schema, value);

  return parsed.success ? ok({ value: parsed.data }) : refusedFields(fieldsOf(parsed.error));
};

// A name once is its value, and a repeated one is all of them, so a schema for one value refuses it.
export const toQuery = (queries: Readonly<Record<string, ReadonlyArray<string> | undefined>>) =>
  Object.fromEntries(
    Object.entries(queries).map(([name, values]) => [name, values?.length === 1 ? values[0] : values])
  );
