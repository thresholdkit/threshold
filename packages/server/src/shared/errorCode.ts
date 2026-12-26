import { z } from "zod";

const coded = z.object({ code: z.string() });

// The code of an error of PostgreSQL or of the system, such as 28P01 or ECONNREFUSED.
export const errorCode = (error: unknown) => coded.safeParse(error).data?.code;
