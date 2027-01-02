// `threshold migrate latest` against the instance served over a socket on PostgreSQL: what it applies, what a refusal
// leaves behind, and what it says when the answer of the server is lost.
import { accessPermissions } from "@thresholdkit/gateway";
import { runThreshold } from "@thresholdkit/node/testing";
import { bodyLimits } from "@thresholdkit/server";
import { once } from "node:events";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect } from "vite-plus/test";

import { itWithServer, type Served } from "./served.testUtils";

const FOLDER = "src/threshold/migrations";

// A project in a temporary folder cannot import the package, so a migration is written by hand.
const create = (key: string) => ({ definition: "grant", key, op: "create", spec: { type: "boolean" } });
const renameGrant = ({ from, to }: { from: string; to: string }) => ({ definition: "grant", from, op: "rename", to });
const migrationOf = (...ops: ReadonlyArray<object>) => `export default { build: () => (${JSON.stringify(ops)}) };\n`;

const FIRST = "1_first";
const SECOND = "2_second";
// Each file of the two-file case is this share of the limit: under it alone, over it together.
const SHARE_OF_LIMIT = 0.6;

// The second one depends on the first.
const twoFiles = {
  [FIRST]: migrationOf(create("sso")),
  [SECOND]: migrationOf(renameGrant({ from: "sso", to: "single-sign-on" }))
};

const startProject = (directory: string) => {
  const fileOf = (name: string) => join(directory, FOLDER, `${name}.ts`);

  return {
    move: async ({ from, to }: { from: string; to: string }) => rename(fileOf(from), fileOf(to)),
    remove: async (name: string) => rm(fileOf(name)),
    run: async ({ args = [], host, key }: { args?: ReadonlyArray<string>; host: string; key: string }) => {
      const out: string[] = [];
      const err: string[] = [];
      const exitCode = await runThreshold({
        args: ["migrate", "latest", ...args],
        directory,
        env: { THRESHOLD_HOST: host, THRESHOLD_KEY: key },
        write: ({ isError, line }) => (isError ? err : out).push(line)
      });

      return { err, exitCode, out };
    },
    write: async (files: Readonly<Record<string, string>>) => {
      await mkdir(join(directory, FOLDER), { recursive: true });
      await Promise.all(Object.entries(files).map(async ([name, content]) => writeFile(fileOf(name), content)));
    }
  };
};

type Project = ReturnType<typeof startProject>;

// Runs the command as a key that may read and migrate the catalog, and reads what the server then has.
const startMigrator = async ({ project, served: { api, host } }: { project: Project; served: Served }) => {
  const roleId = await api.createRole({
    // Not `migrator`, the name of a role that every instance has.
    name: "deployer",
    permissions: [accessPermissions.catalogRead, accessPermissions.catalogMigrate]
  });
  const { key } = await api.createKey(roleId);

  const read = async (path: string): Promise<unknown> => {
    const response = await api.send({ path });

    return response.json();
  };

  return {
    catalog: async () => read("/threshold/v1/catalog"),
    latest: async ({ args, through = host }: { args?: ReadonlyArray<string>; through?: string } = {}) =>
      project.run({ args, host: through, key }),
    ledger: async () => read("/threshold/v1/catalog/ledger")
  };
};

type Migrator = Awaited<ReturnType<typeof startMigrator>>;

const itWithProject = itWithServer.extend<{ project: Project; migrator: Migrator }>({
  migrator: async ({ project, served }, use) => {
    await use(await startMigrator({ project, served }));
  },
  project: async ({ onTestFinished }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "app-"));
    onTestFinished(async () => rm(directory, { force: true, recursive: true }));

    await use(startProject(directory));
  }
});

// The line of an apply that says a file is committed.
const DONE_MARKER = '"type":"done"';
// In the request of an execution, and not in that of the dry run before it, whose answer ends files with the same line.
const EXECUTION_MARKER = '"dryRun":false';
const DRY_RUN_MARKER = '"dryRun":true';

// What one connection of a proxy does to what passes. `sent` is what the client has sent on it up to now.
type Relay = Readonly<{
  // False drops the connection in place of passing on this part of the answer.
  passes: (answer: Readonly<{ data: Buffer; sent: string }>) => boolean;
  // What the server gets of this part of what the client sends.
  toServer: (request: Readonly<{ data: Buffer; sent: string }>) => Buffer | string;
}>;

