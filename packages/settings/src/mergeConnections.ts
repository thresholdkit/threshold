import { type FailureOutput, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import type { ConfigProblem, DatabaseConfig, Origin } from "./readConfig";

import { type ConnectionParts, type maintenanceSchema, serverSchema } from "./connectionSettings";
import { DEFAULT_DATABASE_PORT } from "./databaseUrl";
import { type SettingName, settingNames } from "./settingNames";

// How the sources of the settings come to the two connections:
// - A source replaces only the values that it gives, and a URL gives those that it names. So a password goes with a new
//   host.
// - A new address of the server holds for the maintenance connection too, also over a DATABASE_MAINTENANCE_URL of a
//   weaker source.
// The README of the package states both.

type PartName = keyof ConnectionParts;

// The known parts of a connection.
type Known = { [Name in PartName]?: Origin & { value: ConnectionParts[Name] } };

// What the settings of one source say, by setting.
type Said = Partial<Record<SettingName, Partial<ConnectionParts>>>;

export type InvalidValue = ConfigProblem & { namesSslMode: boolean };

export type SourceConnections = {
  // The settings whose value cannot be read.
  invalid: ReadonlyArray<InvalidValue>;
  maintenance: Said;
  server: Said;
};

// `source` is the place of its source among the sources.
type SourcedProblem = ConfigProblem & { source: number };

type Connection = {
  config: DatabaseConfig;
  nameOrigin: Origin;
  origins: ReadonlyArray<Origin>;
  passwordOrigin: Origin;
};

const labels = {
  database: "the database",
  host: "the host",
  port: "the port",
  ssl: "the sslmode",
  user: "the user"
} as const satisfies Record<Exclude<PartName, "password">, string>;

// What a URL cannot be without. The other settings give one part each.
const URL_PARTS = ["host", "database", "user"] as const;

const partsOfSettings = {
  [settingNames.databaseHost]: ["host"],
  [settingNames.databaseMaintenancePassword]: ["password"],
  [settingNames.databaseMaintenancePasswordFile]: ["password"],
  [settingNames.databaseMaintenanceUrl]: URL_PARTS,
  [settingNames.databaseMaintenanceUser]: ["user"],
  [settingNames.databaseName]: ["database"],
  [settingNames.databasePassword]: ["password"],
  [settingNames.databasePasswordFile]: ["password"],
  [settingNames.databasePort]: ["port"],
  [settingNames.databaseSslmode]: ["ssl"],
  [settingNames.databaseUrl]: URL_PARTS,
  [settingNames.databaseUser]: ["user"]
} as const satisfies Record<
  keyof typeof serverSchema.shape | keyof typeof maintenanceSchema.shape,
  ReadonlyArray<PartName>
>;

const onePasswordOf = ({ others, url }: { others: ReadonlyArray<SettingName>; url: SettingName }): ConfigProblem => ({
  message: `set the password in exactly one of ${[url, ...others].join(", ")}`,
  setting: url
});

const onePassword = {
  maintenance: onePasswordOf({
    others: [settingNames.databaseMaintenancePassword, settingNames.databaseMaintenancePasswordFile],
    url: settingNames.databaseMaintenanceUrl
  }),
  server: onePasswordOf({
    others: [settingNames.databasePassword, settingNames.databasePasswordFile],
    url: settingNames.databaseUrl
  })
} as const;

const required = (setting: SettingName): ConfigProblem => ({ message: "is required", setting });

// One source has no order of its own, so a value that it gives twice must be the same both times. A password is given
// once, whatever it is.
const readSaid = ({
  password,
  said,
  source
}: {
  // The problem of a password that is given twice.
  password: ConfigProblem;
  said: Said;
  source: number;
}) => {
  const conflicts: { part: PartName; problem: ConfigProblem }[] = [];
  const known: Known = {};

  for (const [setting, parts] of Object.entries(said) as [SettingName, Partial<ConnectionParts>][]) {
    for (const [name, value] of Object.entries(parts) as [PartName, never][]) {
      const first = known[name];

      if (!first) {
        known[name] = { setting, source, value };
      } else if (name === "password") {
        conflicts.push({ part: name, problem: password });
      } else if (JSON.stringify(first.value) !== JSON.stringify(value)) {
        conflicts.push({
          part: name,
          problem: { message: `gives ${labels[name]}, and ${first.setting} gives another: use one`, setting }
        });
      }
    }
  }

  return { conflicts, known };
};

// Where the database is, without who logs in.
const addressOf = ({ database, host, port, ssl }: Known): Known => ({
  ...(database && { database }),
  ...(host && { host }),
  ...(port && { port }),
  ...(ssl && { ssl })
});

const readSources = (sources: ReadonlyArray<SourceConnections>) =>
  sources.map(({ invalid, maintenance, server }, source) => ({
    invalid,
    maintenance: readSaid({ password: onePassword.maintenance, said: maintenance, source }),
    server: readSaid({ password: onePassword.server, said: server, source })
  }));

// What the sources say about the two connections, the strongest first.
const toKnown = (read: ReturnType<typeof readSources>) => {
  let server: Known = {};
  let own: Known = {};

  for (const source of read.toReversed()) {
    server = { ...server, ...source.server.known };
    own = { ...own, ...addressOf(source.server.known), ...source.maintenance.known };
  }

  return { own, server };
};

// What stronger sources have to give, so that a wrong value counts as replaced. One that cannot be read and names an
// sslmode needs one from above too, or the connection could be made with less encryption than it asks for.
const replacingParts = ({ namesSslMode, setting }: InvalidValue): ReadonlyArray<PartName> => {
  const parts = partsOfSettings[setting as keyof typeof partsOfSettings];

  return namesSslMode ? [...parts, "ssl"] : parts;
};

// The values that are wrong. One that stronger sources replace is no problem.
export const connectionProblems = (sources: ReadonlyArray<SourceConnections>): ReadonlyArray<SourcedProblem> => {
  const read = readSources(sources);

  return read.flatMap(({ invalid, maintenance, server }, source) => {
    const stronger = toKnown(read.slice(0, source));
    const isReplaced = ({ known, parts }: { known: Known; parts: ReadonlyArray<PartName> }) =>
      parts.every((part) => known[part] !== undefined);
    const knownFor = (setting: string) => (setting in serverSchema.shape ? stronger.server : stronger.own);

    return [
      ...invalid.filter((problem) => !isReplaced({ known: knownFor(problem.setting), parts: replacingParts(problem) })),
      ...server.conflicts.flatMap(({ part, problem }) =>
        !isReplaced({ known: stronger.server, parts: [part] }) ? [problem] : []
      ),
      ...maintenance.conflicts.flatMap(({ part, problem }) =>
        !isReplaced({ known: stronger.own, parts: [part] }) ? [problem] : []
      )
    ].map((problem) => ({ ...problem, source }));
  });
};

const toConnection = (known: Known): Connection | undefined => {
  const { database, host, password, port, ssl, user } = known;

  return (
    database &&
    host &&
    password &&
    user && {
      config: {
        connection: {
          database: database.value,
          host: host.value,
          port: port?.value ?? DEFAULT_DATABASE_PORT,
          ssl: ssl?.value ?? false,
          user: user.value
        },
        password: password.value
      },
      nameOrigin: { setting: database.setting, source: database.source },
      origins: Object.values(known).map(({ setting, source }) => ({ setting, source })),
      passwordOrigin: { setting: password.setting, source: password.source }
    }
  );
};

const missingOfServer = ({ database, host, password, user }: Known): ConfigProblem[] => [
  ...(host || database || user
    ? [
        ...(host ? [] : [required(settingNames.databaseHost)]),
        ...(database ? [] : [required(settingNames.databaseName)]),
        ...(user ? [] : [required(settingNames.databaseUser)])
      ]
    : [required(settingNames.databaseUrl)]),
  ...(password ? [] : [onePassword.server])
];

// Its address is the server's, unless it has one of its own.
const missingOfMaintenance = ({ password, user }: Known): ConfigProblem[] => [
  ...(user ? [] : [required(settingNames.databaseMaintenanceUser)]),
  ...(password ? [] : [onePassword.maintenance])
];

// Both connections from every source, the strongest first, or what is missing. `connectionProblems` comes first.
export const mergeConnections = (
  sources: ReadonlyArray<SourceConnections>
):
  | FailureOutput<{ problems: ReadonlyArray<ConfigProblem> }>
  | SuccessOutput<{ database: Connection; maintenance: Connection }> => {
  const { own, server } = toKnown(readSources(sources));
  const hasOwnLogin = Boolean(own.user ?? own.password);
  const database = toConnection(server);
  const maintenance = hasOwnLogin ? toConnection(own) : database;

  return database && maintenance
    ? ok({ database, maintenance })
    : nook({ problems: [...missingOfServer(server), ...(hasOwnLogin ? missingOfMaintenance(own) : [])] });
};
