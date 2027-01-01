// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { defineSecretLocation } from "./defineSecretLocation";
import { defineSecretStorage } from "./defineSecretStorage";
import { environmentStorage } from "./secretStorages";
import { settingNames } from "./settingNames";

const portStorage = defineSecretStorage({
  isStatic: true,
  name: "port",
  read: async (port: number) => ({ value: String(port) })
});

// @ts-expect-error a place of a string does not fit a storage that reads numbers
defineSecretLocation({ place: "5432", setting: settingNames.databasePassword, storage: portStorage });
// @ts-expect-error a place of a number does not fit a storage that reads strings
defineSecretLocation({ place: 5432, setting: settingNames.databasePassword, storage: environmentStorage });
// @ts-expect-error a setting must be one of the settings
defineSecretLocation({ place: "secret", setting: "NOT_A_SETTING", storage: environmentStorage });
// @ts-expect-error a storage says whether its value is static
defineSecretStorage({ name: "incomplete", read: async (place: string) => ({ value: place }) });
// @ts-expect-error a storage has a read that resolves a value
defineSecretStorage({ isStatic: true, name: "no-read", read: async (place: string) => place });
