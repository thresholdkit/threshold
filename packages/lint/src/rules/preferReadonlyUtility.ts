import type { Nullable } from "@thresholdkit/utilities";

import { match, P } from "ts-pattern";
import { defineRule, type Context, type ESTree, type Fix, type Fixer, type SourceCode } from "vite-plus/lint/plugins";

type Node = ESTree.Node;
type Literal = ESTree.TSTypeLiteral;
type Member = ESTree.TSSignature;
type Comment = ReturnType<SourceCode["getCommentsInside"]>[number];

const PART_KINDS = { other: "other", plain: "plain", wrapped: "wrapped" } as const;

type LiteralPart = { kind: typeof PART_KINDS.plain | typeof PART_KINDS.wrapped; literal: Literal; node: Node };
type Part = LiteralPart | { kind: typeof PART_KINDS.other; node: Node };

type MemberText = { body: string; leading: Comment[]; member: Member; trailing: Comment[] };

const LIST_TYPE = "ReadonlyList";

const isReadonlyMember = (member: Member) =>
  (member.type === "TSPropertySignature" || member.type === "TSIndexSignature") && member.readonly === true;

// A literal of computed keys alone is a brand: inside `Readonly<>` TypeScript drops the type's name (TS4023).
const isBrand = ({ members }: Literal) => members.every((member) => "computed" in member && member.computed);

const readonlyWrapperArgument = (node: Node): Nullable<Literal> => {
  if (node.type !== "TSTypeReference" || node.typeName.type !== "Identifier" || node.typeName.name !== "Readonly") {
    return null;
  }
  const [argument, ...rest] = node.typeArguments?.params ?? [];

  return argument?.type === "TSTypeLiteral" && rest.length === 0 ? argument : null;
};

// A `Readonly` that the file declares or imports is not the built-in one.
const declaresReadonly = ({ scopeManager }: SourceCode) =>
  scopeManager.scopes.some((scope) => (scope.set.get("Readonly")?.defs.length ?? 0) > 0);

const toPart = ({ node, ownReadonly }: { node: Node; ownReadonly: boolean }): Part => {
  const wrapped = ownReadonly ? null : readonlyWrapperArgument(node);
  const literal = wrapped ?? (node.type === "TSTypeLiteral" ? node : null);

  return literal && !isBrand(literal)
    ? { kind: wrapped ? PART_KINDS.wrapped : PART_KINDS.plain, literal, node }
    : { kind: PART_KINDS.other, node };
};

const isLiteralPart = (part: Part): part is LiteralPart => part.kind !== PART_KINDS.other;

const flattenIntersection = (node: Node): Node[] =>
  node.type === "TSIntersectionType" ? node.types.flatMap(flattenIntersection) : [node];

const memberKey = ({ member, sourceCode }: { member: Member; sourceCode: SourceCode }) =>
  match(member)
    .returnType<Nullable<string>>()
    // `["a"]` and `a` name the same field.
    .with({ key: { type: "Literal", value: P.select() } }, (value) => String(value))
    .with({ computed: true, key: P.select() }, (key) => `[${sourceCode.getText(key)}]`)
    .with({ key: { name: P.select(P.string), type: "Identifier" } }, (name) => name)
    .otherwise(() => null);

const removeModifier = ({ fixer, member, sourceCode }: { fixer: Fixer; member: Member; sourceCode: SourceCode }) => {
  const [start] = member.range;
  const modifier = /^readonly\s*/.exec(sourceCode.text.slice(start))?.[0] ?? "";

  return fixer.removeRange([start, start + modifier.length]);
};

