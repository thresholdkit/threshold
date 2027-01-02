import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";

import { P, match } from "ts-pattern";

// The layout of the formatter, so that checking a rendered module changes nothing.
const PRINT_WIDTH = 120;
const INDENT_STEP = "  ";

const identifierPattern = /^[$_a-z][$\w]*$/i;
const prototypeKey = "__proto__";

export const layoutTypes = {
  list: "list",
  object: "object",
  text: "text"
} as const satisfies Record<string, string>;

type LayoutType = UnionOf<typeof layoutTypes>;

type LayoutOf<Type extends LayoutType, Content> = Readonly<{ type: Type }> & Readonly<Content>;

export type Layout =
  | LayoutOf<typeof layoutTypes.list, { items: ReadonlyList<Layout> }>
  | LayoutOf<
      typeof layoutTypes.object,
      { isExpanded: boolean; members: ReadonlyList<readonly [key: string, layout: Layout]> }
    >
  | LayoutOf<typeof layoutTypes.text, { text: string }>;

type Group = Readonly<{
  open: string;
  close: string;
  padding: string;
  isAlwaysExpanded: boolean;
  members: ReadonlyList<readonly [lead: string, layout: Layout]>;
}>;

const renderKey = (key: string) => {
  // Written as a plain key, `__proto__` sets the prototype of the object instead of adding a member.
  if (key === prototypeKey) {
    return `[${JSON.stringify(key)}]`;
  }

  return identifierPattern.test(key) ? key : JSON.stringify(key);
};

const toGroup = (layout: Exclude<Layout, { type: typeof layoutTypes.text }>) =>
  match(layout)
    .returnType<Group>()
    .with({ items: P.select(), type: layoutTypes.list }, (items) => ({
      close: "]",
      isAlwaysExpanded: false,
      members: items.map((item) => ["", item] as const),
      open: "[",
      padding: ""
    }))
    .with({ type: layoutTypes.object }, ({ isExpanded, members }) => ({
      close: "}",
      isAlwaysExpanded: isExpanded,
      members: members.map(([key, member]) => [`${renderKey(key)}: `, member] as const),
      open: "{",
      padding: " "
    }))
    .exhaustive();

// A member that is expanded expands every layout around it.
const isExpandedLayout = (layout: Layout): boolean => {
  if (layout.type === layoutTypes.text) {
    return false;
  }

  const { isAlwaysExpanded, members } = toGroup(layout);

  return members.length > 0 && (isAlwaysExpanded || members.some(([, member]) => isExpandedLayout(member)));
};

const printLine = (layout: Layout): string => {
  if (layout.type === layoutTypes.text) {
    return layout.text;
  }

  const { close, members, open, padding } = toGroup(layout);

  if (members.length === 0) {
    return `${open}${close}`;
  }

  const line = members.map(([lead, member]) => `${lead}${printLine(member)}`).join(", ");

  return `${open}${padding}${line}${padding}${close}`;
};

// `lead` is what stands before the layout on its first line, such as the name of a member.
const printAt = ({ indent, layout, lead }: { layout: Layout; indent: string; lead: string }): string => {
  if (layout.type === layoutTypes.text) {
    return layout.text;
  }

  const { close, members, open } = toGroup(layout);
  const line = printLine(layout);

  // Strictly below the width, which leaves room for the comma.
  const isFitting = !isExpandedLayout(layout) && indent.length + lead.length + line.length < PRINT_WIDTH;

  if (isFitting || members.length === 0) {
    return line;
  }

  const memberIndent = `${indent}${INDENT_STEP}`;
  const lines = members.map(
    ([memberLead, member]) =>
      `${memberIndent}${memberLead}${printAt({ indent: memberIndent, layout: member, lead: memberLead })}`
  );

  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
};

export const printLayout = (layout: Layout) => printAt({ indent: "", layout, lead: "" });
