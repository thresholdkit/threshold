import type { PoolConnection } from "@thresholdkit/postgres";

import { z } from "zod";

import { databaseUrlSchema, hostSchema, sslModeSchema } from "./databaseUrl";
import { type SecretLocation, defineSecretLocation } from "./defineSecretLocation";
import { environmentStorage, fileStorage } from "./secretStorages";
import { type SettingName, settingNames } from "./settingNames";
import { portSchema } from "./wholeNumber";

export type ConnectionParts = PoolConnection & { password: SecretLocation };

const secretIn = ({ setting, value }: { setting: SettingName; value: string }): SecretLocation =>
  defineSecretLocation({ place: value, setting, storage: environmentStorage });

const urlIn = (setting: SettingName) =>
  databaseUrlSchema.transform(({ password, ...address }): Partial<ConnectionParts> => ({
    ...address,
    ...(password !== undefined && { password: secretIn({ setting, value: password }) })
  }));

const userSchema = z.string().transform((user) => ({ user }));

const passwordIn = (setting: SettingName) =>
  z.string().transform((value) => ({ password: secretIn({ setting, value }) }));

const passwordFileIn = (setting: SettingName) =>
  z.string().transform((path) => ({ password: defineSecretLocation({ place: path, setting, storage: fileStorage }) }));

// The parts of the server's connection that each setting gives.
export const serverSchema = z
  .object({
    [settingNames.databaseUrl]: urlIn(settingNames.databaseUrl),
    [settingNames.databaseHost]: hostSchema.transform((host) => ({ host })),
    [settingNames.databasePort]: portSchema.transform((port) => ({ port })),
    [settingNames.databaseName]: z.string().transform((database) => ({ database })),
    [settingNames.databaseSslmode]: sslModeSchema.transform((ssl) => ({ ssl })),
    [settingNames.databaseUser]: userSchema,
    [settingNames.databasePassword]: passwordIn(settingNames.databasePassword),
    [settingNames.databasePasswordFile]: passwordFileIn(settingNames.databasePasswordFile)
  })
  .partial();

// The same for the maintenance connection, which is on the server's database unless its URL says otherwise.
export const maintenanceSchema = z
  .object({
    [settingNames.databaseMaintenanceUrl]: urlIn(settingNames.databaseMaintenanceUrl),
    [settingNames.databaseMaintenanceUser]: userSchema,
    [settingNames.databaseMaintenancePassword]: passwordIn(settingNames.databaseMaintenancePassword),
    [settingNames.databaseMaintenancePasswordFile]: passwordFileIn(settingNames.databaseMaintenancePasswordFile)
  })
  .partial();

export const connectionSettings = [
  ...serverSchema.keyof().options,
  ...maintenanceSchema.keyof().options
] satisfies readonly SettingName[];
