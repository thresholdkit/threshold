export const MIN_KEY_LENGTH = 1;
export const MAX_KEY_LENGTH = 255;
export const MAX_MIGRATION_NAME_LENGTH = 255;
export const MIN_OP_ID = 1;

// Shared by the engine's begin check and the SDK. Plain `<` compares UTF-16 code units, so the order does not depend on locale.
export const compareMigrationNames = (left: { name: string }, right: { name: string }): number => {
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
};
