export type UnionOf<ObjectType extends object> = ObjectType[keyof ObjectType];

export type Nullable<Value> = Value | null;

export type SuccessOutput<Data> = { ok: true } & Data;

export type FailureOutput<Data = unknown> = { ok: false } & Data;
