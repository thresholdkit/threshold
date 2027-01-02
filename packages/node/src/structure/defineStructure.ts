import type { Structure } from "./structure";

/** Checks a structure that is written by hand, and keeps its names, types and options literal. */
export const defineStructure = <const Given extends Structure>(structure: Given): Given => structure;
