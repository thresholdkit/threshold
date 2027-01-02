export type UnionOf<ObjectType extends object> = ObjectType[keyof ObjectType];

export type Nullable<Value> = Value | null;

/** A list that its reader cannot change, named for use beside `Readonly`. */
export type ReadonlyList<Item> = readonly Item[];

export type SuccessOutput<Data = unknown> = { ok: true } & Data;

export type FailureOutput<Data = unknown> = { ok: false } & Data;