const memberTexts = ({ literal, sourceCode }: { literal: Literal; sourceCode: SourceCode }): MemberText[] => {
  const comments = sourceCode.getCommentsInside(literal);
  const { members } = literal;
  // A block comment with the next member after it on the same line belongs to that one.
  const trails = ({ comment, index }: { comment: Comment; index: number }) => {
    const member = members[index];
    const next = members[index + 1];

    return (
      member !== undefined &&
      comment.start >= member.end &&
      comment.loc.start.line === member.loc.end.line &&
      (comment.type === "Line" || next?.loc.start.line !== comment.loc.end.line)
    );
  };

  return members.map((member, index) => {
    const previous = members[index - 1];
    const next = members[index + 1];
    const leading = comments.filter(
      (comment) =>
        comment.end <= member.start &&
        comment.start >= (previous?.end ?? literal.start) &&
        !trails({ comment, index: index - 1 })
    );
    const trailing = comments.filter(
      (comment) => comment.end <= (next?.start ?? literal.end) && trails({ comment, index })
    );
    const text = sourceCode.getText(member).replace(/[;,]$/, "");
    const body = isReadonlyMember(member) ? text.replace(/^readonly\s*/, "") : text;

    return { body, leading, member, trailing };
  });
};

const renderLiteral = ({
  multiline,
  sourceCode,
  texts
}: {
  multiline: boolean;
  sourceCode: SourceCode;
  texts: MemberText[];
}) => {
  const lines = texts.map(({ body, leading, member, trailing }) => {
    const before = leading.map((comment) => {
      const ownLine = comment.type === "Line" || comment.loc.end.line < member.loc.start.line;

      return `${sourceCode.getText(comment)}${ownLine ? "\n" : " "}`;
    });
    const after = trailing.map((comment) => ` ${sourceCode.getText(comment)}`);

    return `${before.join("")}${body}${multiline ? ";" : ""}${after.join("")}`;
  });

  return multiline ? `{\n${lines.join("\n")}\n}` : `{ ${lines.join("; ")} }`;
};

const startsOnNewLine = ({ literal, sourceCode }: { literal: Literal; sourceCode: SourceCode }) =>
  /^\{[^\S\n]*\n/.test(sourceCode.getText(literal));

// The `&` of the new text would bind looser than what surrounds the replaced node.
const needsParentheses = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }) => {
  const binds = match(node.parent)
    .with(
      { type: P.union("TSArrayType", "TSTypeOperator", "TSOptionalType", "TSRestType", "TSIndexedAccessType") },
      () => true
    )
    .otherwise(() => false);

  return binds && !(sourceCode.getTokenBefore(node)?.value === "(" && sourceCode.getTokenAfter(node)?.value === ")");
};

// Source text of a member that stays as it is; the parentheses around it are not part of its node.
const keptText = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }) => {
  const text = sourceCode.getText(node);

  return match(node.type)
    .with("TSUnionType", "TSFunctionType", "TSConstructorType", "TSConditionalType", () => `(${text})`)
    .otherwise(() => text);
};

// The new text of a whole `&` chain (or lone literal), or null when a comment would be lost.
const renderGroups = ({
  parts,
  root,
  sourceCode
}: {
  parts: Part[];
  root: Node;
  sourceCode: SourceCode;
}): Nullable<string> => {
  const grouped: MemberText[] = [];
  const rest: string[] = [];
  const placed: { end: number; start: number }[] = [];
  let multiline = false;

  for (const part of parts) {
    const moves =
      isLiteralPart(part) && (part.kind === PART_KINDS.wrapped || part.literal.members.some(isReadonlyMember));

    if (!isLiteralPart(part) || !moves) {
      placed.push(part.node);
      rest.push(keptText({ node: part.node, sourceCode }));
      continue;
    }
    const texts = memberTexts({ literal: part.literal, sourceCode });
    const isGrouped = ({ member }: MemberText) => part.kind === PART_KINDS.wrapped || isReadonlyMember(member);
    const remaining = texts.filter((text) => !isGrouped(text));
    const expanded = startsOnNewLine({ literal: part.literal, sourceCode });

    placed.push(...texts.flatMap(({ leading, member, trailing }) => [member, ...leading, ...trailing]));
    grouped.push(...texts.filter(isGrouped));
    multiline ||= expanded;

    if (remaining.length > 0) {
      const lineComments = remaining.some(({ leading, trailing }) =>
        [...leading, ...trailing].some(({ type }) => type === "Line")
      );

      rest.push(renderLiteral({ multiline: expanded || lineComments, sourceCode, texts: remaining }));
    }
  }
  const lost = sourceCode
    .getCommentsInside(root)
    .some((comment) => !placed.some(({ end, start }) => comment.start >= start && comment.end <= end));

  if (lost) {
    return null;
  }
  multiline ||= grouped.some(({ leading, trailing }) => [...leading, ...trailing].some(({ type }) => type === "Line"));
  const terms = [`Readonly<${renderLiteral({ multiline, sourceCode, texts: grouped })}>`, ...rest];
  const text = terms.join(" & ");

  return terms.length > 1 && needsParentheses({ node: root, sourceCode }) ? `(${text})` : text;
};

