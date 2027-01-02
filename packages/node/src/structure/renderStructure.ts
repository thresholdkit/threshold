import type { Nullable } from "@thresholdkit/utilities";

import { grantTypes } from "@thresholdkit/domain";

import type { Structure } from "./structure";

import { defineRendered } from "../rendering/defineRendered";
import { printLayout } from "../rendering/printLayout";

// Fields are rendered in the order given here, which is the sorted order that the linter asks of the module.
const literal = defineRendered({ text: (value: Nullable<string | number>) => JSON.stringify(value) });

const choice = defineRendered({ fields: { options: defineRendered({ items: literal }), type: literal } });

const grant = defineRendered({
  variants: {
    [grantTypes.boolean]: defineRendered({ fields: { type: literal } }),
    [grantTypes.enum]: choice,
    [grantTypes.enumSet]: choice,
    [grantTypes.number]: defineRendered({ fields: { max: literal, min: literal, type: literal, valueType: literal } })
  }
});

const structure = defineRendered({
  fields: { grants: defineRendered({ entries: grant, isExpanded: true }), version: literal },
  isExpanded: true
});

/** The object literal of a catalog, which a structure and the typing of pending migrations hold. */
export const renderCatalogLiteral = (value: Structure) => printLayout(structure(value));

export const renderStructure = (value: Structure) =>
  `export const structure = ${renderCatalogLiteral(value)} as const;\n`;
