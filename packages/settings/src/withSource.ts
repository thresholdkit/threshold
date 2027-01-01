// A text about a value, with the name of the source that gave it, when the source has one.
export const withSource = ({ sourceName, text }: { sourceName: string | undefined; text: string }) =>
  sourceName === undefined ? text : `${text} (from ${sourceName})`;
