import { argumentName, type SettingName } from "@thresholdkit/settings";
import { type StringArgDef } from "citty";

// The settings as arguments of a command.
export const defineSettingArguments = (settings: ReadonlyArray<SettingName>): Record<string, StringArgDef> =>
  Object.fromEntries(
    settings.map((setting): [string, StringArgDef] => [
      argumentName(setting),
      { description: `Sets ${setting}`, type: "string" }
    ])
  );
