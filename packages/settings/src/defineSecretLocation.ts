import type { SecretRead, SecretStorage } from "./defineSecretStorage";
import type { SettingName } from "./settingNames";

// A place in a storage, and the `setting` it came from. The type is structural, so an object of this shape is accepted
// without `defineSecretLocation`, which alone ties `read` to its storage. The place is kept only inside `read`: a
// location that is printed shows no secret.
export type SecretLocation = {
  readonly read: () => Promise<SecretRead>;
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
  read: () => storage.read(place),
  setting,
  storage: { isStatic: storage.isStatic, name: storage.name }
});