// A way to the server that can meddle with each connection.
const startProxy = async ({ host, relayOf }: { host: string; relayOf: () => Relay }) => {
  const { hostname, port } = new URL(host);
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = connect(Number(port), hostname);
    const relay = relayOf();

    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
    }

    let sent = "";
    client.on("data", (data: Buffer) => {
      sent += data.toString();
      upstream.write(relay.toServer({ data, sent }));
    });
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
    upstream.on("data", (data: Buffer) => {
      if (relay.passes({ data, sent })) {
        client.write(data);
      } else {
        client.destroy();
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }

      server.close();
      await once(server, "close");
    }
  };
};

// Drops the connection in place of passing on the end of an execution, which is sent only after the commit.
const cuttingRelay = (): Relay => {
  // The end of what came before, one byte short of the marker, as a read can split it.
  let tail = Buffer.alloc(0);

  return {
    passes: ({ data, sent }) => {
      const seen = Buffer.concat([tail, data]);
      tail = seen.subarray(1 - DONE_MARKER.length);

      return !(sent.includes(EXECUTION_MARKER) && seen.includes(DONE_MARKER));
    },
    toServer: ({ data }) => data
  };
};

// Changes the key of the grant `sso` in the requests that carry the marker, and leaves its hash. The new key is as
// long as the old one, so the announced length of the body stays right.
const changingRelay = (marker: string) => (): Relay => ({
  passes: () => true,
  toServer: ({ data, sent }) => (sent.includes(marker) ? data.toString().replace('"key":"sso"', '"key":"ssx"') : data)
});

const appliedAs = (name: string, catalogVersion: number) => ({ catalogVersion, name });
const emptyCatalog = { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null };

