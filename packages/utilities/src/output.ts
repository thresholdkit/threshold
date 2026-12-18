import type { FailureOutput, SuccessOutput } from "./types";

export function ok(): SuccessOutput;
export function ok<Data extends object>(data: Data): SuccessOutput<Data>;

export function ok<Data extends object>(data?: Data): SuccessOutput | SuccessOutput<Data> {
  return { ok: true, ...data };
}

export const nook = <Data extends object>(data: Data): FailureOutput<Data> => ({ ok: false, ...data });
