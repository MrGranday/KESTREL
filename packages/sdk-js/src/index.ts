/**
 * `@kestrel/sdk-js` — public surface (P1-E05-T04 partial).
 *
 * Only validated types and explicit helpers are exported. The API key type
 * stays `string` (keys are opaque); use {@link isSecretKey} to branch on
 * privilege level. See `README.md` security notes before shipping keys.
 */

export { KNOWN_ERROR_CODES, KestrelSdkError, isRetryable, parseErrorBody } from "./errors.ts";
export type { KestrelError, KnownErrorCode } from "./errors.ts";
export {
  API_KEY_HEADER,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_TIMEOUT_MS,
  KestrelClient,
  MAX_BODY_CAP_BYTES,
  MAX_TIMEOUT_MS,
  REQUEST_ID_HEADER,
  createClient,
  isSecretKey,
  newRequestId,
} from "./client.ts";
export type { ClientConfig, HttpMethod, RequestOptions, SdkResponse } from "./client.ts";
export {
  BulkInsertBuilder,
  FILTER_OPERATORS,
  MAX_RPC_PARAMS,
  MUTATION_OPERATIONS,
  MutationBuilder,
  RpcBuilder,
  SORT_DIRECTIONS,
  SelectBuilder,
  UpsertBuilder,
  escapeLikeLiteral,
  isValidIdentifier,
} from "./resources.ts";
export type {
  BulkInsertDescriptor,
  DeleteDescriptor,
  FilterOperator,
  InsertDescriptor,
  MutationDescriptor,
  MutationOperation,
  ResourceFilter,
  ResourceOrder,
  RpcDescriptor,
  SelectDescriptor,
  SortDirection,
  TableSchema,
  UpdateDescriptor,
  UpsertDescriptor,
  UpsertOptions,
} from "./resources.ts";

// Control-plane admin surface (orgs, projects, keys, audit). Also available
// under the `control` namespace to avoid clashing with project-client names.
export * as control from "./control/index.ts";
export { ControlClient, createControlClient, newIdempotencyKey } from "./control/index.ts";
export type { ControlClientConfig, ControlResponse } from "./control/index.ts";