describe("threshold migrate latest against a server", () => {
  itWithProject("applies the files in order, and then has nothing to do", async ({ migrator, project }) => {
    await project.write(twoFiles);

    expect(await migrator.latest()).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [
        "Applied 1_first: 1 step, catalog version 1.",
        "Applied 2_second: 1 step, catalog version 2.",
        "Applied 2 migrations. Run `threshold generate` to update the structure."
      ]
    });
    expect(await migrator.ledger()).toMatchObject([appliedAs(FIRST, 1), appliedAs(SECOND, 2)]);
    expect(await migrator.catalog()).toMatchObject({
      grants: { "single-sign-on": { type: "boolean" } },
      version: 2
    });
    expect(await migrator.latest()).toStrictEqual({
      err: [],
      exitCode: 0,
      out: ["Nothing to apply: 2 migrations are applied."]
    });
  });

  itWithProject("changes nothing in a dry run of two dependent files", async ({ migrator, project }) => {
    await project.write(twoFiles);

    expect(await migrator.latest({ args: ["--dry-run"] })).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [
        "Would apply 1_first: 1 step.",
        "Would apply 2_second: 1 step.",
        "Dry run: 2 migrations would apply. Nothing was changed."
      ]
    });
    expect(await migrator.ledger()).toStrictEqual([]);
    expect(await migrator.catalog()).toStrictEqual(emptyCatalog);
  });

  itWithProject("refuses a viewer key, and applies nothing", async ({ migrator, project, served }) => {
    await project.write(twoFiles);

    expect(await project.run({ host: served.host, key: served.viewerKey })).toStrictEqual({
      err: [expect.stringMatching(/^Failed \(forbidden\): 1_first: .+ Nothing was applied\./)],
      exitCode: 1,
      out: []
    });
    expect(await migrator.ledger()).toStrictEqual([]);
    expect(await migrator.catalog()).toStrictEqual(emptyCatalog);
  });

  itWithProject(
    "applies nothing when a later file cannot apply, and both files once it is corrected",
    async ({ migrator, project }) => {
      await project.write({ ...twoFiles, [SECOND]: migrationOf(create("audit"), create("sso")) });

      expect(await migrator.latest()).toStrictEqual({
        err: [expect.stringMatching(/^Failed \(already_exists\): 2_second, step 2: .+ Nothing was applied\./)],
        exitCode: 1,
        out: []
      });
      expect(await migrator.ledger()).toStrictEqual([]);
      expect(await migrator.catalog()).toStrictEqual(emptyCatalog);

      await project.write({ [SECOND]: migrationOf(create("audit")) });

      expect(await migrator.latest()).toMatchObject({ exitCode: 0 });
      expect(await migrator.ledger()).toMatchObject([appliedAs(FIRST, 1), appliedAs(SECOND, 2)]);
    }
  );

  itWithProject(
    "refuses two files that are each under the limit but together over it, and applies nothing",
    async ({ migrator, project }) => {
      const description = "a".repeat(Math.ceil(bodyLimits.apply * SHARE_OF_LIMIT));
      await project.write({
        [FIRST]: migrationOf({ ...create("sso"), description }),
        [SECOND]: migrationOf({ ...create("audit"), description })
      });

      expect(await migrator.latest()).toStrictEqual({
        err: [
          expect.stringMatching(
            /^Failed \(body_too_large\): The 2 pending migrations are together larger than the server takes in one request\. Nothing was applied\. Move the later files out of the folder, apply the rest, then put them back and run the command again\. Request id: .+\.$/
          )
        ],
        exitCode: 1,
        out: []
      });
      expect(await migrator.ledger()).toStrictEqual([]);
      expect(await migrator.catalog()).toStrictEqual(emptyCatalog);
    }
  );

  type Refusal = Readonly<{ line: string; name: string; spoil: (project: Project) => Promise<void> }>;

  const refusals = [
    {
      line: "Failed (checksum_mismatch): Changed after it was applied: 1_first. Restore the applied content, and write the change as a new migration.",
      name: "a changed file",
      spoil: async (project) => project.write({ [FIRST]: migrationOf(create("edited")) })
    },
    {
      line: "Failed (migration_missing): Applied on the server, but without a file here: 1_first. Restore each file under its name.",
      name: "a renamed file",
      spoil: async (project) => project.move({ from: FIRST, to: "9_renamed" })
    },
    {
      line: "Failed (out_of_order): Not applied, but named before the applied 2_second: 0_early. Create it again with a later name.",
      name: "a file named before an applied one",
      spoil: async (project) => project.write({ "0_early": migrationOf(create("early")) })
    }
  ] satisfies Refusal[];

  itWithProject.for<Refusal>(refusals)(
    "refuses $name, and applies nothing",
    async ({ line, spoil }, { migrator, project }) => {
      await project.write(twoFiles);
      await migrator.latest();
      // Pending and valid, so only the refusal keeps it from the server.
      await project.write({ "3_third": migrationOf(create("export")) });
      await spoil(project);

      expect(await migrator.latest()).toStrictEqual({ err: [line], exitCode: 1, out: [] });
      expect(await migrator.ledger()).toMatchObject([appliedAs(FIRST, 1), appliedAs(SECOND, 2)]);
    }
  );

  itWithProject.for([
    { args: [], ending: "Nothing was applied.", marker: DRY_RUN_MARKER, what: "the check before an apply" },
    { args: [], ending: "Not applied.", marker: EXECUTION_MARKER, what: "an execution" },
    { args: ["--dry-run"], ending: "Not applied.", marker: DRY_RUN_MARKER, what: "a dry run" }
  ])(
    "refuses a step that changed on the way of $what, and writes nothing",
    async ({ args, ending, marker }, { migrator, onTestFinished, project, served }) => {
      await project.write({ [FIRST]: migrationOf(create("audit"), create("sso")) });
      const proxy = await startProxy({ host: served.host, relayOf: changingRelay(marker) });
      onTestFinished(proxy.stop);

      expect(await migrator.latest({ args, through: proxy.host })).toStrictEqual({
        err: [
          expect.stringContaining(`Failed (step_mismatch): 1_first, step 2: Step 2 does not match its hash. ${ending}`)
        ],
        exitCode: 1,
        out: []
      });
      expect(await migrator.ledger()).toStrictEqual([]);
      expect(await migrator.catalog()).toStrictEqual(emptyCatalog);
    }
  );

  itWithProject(
    "says that the outcome is unknown when the answer is cut off after the commit",
    async ({ migrator, onTestFinished, project, served }) => {
      await project.write({ [FIRST]: twoFiles[FIRST] });
      const proxy = await startProxy({ host: served.host, relayOf: cuttingRelay });
      onTestFinished(proxy.stop);

      expect(await migrator.latest({ through: proxy.host })).toStrictEqual({
        err: [expect.stringMatching(/^Outcome unknown \(outcome_unknown\): whether 1_first is applied is not known\./)],
        exitCode: 1,
        out: []
      });
      expect(await migrator.ledger()).toMatchObject([appliedAs(FIRST, 1)]);
      expect(await migrator.latest()).toMatchObject({ out: ["Nothing to apply: 1 migration is applied."] });
    }
  );
});
