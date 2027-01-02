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

export const renderStructure = (value: Structure) =>
  `export const structure = ${printLayout(structure(value))} as const;\n`;
