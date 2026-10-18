/** Control-plane admin SDK surface (`@kestrel/sdk-js/control`). */

export {
  CONTROL_REQUEST_ID_HEADER,
  ControlClient,
  IDEMPOTENCY_KEY_HEADER,
  REPLAY_HEADER,
  createControlClient,
  newIdempotencyKey,
} from "./client.ts";
export type { ControlClientConfig, ControlRequestSpec, ControlResponse } from "./client.ts";
export {
  AuditResource,
  DEFAULT_PAGE_SIZE,
  KeysResource,
  MAX_PAGE_SIZE,
  OrgsResource,
  ProjectsResource,
} from "./resources.ts";
export {
  MAX_STRING_LENGTH,
  parseAudit,
  parseKey,
  parseOrg,
  parsePage,
  parseProject,
  parseTransition,
} from "./parse.ts";
export {
  MAX_ACTOR_LENGTH,
  MAX_GRACE_MS,
  MAX_ID_LENGTH,
  MAX_KEY_NAME_LENGTH,
  MAX_ORG_NAME_LENGTH,
  MAX_PLAN_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_REGION_LENGTH,
  validateCreateKey,
  validateCreateOrg,
  validateCreateProject,
  validateId,
  validateRef,
  validateRevoke,
  validateRotate,
  validateTransition,
} from "./validate.ts";
export { KEY_KINDS, KEY_STATUSES, PROJECT_STATUSES, PROJECT_TIERS } from "./types.ts";
export type {
  AuditEvent,
  CreateKeyInput,
  CreateOrgInput,
  CreateProjectInput,
  KeyKind,
  KeyMetadata,
  KeyStatus,
  ListOptions,
  MutationOptions,
  Org,
  Page,
  Project,
  ProjectListOptions,
  ProjectStatus,
  ProjectTier,
  ControlRequestOptions,
  RevokeKeyInput,
  RotateKeyInput,
  TransitionInput,
  TransitionResult,
} from "./types.ts";
