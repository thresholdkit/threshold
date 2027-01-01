import type { SecretStorage } from "./defineSecretStorage";
import type { SettingName } from "./settingNames";

// A place in a storage, and the `setting` it came from. The type is structural, so an object of this shape is accepted
// without `defineSecretLocation`. Only `defineSecretLocation` checks that `read` takes the place of the same storage;
// the place is not typed here.
export type SecretLocation = {
  readonly place: unknown;
  readonly read: () => Promise<{ value: string }>;
  readonly setting: SettingName;
  readonly storage: Pick<SecretStorage<unknown>, "isStatic" | "name">;
};

// The type of the place is checked against its storage here, so a storage of any place type fits in one list.
export const defineSecretLocation = <Place>({
  place,
  setting,
  storage
}: {
  place: Place;
  setting: SettingName;
  storage: SecretStorage<Place>;
}): SecretLocation => ({
  place,
  read: () => storage.read(place),
  setting,
  storage: { isStatic: storage.isStatic, name: storage.name }
});
