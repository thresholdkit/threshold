export type UnionOf<ObjectType extends object> = ObjectType[keyof ObjectType];

export type Nullable<Value> = Value | null;

// Without data it stands for `{ ok: true }` alone.
export type SuccessOutput<Data = unknown> = { ok: true } & Data;

export type FailureOutput<Data = unknown> = { ok: false } & Data;
