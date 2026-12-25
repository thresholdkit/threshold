export const MIN_KEY_LENGTH = 1;
export const MAX_KEY_LENGTH = 255;
export const MAX_MIGRATION_NAME_LENGTH = 255;
export const MIN_OP_ID = 1;
// Levels of objects and arrays in one op, the op itself being the first. Real definitions need a few; a body some
// thousands deep overflows the stack of code that copies it.
export const MAX_OP_DEPTH = 64;

// Plain `<` compares UTF-16 code units, so the order does not depend on locale.
export const compareMigrationNames = (left: { name: string }, right: { name: string }): number => {
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
};
