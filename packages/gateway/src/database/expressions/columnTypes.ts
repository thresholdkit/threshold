import { expressionBuilder } from "kysely";

const builder = expressionBuilder<never>();

// When the transaction began.
export const now = builder.fn<Date>("now", []);

// The time of the call, which moves on while a transaction waits.
export const clockTimestamp = builder.fn<Date>("clock_timestamp", []);

export const randomUuid = builder.fn<string>("gen_random_uuid", []);