// Merging or splitting is only safe while no key meets itself and no index signature changes company.
const canRegroup = ({ parts, sourceCode }: { parts: Part[]; sourceCode: SourceCode }) => {
  const literals = parts.filter(isLiteralPart);
  const sources = literals.filter(
    ({ kind, literal }) => kind === PART_KINDS.wrapped || literal.members.some(isReadonlyMember)
  );

  return sources.every((source) => {
    const { kind, literal } = source;
    const staying = kind === PART_KINDS.wrapped ? [] : literal.members.filter((member) => !isReadonlyMember(member));
    const moving = literal.members.filter((member) => !staying.includes(member));
    const elsewhere = [
      ...staying,
      ...literals.filter((other) => other !== source).flatMap((other) => other.literal.members)
    ];
    const taken = new Set(elsewhere.map((member) => memberKey({ member, sourceCode })));
    const collides = moving.some((member) => {
      const key = memberKey({ member, sourceCode });

      return key !== null && taken.has(key);
    });
    const hasIndex = literal.members.some((member) => member.type === "TSIndexSignature");

    return !collides && !(hasIndex && (staying.length > 0 || sources.length > 1));
  });
};

const checkParts = ({
  context,
  ownReadonly,
  parts,
  root
}: {
  context: Context;
  ownReadonly: boolean;
  parts: Part[];
  root: Node;
}) => {
  const { sourceCode } = context;
  const literals = parts.filter(isLiteralPart);
  const wrapped = literals.filter(({ kind }) => kind === PART_KINDS.wrapped);
  const movers = literals.filter(
    ({ kind, literal }) => kind === PART_KINDS.plain && literal.members.some(isReadonlyMember)
  );
  const redundant = wrapped.flatMap(({ literal }) => literal.members.filter(isReadonlyMember));
  const removals = ({ fixer, members }: { fixer: Fixer; members: Member[] }): Fix[] =>
    members.map((member) => removeModifier({ fixer, member, sourceCode }));

  if (movers.length === 0 && wrapped.length < 2) {
    if (redundant.length > 0) {
      context.report({
        fix: (fixer) => removals({ fixer, members: redundant }),
        messageId: "redundantReadonly",
        node: root
      });
    }

    return;
  }
  const [lone] = movers;

  // Wrapping in place leaves every comment and line where it is.
  if (parts.length === 1 && lone?.literal.members.every(isReadonlyMember)) {
    context.report({
      fix: ownReadonly
        ? undefined
        : (fixer) => [
            fixer.insertTextBefore(lone.literal, "Readonly<"),
            ...removals({ fixer, members: lone.literal.members }),
            fixer.insertTextAfter(lone.literal, ">")
          ],
      messageId: "wrapReadonly",
      node: root
    });

    return;
  }
  context.report({
    fix: (fixer) => {
      const safe = !ownReadonly && canRegroup({ parts, sourceCode });
      const text = safe ? renderGroups({ parts, root, sourceCode }) : null;

      return text === null ? null : fixer.replaceText(root, text);
    },
    messageId: "groupReadonly",
    node: root
  });
};

// Every `readonly X[]` written in a field's type; a nested literal's fields are visited on their own.
type ReadonlyArrays = (type: Node) => ESTree.TSTypeOperator[];

