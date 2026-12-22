import { z } from "zod";

// The same patterns as the subject checks in the database.
const keyId = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const userId = z.string().regex(/^[!-~]{1,59}$/);

export const subjectSchema = z.union([z.templateLiteral(["key:", keyId]), z.templateLiteral(["user:", userId])]);

export type Subject = z.output<typeof subjectSchema>;
