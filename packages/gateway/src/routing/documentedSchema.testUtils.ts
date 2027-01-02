import { type UnionOf, unique } from "@thresholdkit/utilities";
import { z } from "zod";

// An API document shows what a request sends as the "input" side of a schema, and an answer as its "output" side.
export const schemaSides = { answer: "output", request: "input" } as const;

type Side = UnionOf<typeof schemaSides>;

type Example = { example: unknown; schema: z.core.$ZodType; side: Side };

const examplesOf = (schema: z.core.$ZodType): ReadonlyArray<unknown> => {
  const meta = z.globalRegistry.get(schema) ?? {};

  return [...(Array.isArray(meta.examples) ? meta.examples : []), ...("example" in meta ? [meta.example] : [])];
};

const ignore = () => {};

// Why a schema refuses an example. A request's example is parsed, and an answer's is encoded, which checks it as what
// comes out of the schema. Two cases cannot be checked and pass: an async step, since the check is synchronous, and
// in an answer a one-way transform, which cannot be run backwards.
const refusalsOf = ({ example, schema, side }: Example): ReadonlyArray<{ message: string; path: PropertyKey[] }> => {
  try {
    const run = schema._zod.run(
      { issues: [], value: example },
      { async: true, direction: side === schemaSides.request ? "forward" : "backward" }
    );

    // A sync parse would leave this promise to nobody, and its rejection would end the process.
    if (run instanceof Promise) {
      run.catch(ignore);

      return [];
    }

    const parsed = side === schemaSides.request ? z.safeParse(schema, example) : z.safeEncode(schema, example);

    return parsed.success ? [] : parsed.error.issues;
  } catch (error) {
    if (error instanceof z.core.$ZodEncodeError) {
      return [];
    }

    return [{ message: error instanceof Error ? error.message : String(error), path: [] }];
  }
};

// The names of the fields on the way to a place in a JSON Schema.
const fieldsOf = (path: ReadonlyArray<PropertyKey>) => path.filter((_, index) => path[index - 1] === "properties");

// What keeps a schema out of an API document, each as the end of a sentence: it has no JSON Schema form, or it refuses
// one of the examples that `.meta` gives it or a schema inside it.
export const documentedSchemaProblems = ({ schema, side }: { schema: z.core.$ZodType; side: Side }) => {
  const refused: string[] = [];

  try {
    z.toJSONSchema(schema, {
      io: side,
      // It visits every schema inside. The examples come from the registry: the document of a `stringbool` request
      // drops them.
      override: ({ path, zodSchema }) => {
        for (const example of examplesOf(zodSchema)) {
          for (const issue of refusalsOf({ example, schema: zodSchema, side })) {
            const field = [...fieldsOf(path), ...issue.path].map(String).join(".");
            const place = field ? ` at "${field}"` : "";

            refused.push(`with an example that its schema refuses${place}: ${issue.message}`);
          }
        }
      }
    });
  } catch (error) {
    return [`that JSON Schema cannot express: ${error instanceof Error ? error.message : String(error)}`];
  }

  return unique(refused);
};
