import type { Refused } from "@thresholdkit/utilities";

type FieldsOf<Member> = Extract<keyof Member, string>;

type NonStringFieldOf<Member> = {
  [Field in FieldsOf<Member>]: Member[Field] extends string ? never : Field;
}[FieldsOf<Member>];

// Never when one member is separated by exactly its own fields; otherwise the reason it is not.
type MemberRefusal<Member, SeparatingField extends string> = [FieldsOf<Member>] extends [never]
  ? Refused<"the schema has no field to separate tenants by">
  : [Exclude<FieldsOf<Member>, SeparatingField>] extends [never]
    ? [Exclude<SeparatingField, FieldsOf<Member>>] extends [never]
      ? Member extends Readonly<Record<SeparatingField, string>>
        ? never
        : Refused<`the schema field ${NonStringFieldOf<Member>} must be a required string to separate tenants`>
      : Refused<`separatedBy names ${Exclude<SeparatingField, FieldsOf<Member>>}, which the schema does not have`>
    : Refused<`separatedBy leaves out the schema field ${Exclude<FieldsOf<Member>, SeparatingField>}`>;

// Each member of a schema union is checked on its own, so a field that only some members have is refused.
type SeparationRefusal<TenantRef, SeparatingField extends string> = TenantRef extends unknown
  ? MemberRefusal<TenantRef, SeparatingField>
  : never;

export type SeparationFits<TenantRef, SeparatingField extends string> = [
  SeparationRefusal<TenantRef, SeparatingField>
] extends [never]
  ? unknown
  : SeparationRefusal<TenantRef, SeparatingField>;
