export const isMigrationFile = (filename: string): boolean =>
  /(?:^|\/)src\/(?:database\/)?migrations\//.test(filename.replaceAll("\\", "/"));
