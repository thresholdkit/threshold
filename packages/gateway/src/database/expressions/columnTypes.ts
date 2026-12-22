import { expressionBuilder } from "kysely";

const builder = expressionBuilder<never>();

export const now = builder.fn<Date>("now", []);

export const randomUuid = builder.fn<string>("gen_random_uuid", []);
