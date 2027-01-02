export const countOf = ({ count, noun }: { count: number; noun: string }) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;
