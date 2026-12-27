import { P, isMatching } from "ts-pattern";
import { z } from "zod";

// The same patterns as the subject checks in the database.
const keyId = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const userId = z.string().regex(/^[!-~]{1,59}$/);

export const subjectPrefixes = { key: "key:", user: "user:" } as const;

export const subjectSchema = z
  .union([z.templateLiteral([subjectPrefixes.key, keyId]), z.templateLiteral([subjectPrefixes.user, userId])])
  .meta({ id: "Subject" });

export type Subject = z.output<typeof subjectSchema>;

export const createKeySubject = (id: string): `${typeof subjectPrefixes.key}${string}` => `${subjectPrefixes.key}${id}`;

export const createUserSubject = (id: string): `${typeof subjectPrefixes.user}${string}` =>
  `${subjectPrefixes.user}${id}`;

// What an API document shows as a subject. No key has this id.
export const EXAMPLE_SUBJECT = createKeySubject("00000000-0000-0000-0000-000000000000");

// They tell the two kinds of subject apart, by the prefix alone: `subjectSchema` is what validates one.
export const isKeySubject = isMatching(P.string.startsWith(subjectPrefixes.key));

export const isUserSubject = isMatching(P.string.startsWith(subjectPrefixes.user));

export const keyIdFrom = (subject: ReturnType<typeof createKeySubject>) => subject.slice(subjectPrefixes.key.length);
