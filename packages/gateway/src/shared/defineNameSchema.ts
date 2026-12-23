import { z } from "zod";

// No control or format character: Postgres refuses the null character, and others would be stored without being seen.
// No space at either end, where two names would look the same.
const NAME_PATTERN = /^(?!\s)[^\p{Cc}\p{Cf}]*(?<!\s)$/u;

// For a name that a person gives to something, up to the width of its column.
export const defineNameSchema = (maxLength: number) => z.string().min(1).max(maxLength).regex(NAME_PATTERN);
