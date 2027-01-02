import type { Change } from "./grantSteps";
import type { GrantEntry } from "./migrationCatalog";

// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { defineMigration, type EmptyCatalog, type MigrationRunner } from "../migration";

type Start = Readonly<{
  grants: Readonly<{
    sso: Readonly<{ type: "boolean" }>;
    tier: Readonly<{ options: readonly ["standard"]; type: "enum" }>;
  }>;
}>;

declare const isLarge: boolean;
declare const text: string;

export const existingKey = () =>
  // @ts-expect-error the catalog has a grant of this name
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("sso", { type: "boolean" })));

export const keyOfEarlierStep = () =>
  defineMigration((t: MigrationRunner<EmptyCatalog>) =>
    t
      .step((t) => t.grants.create("seats", { type: "boolean" }))
      // @ts-expect-error the step before has created it
      .step((t) => t.grants.create("seats", { type: "boolean" }))
  );

export const unknownKey = () =>
  // @ts-expect-error the catalog has no grant of this name
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.rename("ssso", "single-sign-on")));

export const oldKey = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t
      .step((t) => t.grants.rename("sso", "single-sign-on"))
      // @ts-expect-error the step before has renamed it
      .step((t) => t.grants.rename("sso", "login"))
  );

export const laterKey = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t
      // @ts-expect-error only the next step creates it
      .step((t) => t.grants.rename("seats", "places"))
      .step((t) => t.grants.create("seats", { type: "boolean" }))
  );

export const renameToExistingKey = () =>
  // @ts-expect-error the catalog has a grant of this name
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.rename("sso", "tier")));

export const renameToSameKey = () =>
  // @ts-expect-error the catalog has a grant of this name
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.rename("sso", "sso")));

export const computedKey = () =>
  // @ts-expect-error a key is written out
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create(`seats-${text}`, { type: "boolean" })));

export const keyOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    // @ts-expect-error a key is one text, not one of two
    t.step((t) => t.grants.create(isLarge ? "seats" : "places", { type: "boolean" }))
  );

export const renameOneOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    // @ts-expect-error a key is one text, not one of two
    t.step((t) => t.grants.rename(isLarge ? "sso" : "tier", "login"))
  );

export const keyWithSpace = () =>
  // @ts-expect-error a key has no spaces
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("my seats", { type: "boolean" })));

export const branch = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error both branches of a step would have to lead to one catalog
      isLarge ? t.grants.create("seats", { type: "boolean" }) : t.grants.create("places", { type: "boolean" })
    )
  );

export const stepWithoutChange = () =>
  // @ts-expect-error a step returns its change
  defineMigration((t: MigrationRunner<Start>) => t.step(() => undefined));

declare const savedChange: Change<never, GrantEntry>;

export const changeOfEarlierStep = () =>
  defineMigration((t: MigrationRunner<EmptyCatalog>) =>
    t
      .step((t) => t.grants.create("seats", { type: "boolean" }))
      // @ts-expect-error the change was built for another catalog, not the one this step starts from
      .step(() => savedChange)
  );

declare const planNames: string[];

export const openOptions = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error the options are not all known when the code compiles
      t.grants.create("plan", { options: ["free", ...planNames], type: "enum" })
    )
  );

export const lostSteps = () =>
  // @ts-expect-error the steps are returned
  defineMigration((t: MigrationRunner<Start>) => {
    t.step((t) => t.grants.create("seats", { type: "boolean" }));
  });

export const unknownType = () =>
  // @ts-expect-error a grant is a boolean, a number, an enum or an enum set
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("seats", { type: "text" })));

export const numberWithoutValueType = () =>
  // @ts-expect-error a number says whether it is an integer or a decimal
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("seats", { type: "number" })));

export const boundOnBoolean = () =>
  // @ts-expect-error only a number has bounds
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("seats", { min: 1, type: "boolean" })));

export const misspelledBound = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    // @ts-expect-error there is no such setting
    t.step((t) => t.grants.create("seats", { maximum: 5, type: "number", valueType: "integer" }))
  );

export const withoutOptions = () =>
  // @ts-expect-error an enum has at least one option
  defineMigration((t: MigrationRunner<Start>) => t.step((t) => t.grants.create("plan", { options: [], type: "enum" })));

export const repeatedOption = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    // @ts-expect-error an option is listed once
    t.step((t) => t.grants.create("plan", { options: ["free", "pro", "free"], type: "enumSet" }))
  );

export const computedOption = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error an option is written out
      t.grants.create("plan", { options: [text], type: "enum" })
    )
  );

export const optionWithSpace = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    // @ts-expect-error an option has no spaces
    t.step((t) => t.grants.create("plan", { options: ["very large"], type: "enum" }))
  );

declare const isPaid: boolean;

export const optionOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error an option is one of several, so the option recorded is chosen at runtime
      t.grants.create("plan", { options: [isPaid ? "free" : "pro"], type: "enum" })
    )
  );

export const optionsOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error the options are one of several, so the options recorded are chosen at runtime
      t.grants.create("plan", { options: isPaid ? ["free"] : ["pro"], type: "enum" })
    )
  );

export const definitionOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error the definition is one of several, so the grant recorded is chosen at runtime
      t.grants.create("plan", isPaid ? { options: ["free"], type: "enum" } : { options: ["pro"], type: "enum" })
    )
  );

export const typeOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error the type is one of several, so the type recorded is chosen at runtime
      t.grants.create("plan", { options: ["free"], type: isPaid ? "enum" : "enumSet" })
    )
  );

export const valueTypeOfTwo = () =>
  defineMigration((t: MigrationRunner<Start>) =>
    t.step((t) =>
      // @ts-expect-error the value type is one of several, so the value type recorded is chosen at runtime
      t.grants.create("seats", { type: "number", valueType: isPaid ? "integer" : "decimal" })
    )
  );
