import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noSchemaLiterals } from "./noSchemaLiterals";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const errors = [{ messageId: "useConstant" }];

ruleTester.run("no-schema-literals", noSchemaLiterals, {
  invalid: [
    { code: `db.withSchema("engine").selectFrom("plans");`, errors, name: "withSchema" },
    { code: `db.schema.createSchema("engine").execute();`, errors, name: "createSchema" },
    { code: `db.schema.dropSchema("engine").execute();`, errors, name: "dropSchema" },
    { code: "db.withSchema(`engine`);", errors, name: "template without expressions" }
  ],
  valid: [
    { code: `db.withSchema(ENGINE_SCHEMA).selectFrom("plans");`, name: "constant" },
    { code: `db.withSchema(\`\${ENGINE_SCHEMA}_copy\`);`, name: "template with an expression" },
    { code: `db.schema.createSchema(track.schema).execute();`, name: "property" },
    { code: `withSchema("engine");`, name: "function of its own" }
  ]
});