const readonlyArrays: ReadonlyArrays = (type) =>
  match(type)
    .returnType<ESTree.TSTypeOperator[]>()
    .with({ operator: "readonly", type: "TSTypeOperator", typeAnnotation: { type: "TSArrayType" } }, (operator) => [
      operator,
      ...readonlyArrays(operator.typeAnnotation)
    ])
    .with({ type: P.union("TSUnionType", "TSIntersectionType"), types: P.select() }, (types) =>
      types.flatMap(readonlyArrays)
    )
    .with(
      { type: "TSTypeReference", typeArguments: P.select() },
      (typeArguments) => typeArguments?.params.flatMap(readonlyArrays) ?? []
    )
    .with({ elementType: P.select(), type: P.union("TSArrayType", "TSNamedTupleMember") }, (elementType) =>
      readonlyArrays(elementType)
    )
    .with({ elementTypes: P.select(), type: "TSTupleType" }, (elementTypes) => elementTypes.flatMap(readonlyArrays))
    .with(
      { type: P.union("TSTypeOperator", "TSOptionalType", "TSRestType"), typeAnnotation: P.select() },
      (typeAnnotation) => readonlyArrays(typeAnnotation)
    )
    .with({ type: "TSConditionalType" }, (conditional) =>
      [conditional.checkType, conditional.extendsType, conditional.trueType, conditional.falseType].flatMap(
        readonlyArrays
      )
    )
    .otherwise(() => []);

const importsListType = ({ ast }: SourceCode) =>
  ast.body.some(
    (statement) =>
      statement.type === "ImportDeclaration" &&
      statement.specifiers.some(
        (specifier) =>
          specifier.type === "ImportSpecifier" &&
          specifier.local.name === LIST_TYPE &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === LIST_TYPE
      )
  );

const checkListField = ({ context, type }: { context: Context; type: Node }) => {
  const { sourceCode } = context;

  for (const operator of readonlyArrays(type)) {
    const array = operator.typeAnnotation;

    if (array.type !== "TSArrayType") {
      continue;
    }
    const { elementType } = array;
    const replaced: [number, number][] = [
      [operator.start, elementType.start],
      [elementType.end, operator.end]
    ];
    const losesComment = sourceCode
      .getCommentsInside(operator)
      .some(({ end, start }) => replaced.some(([from, to]) => start >= from && end <= to));

    context.report({
      fix:
        importsListType(sourceCode) && !losesComment
          ? (fixer) => [
              fixer.replaceTextRange([operator.start, elementType.start], `${LIST_TYPE}<`),
              fixer.replaceTextRange([elementType.end, operator.end], ">")
            ]
          : undefined,
      messageId: "readonlyList",
      node: operator
    });
  }
};

export const preferReadonlyUtility = defineRule({
  create(context) {
    const ownReadonly = declaresReadonly(context.sourceCode);

    return {
      TSIntersectionType(node) {
        // The outermost `&` handles the whole chain, parenthesised inner ones included.
        if (node.parent.type === "TSIntersectionType") {
          return;
        }
        const parts = flattenIntersection(node).map((member) => toPart({ node: member, ownReadonly }));

        checkParts({ context, ownReadonly, parts, root: node });
      },
      TSPropertySignature(node) {
        if (node.typeAnnotation) {
          checkListField({ context, type: node.typeAnnotation.typeAnnotation });
        }
      },
      TSTypeLiteral(node) {
        const { parent } = node;
        const wrapper =
          parent.type === "TSTypeParameterInstantiation" && readonlyWrapperArgument(parent.parent) === node
            ? parent.parent
            : null;

        // Members of an `&` chain are judged together.
        if ((wrapper ?? node).parent?.type === "TSIntersectionType" || (wrapper && ownReadonly)) {
          return;
        }
        const part = toPart({ node: wrapper ?? node, ownReadonly });

        if (isLiteralPart(part)) {
          checkParts({ context, ownReadonly, parts: [part], root: node });
        }
      }
    };
  },
  meta: {
    docs: {
      description: "Write read-only fields as `Readonly<{ ... }>` and `ReadonlyList<X>`, not `readonly` on each."
    },
    fixable: "code",
    messages: {
      groupReadonly:
        "Group the read-only fields in one `Readonly<{ ... }>` and `&` it with the rest, instead of `readonly` on each.",
      readonlyList: "Use `ReadonlyList<Item>` from `@thresholdkit/utilities` for a `readonly` array field.",
      redundantReadonly: "`Readonly<>` already makes these fields read-only: drop `readonly`.",
      wrapReadonly: "Every field is `readonly`: wrap the type in `Readonly<{ ... }>` instead."
    },
    schema: [],
    type: "suggestion"
  }
});
