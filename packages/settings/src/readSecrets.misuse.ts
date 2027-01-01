// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { defineSecretLocation } from "./defineSecretLocation";
import { readSecrets } from "./readSecrets";
import { valueStorage } from "./secretStorages";
import { settingNames } from "./settingNames";

const result = await readSecrets({
  locations: {
    [settingNames.databasePassword]: defineSecretLocation({
      place: "secret",
      setting: settingNames.databasePassword,
      storage: valueStorage
    })
  },
  onReadError: () => undefined
});

if (result.ok) {
  // @ts-expect-error a key that no location names is refused, so that `get` cannot fail at run time
  await result.secrets.get(settingNames.seedKeyHash);
}
