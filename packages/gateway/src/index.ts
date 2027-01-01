// The names that the routes of the catalog run under.
export { catalogCommands } from "@thresholdkit/engine";
export * from "./access/createScopeRoles";
export * from "./ownership/defineOwnerStore";
export * from "./access/bootstrapOwner";
export * from "./access/recoverOwner";
export { type NewOwnerErrorCode, newOwnerErrors } from "./access/checkNewOwner";
export { accessErrors } from "./access/accessErrors";
export { ruleErrors } from "./authorization/rules";
export { type ActionError, type CodeOf, defineErrors, type ErrorDefinition } from "./errors/defineErrors";
export * from "./shared/writeTransaction";
export * from "./shared/defineNameSchema";
export * from "./authorization/createPermissions";
export * from "./authorization/permissions";
export {
  createKeySubject,
  createUserSubject,
  EXAMPLE_SUBJECT,
  isKeySubject,
  isUserSubject,
  type Subject,
  subjectSchema
} from "./identity/subject";
export * from "./composition/actionClasses";
export * from "./composition/defineAction";
export * from "./composition/defineActions";
export type { AccessActions } from "./access/accessActions";
export { createRouter, type DeclaredRouter, type RouteDefinition } from "./composition/createRouter";
export { type ActionRoute, type CatalogRoute, matchRoute } from "./routing/catalogRoute";
export { apiVersions } from "./routing/composedRoutes";
export { rootApiPath, rootApiVersions } from "./routing/defineRootApi";
export * from "./composition/defineComposition";
export type { DefinedModule } from "./composition/definedModule";
export * from "./composition/defineModule";
export * from "./database/gatewaySchema";
export * from "./database/gatewayTrack";
export * from "./structure/instanceOnly";
export * from "./structure/createScopeKinds";
export * from "./structure/defineStructure";
export * from "./tenancy/defineTenancy";
export type { Visibility } from "./authorization/visibility";
export { commandErrors } from "./requests/commandErrors";
export { httpErrors } from "./requests/httpErrors";
export * from "./requests/defineDoor";
export type { GateRefusal } from "./requests/gate";
export * from "./requests/gateErrors";
