import type { CatalogOf, EntriesOf, GrantEntry, MigrationCatalog } from "./migrationCatalog";

import { type Change, changeContent, type GrantSteps, grantSteps, type RecordedOp } from "./grantSteps";

const runnerContent: unique symbol = Symbol("threshold.runner");

/** What the callback of a step gets: the changes that fit the catalog at that point. */
type StepBuilder<Entries extends GrantEntry> = Readonly<{ grants: GrantSteps<Entries> }>;

/** The steps so far, and the entries of the catalog that they lead to. */
export type MigrationSteps<Entries extends GrantEntry> = Readonly<{
  [runnerContent]: Readonly<{ entries?: (entries: Entries) => Entries; ops: ReadonlyArray<RecordedOp> }>;
  /** Adds one change. The next step sees the catalog with it. */
  step: <After extends GrantEntry>(
    change: (t: StepBuilder<Entries>) => Change<Entries, After>
  ) => MigrationSteps<After>;
}>;

/** What a migration gets: no steps yet, on the catalog that it starts from. */
export type MigrationRunner<Catalog extends MigrationCatalog> = MigrationSteps<EntriesOf<Catalog>>;

/** A migration file's default export. */
export type Migration<Before extends MigrationCatalog, After extends MigrationCatalog> = Readonly<{
  /** Runs the steps and returns their operations in order. Nothing is sent. */
  build: () => ReadonlyArray<RecordedOp>;
  // Only types: where the file starts from and where it leads to.
  catalogs?: Readonly<{ after: After; before: Before }>;
}>;

/** The catalog that a migration leads to, from which the next one starts. */
export type CatalogAfter<Given extends Migration<MigrationCatalog, MigrationCatalog>> = NonNullable<
  Given["catalogs"]
>["after"];

const startSteps = <Entries extends GrantEntry>(ops: ReadonlyArray<RecordedOp>): MigrationSteps<Entries> => ({
  [runnerContent]: { ops },
  step: (change) => startSteps([...ops, change({ grants: grantSteps })[changeContent].op])
});

/** Writes a migration as steps, each with one change. Annotate `t` with the catalog that the file starts from. */
export const defineMigration = <Before extends GrantEntry, After extends GrantEntry>(
  run: (t: MigrationSteps<Before>) => MigrationSteps<After>
): Migration<CatalogOf<Before>, CatalogOf<After>> => ({ build: () => run(startSteps([]))[runnerContent].ops });
