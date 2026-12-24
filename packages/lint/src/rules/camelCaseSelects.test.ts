import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { camelCaseSelects } from "./camelCaseSelects";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

const aliasColumn = ({ column, alias }: { column: string; alias: string }) => ({
  data: { alias, column },
  messageId: "aliasColumn"
});
const camelCaseName = ({ name, alias }: { name: string; alias: string }) => ({
  data: { alias, name },
  messageId: "camelCaseName"
});
const roleId = aliasColumn({ alias: "roleId", column: "role_id" });

ruleTester.run("camel-case-selects", camelCaseSelects, {
  invalid: [
    {
      code: `db.selectFrom("keys").select("role_id as RoleId");`,
      errors: [camelCaseName({ alias: "roleId", name: "RoleId" })],
      name: "capitalized alias in the string"
    },
    {
      code: `db.selectFrom("keys").select((eb) => eb.ref("id").as("RoleId"));`,
      errors: [camelCaseName({ alias: "roleId", name: "RoleId" })],
      name: "capitalized alias of an expression"
    },
    {
      code: `db.selectFrom("keys").select((eb) => jsonBuildObject({ RoleId: eb.ref("id") }).as("role"));`,
      errors: [camelCaseName({ alias: "roleId", name: "RoleId" })],
      name: "capitalized JSON object key"
    },
    {
      code: `db.selectFrom("keys").select(["id as ROLE_ID", "ROLE_ID"]);`,
      errors: [
        camelCaseName({ alias: "roleId", name: "ROLE_ID" }),
        aliasColumn({ alias: "roleId", column: "ROLE_ID" })
      ],
      name: "upper case names"
    },
    { code: `db.selectFrom("keys").select("role_id");`, errors: [roleId], name: "string" },
    {
      code: `db.selectFrom("keys").select(["id", "keys.role_id", "last_four"]);`,
      errors: [
        aliasColumn({ alias: "roleId", column: "keys.role_id" }),
        aliasColumn({ alias: "lastFour", column: "last_four" })
      ],
      name: "array of strings"
    },
    { code: `db.insertInto("keys").values(key).returning("role_id");`, errors: [roleId], name: "returning" },
    {
      code: `db.selectNoFrom((eb) => eb.val(1).as("role_count"));`,
      errors: [camelCaseName({ alias: "roleCount", name: "role_count" })],
      name: "select without a table"
    },
    { code: `query.select((eb) => "role_id");`, errors: [roleId], name: "callback returning a string" },
    {
      code: `db.selectFrom("keys").select((eb) => eb.ref("id").as("key_id"));`,
      errors: [camelCaseName({ alias: "keyId", name: "key_id" })],
      name: "callback returning an aliased expression"
    },
    {
      code: `db.selectFrom("keys").select((eb) => { return ["role_id", eb.ref("id").as("key_id")]; });`,
      errors: [roleId, camelCaseName({ alias: "keyId", name: "key_id" })],
      name: "callback with a block returning an array"
    },
    {
      code: `db.selectFrom("keys").select("id as key_id");`,
      errors: [camelCaseName({ alias: "keyId", name: "key_id" })],
      name: "alias in the string"
    },
    {
      code: `db.selectFrom("keys").select((eb) => array(eb.selectFrom("roles").select((r) => jsonObjectFrom(r.selectFrom("scopes").select("scope_id")).as("scope"))).as("scopes"));`,
      errors: [aliasColumn({ alias: "scopeId", column: "scope_id" })],
      name: "JSON query in an array subquery"
    },
    {
      code: `db.selectFrom("keys").select(all ? ["role_id"] : ["scope_id"]);`,
      errors: [roleId, aliasColumn({ alias: "scopeId", column: "scope_id" })],
      name: "both branches of a conditional selection"
    },
    {
      code: `db.selectFrom("keys").select((eb) => all ? "role_id" : "id");`,
      errors: [roleId],
      name: "conditional return of a callback"
    },
    {
      code: `db.selectFrom("keys").select(["id", all ? "role_id" : "name"]);`,
      errors: [roleId],
      name: "conditional array entry"
    },
    {
      code: `db.selectFrom("keys").where("id", "=", (await db.selectFrom("roles").select("role_id").executeTakeFirstOrThrow()).role_id);`,
      errors: [roleId],
      name: "executed query in a filter"
    },
    {
      code: `db.with("moved", async () => { await db.selectFrom("roles").select("role_id").execute(); await db.selectFrom("roles").select("role_id").executeTakeFirst(); db.selectFrom("roles").select("role_id").stream(); });`,
      errors: [roleId, roleId, roleId],
      name: "executed queries in a common table expression callback"
    },
    {
      code: `db.selectFrom("keys").select((eb) => jsonArrayFrom(eb.selectFrom("roles").select("role_id")).as("roles"));`,
      errors: [roleId],
      name: "JSON array subquery"
    },
    {
      code: `db.selectFrom("keys").select((eb) => jsonObjectFrom(eb.selectFrom("roles").select("role_id")).as("role"));`,
      errors: [roleId],
      name: "JSON object subquery"
    },
    {
      code: `db.selectFrom("keys").select((eb) => jsonBuildObject({ scope_id: eb.ref("id"), "scope_kind": eb.ref("kind") }).as("scope"));`,
      errors: [
        camelCaseName({ alias: "scopeId", name: "scope_id" }),
        camelCaseName({ alias: "scopeKind", name: "scope_kind" })
      ],
      name: "JSON object keys"
    },
    {
      code: `const scope = (eb) => jsonBuildObject({ scope_id: eb.ref("id") });`,
      errors: [camelCaseName({ alias: "scopeId", name: "scope_id" })],
      name: "JSON object in an expression helper"
    },
    {
      code: `match(kind).with("role", () => db.selectFrom("keys").select("role_id"));`,
      errors: [roleId],
      name: "ts-pattern handler"
    },
    {
      code: `events.on("change", () => db.selectFrom("keys").select("role_id"));`,
      errors: [roleId],
      name: "event handler"
    },
    {
      code: `cache.set(id, db.selectFrom("keys").select("role_id"));`,
      errors: [roleId],
      name: "set of another object"
    }
  ],
  valid: [
    { code: `ui.select("Button"); db.selectFrom("keys").select("Keys.RoleId");`, name: "bare string with a capital" },
    {
      code: `db.selectFrom("keys").select((eb) => array(eb.selectFrom("roles").select("role_id")).as("ids"));`,
      name: "array subquery"
    },
    {
      code: `const roleIds = (eb) => array(eb.selectFrom("roles").select("role_id"));`,
      name: "array subquery in an expression helper"
    },
    {
      code: `db.selectFrom("keys").select(["id", "role_id as roleId", "keys.name"]).returning("key_hash as keyHash");`,
      name: "camelCase names"
    },
    {
      code: `db.with("moved", (qb) => qb.updateTable("keys").set(values).returning("role_id"));`,
      name: "common table expression"
    },
    {
      code: `db.withRecursive("tree", (qb) => qb.selectFrom("keys").select("role_id"));`,
      name: "recursive expression"
    },
    {
      code: `db.insertInto("keys").columns(["role_id"]).expression((eb) => eb.selectFrom("roles").select(["role_id", eb.val(1).as("scope_id")]));`,
      name: "insert from a select"
    },
    {
      code: `db.selectFrom("keys").where("id", "in", (eb) => eb.selectFrom("roles").select("role_id"));`,
      name: "where subquery"
    },
    {
      code: `db.selectFrom("keys").having((eb) => eb("id", "in", eb.selectFrom("roles").select("role_id")));`,
      name: "having subquery"
    },
    {
      code: `db.selectFrom("keys").innerJoin("roles", (join) => join.on("id", "in", (eb) => eb.selectFrom("roles").select("role_id")));`,
      name: "join condition"
    },
    {
      code: `const isBound = (eb) => eb("keys.id", "in", eb.selectFrom("roles").select((r) => r.ref("key_id").as("key_id")));`,
      name: "compared subquery in an expression helper"
    },
    { code: `db.selectFrom((eb) => eb.selectFrom("roles").select("role_id").as("r"));`, name: "derived table" },
    {
      code: `db.selectFrom("keys").leftJoin((eb) => eb.selectFrom("roles").select("role_id").as("r"), join);`,
      name: "join source"
    },
    {
      code: `db.updateTable("keys").from((eb) => eb.selectFrom("roles").select("role_id").as("r"));`,
      name: "update source"
    },
    {
      code: `db.updateTable("keys").set((eb) => ({ role_id: eb.selectFrom("roles").select("role_id") }));`,
      name: "assigned subquery"
    },
    {
      code: `db.selectFrom("keys").select((eb) => eb.exists(eb.selectFrom("roles").select("role_id")).as("bound"));`,
      name: "exists subquery"
    },
    {
      code: `db.selectFrom("keys").select((eb) => eb.selectFrom("roles").select("role_id").limit(1).as("role"));`,
      name: "scalar subquery"
    },
    { code: `db.selectFrom("keys").select("role_id");`, filename: "/repo/src/migrations/1.ts", name: "migration" },
    {
      code: `db.selectFrom("keys").select(column).select((eb) => eb.ref("id").as(alias));`,
      name: "names that are not literals"
    },
    { code: `P.select("role_id");`, name: "ts-pattern selection" },
    { code: `d3.select(".menu_item"); page.select("#role_id");`, name: "selectors of another library" }
  ]
});
