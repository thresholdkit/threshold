// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { ok } from "@thresholdkit/utilities";

import { defineSecretLocation } from "./defineSecretLocation";
import { defineSecretStorage } from "./defineSecretStorage";
import { valueStorage } from "./secretStorages";
import { settingNames } from "./settingNames";

const portStorage = defineSecretStorage({
  isStatic: true,
  name: "port",
  read: async (port: number) => ok({ value: String(port) })
});

// @ts-expect-error a place of a string does not fit a storage that reads numbers
defineSecretLocation({ place: "5432", setting: settingNames.databasePassword, storage: portStorage });
// @ts-expect-error a place of a number does not fit a storage that reads strings
defineSecretLocation({ place: 5432, setting: settingNames.databasePassword, storage: valueStorage });
// @ts-expect-error a setting must be one of the settings
defineSecretLocation({ place: "secret", setting: "NOT_A_SETTING", storage: valueStorage });
// @ts-expect-error a storage says whether its value is static
defineSecretStorage({ name: "incomplete", read: async (place: string) => ok({ value: place }) });
// @ts-expect-error a read returns a result made with ok() or nook(), not a bare string
defineSecretStorage({ isStatic: true, name: "bare-string", read: async (place: string) => place });
// @ts-expect-error a read returns a result made with ok() or nook(), not a bare object
defineSecretStorage({ isStatic: true, name: "bare-object", read: async (place: string) => ({ value: place }) });
