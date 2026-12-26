import type { SettingName } from "./settingNames";

export const secretOrigins = { environment: "environment", file: "file" } as const;

// `setting` names where the secret came from, so that a later failure can say it.
export type SecretLocation =
  | { from: typeof secretOrigins.environment; setting: SettingName; value: string }
  | { from: typeof secretOrigins.file; path: string; setting: SettingName };
