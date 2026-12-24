import type { Kysely } from "kysely";

import { expectTypeOf } from "vite-plus/test";

import { prepared } from "./prepared";

type BoardsDb = { boards: { id: string; owner: string } };

declare const db: Kysely<BoardsDb>;

const query = db.selectFrom("boards").select(["id", "owner"]);

expectTypeOf(prepared(query)).toEqualTypeOf(query);
expectTypeOf(prepared(query).executeTakeFirstOrThrow()).resolves.toEqualTypeOf<{ id: string; owner: string }>();
