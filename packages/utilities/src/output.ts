import type { FailureOutput, SuccessOutput } from "./types";

export function ok(): { ok: true };
export function ok<Data extends object>(data: Data): SuccessOutput<Data>;

export function ok<Data extends object>(data?: Data): { ok: true } | SuccessOutput<Data> {
  return { ok: true, ...data };
}

export const nook = <Data extends object>(data: Data): FailureOutput<Data> => ({ ok: false, ...data });
