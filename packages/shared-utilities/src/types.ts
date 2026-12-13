export type UnionOf<ObjectType extends object> = ObjectType[keyof ObjectType];

export type Nullable<ObjectType> = ObjectType | null;

export type SuccessOutput<Data> = { ok: true } & Data;

export type FailureOutput<Data = unknown> = { ok: false } & Data;
