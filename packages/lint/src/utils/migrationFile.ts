export const isMigrationFile = (filename: string): boolean =>
  /(?:^|\/)src\/migrations\//.test(filename.replaceAll("\\", "/"));
