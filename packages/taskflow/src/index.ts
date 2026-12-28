// Public API for programmatic usage
export type {
  Task,
  TaskStatus,
  Review,
  ReviewFix,
  Push,
  Incident,
  ChangeRequest,
  StatusHistoryEntry,
  ShardFile,
  MasterFile,
  TaskflowConfig,
  ActivityEvent,
  ActivityEngineConfig,
  AgentsConfig,
  AgentExtensions,
  CustomAgent,
} from "./core/types.js";

export {
  resolveConfig,
  getWorkDir,
  getEventsDir,
  getMasterPath,
  resolveTaskFolder,
  setDefaultFlow,
  clearFlowReferences,
} from "./core/config.js";
export { loadSpec, scaffoldReviewMd } from "./core/spec.js";
export {
  loadMaster,
  saveMaster,
  loadShard,
  saveShard,
  loadTaskById,
  loadAllTasks,
  getShardFileName,
  parseTaskNum,
} from "./core/storage.js";
export { startServer } from "./dashboard/server/index.js";
export { deriveStatus, statusFromEvent, EventStore } from "./dashboard/server/event-stream.js";
export {
  CURSOR_EVENT_TO_DERIVED,
  cursorEventToDerived,
  parseCursorStdin,
} from "./agents/hook-parse.js";
export type { HookEventInput, ProjectStatus, EventFrame, StatusFrame } from "./core/types.js";
export { initProject } from "./agents/init/index.js";
export { buildBulkInitArgs } from "./cli/commands/batch-ui.js";
export {
  resolveProjectRoot,
  resolvePackageAsset,
  resolveFlowRoot,
  TaskflowProjectNotFoundError,
} from "./core/paths.js";
export type { FlowRoot } from "./core/paths.js";
// N165 — templated install inputs + local secrets store.
export {
  scanPlaceholders,
  substituteVars,
  resolveInputs,
  RESERVED_PLACEHOLDERS,
} from "./core/inputs.js";
export type { InputSpec, InputMeta } from "./core/inputs.js";
export {
  readSecrets,
  writeSecrets,
  ensureGitignored,
  scrubSecrets,
  SECRETS_PATH,
} from "./core/secrets.js";
export { setStatus, flowStatusUniverse, InvalidStatusTransitionError } from "./core/set-status.js";
export type { StatusFlow, SetStatusOptions } from "./core/set-status.js";
export { currentFlowNodes, suggestNextSteps, resolveTrigger } from "./core/flow-status.js";
export type { FlowEdge, NextStep, FlowStateDef, AgentHandover } from "./core/flow-status.js";
// (TaskStatus the type already exports from core/types; only the const here.)
export { TASK_STATUSES } from "./core/statuses.js";
export {
  boardColumns,
  buildColumns,
  orphanStatuses,
  isCanonicalStatus,
  statusLabel,
  statusColor,
  CANONICAL_COLUMNS,
} from "./core/kanban.js";
export type { Column, FlowStatus } from "./core/kanban.js";
export { validateEdgeAddition, edgeKey } from "./core/flow-edit.js";
// N157 — opt-in Langfuse observability exporter.
export {
  buildLangfusePayload,
  isLangfuseEnabled,
  resolveLangfuseCreds,
  recordTaskLifecycle,
  recordHookEvent,
  flushObservability,
} from "./core/observability/langfuse.js";
export type {
  LangfusePayload,
  LangfuseTracePayload,
  LangfuseSpanPayload,
  LangfuseScorePayload,
  LangfuseCreds,
} from "./core/observability/langfuse.js";
export {
  loadUserRegistries,
  mergedModuleRegistry,
  mergedComposedAgents,
  mergedProjects,
  mergedChains,
  userSpaceRoot,
  UserRegistryError,
  CUSTOM_ID_PREFIX,
} from "./agents/user-registry.js";
export type { UserRegistries } from "./agents/user-registry.js";
export {
  TaskSchema,
  ReviewSchema,
  ReviewFixSchema,
  PushSchema,
  IncidentSchema,
  ChangeRequestSchema,
  ShardFileSchema,
  MasterFileSchema,
  TaskStatusSchema,
  StatusHistoryEntrySchema,
  TaskflowValidationError,
  LOG_TYPES,
  LogInputSchema,
  StoredLogSchema,
} from "./core/schema/index.js";
export type { LogType, LogInput, StoredLog } from "./core/schema/index.js";
export {
  appendLog,
  readLogs,
  readMerged,
  clearLogs,
  listProjects,
  slugProject,
} from "./core/log-store.js";
export { runMaster, startMasterServer, isTrustedActionRequest, recordLog } from "./master/index.js";
export { jsonFileStorage } from "./core/storage-port.js";
export type { Storage } from "./core/storage-port.js";
export { SseTransport } from "./core/transport.js";
export type { Transport, TransportClient } from "./core/transport.js";
export {
  sendJson,
  readBody,
  escHtml,
  serveStaticFile,
  MIME,
  MIME_JSON,
  MIME_HTML,
  DEFAULT_BODY_LIMIT,
} from "./core/http-util.js";
export { buildEnforcementBlock } from "./cli/commands/prompt-build.js";
export {
  AgentModuleSchema,
  ComposedAgentSchema,
  ProjectSchema,
  ChainSchema,
  ChainLinkSchema,
  deriveCommandName,
  RESERVED_COMMAND_NAMES,
} from "./core/schema/index.js";
export type { Chain, ChainLink } from "./core/schema/index.js";
export {
  chainLinksFrom,
  chainEntryCommand,
  chainReferenceError,
  isTerminalOf,
} from "./core/chain.js";
export type { ChainFlow } from "./core/chain.js";
export {
  composeAgent,
  composeAgentById,
  collectArtifacts,
  flowIdentityNote,
  withFlowIdentity,
  listComposedAgents,
  indexById,
  MODULE_REGISTRY,
  COMPOSED_AGENTS,
} from "./agents/compose.js";
export type { AgentModule, ComposedAgent, AgentArtifacts } from "./agents/compose.js";
export { transitionTargetFor } from "./agents/transitions.js";
export {
  applyArtifacts,
  renameManifestBucket,
  uninstallTarget,
  uninstallPlan,
  InstallConflictError,
  restoreMcpServer,
} from "./agents/emit.js";
export type { EmitReport, EmitAction, InstallConflict, UninstallStep } from "./agents/emit.js";
// N174 — install-target abstraction (flow | agent | module) exposed for tests/consumers.
export {
  targetArtifacts,
  installPlan,
  requiredInputs,
  targetBucketId,
  isInstallableModuleKind,
  NotInstallableError,
  flowArtifacts,
  flowInstallPlan,
  flowRequiredInputs,
} from "./agents/flow-install.js";
export type { InstallTarget, TargetKind, InstallStep } from "./agents/flow-install.js";
// N166 — referential validator (terminal-status edge targets) exposed for tests.
export { validateReferences } from "./dashboard/server/custom-defs.js";
export {
  DEFAULT_PROJECT,
  DELIVERY_PROJECT,
  NEW_PROJECT_FLOW,
  AUTHORING_PROJECT,
  BUILTIN_PROJECTS,
  projectBucketId,
  collectProjectInstall,
} from "./agents/project.js";
export type { Project } from "./agents/project.js";

// N213 — the persistent master-hub registry (`~/.insight-flow/hub.json`).
export {
  getGlobalConfigDir,
  readHubRegistry,
  writeHubRegistry,
  findHubProjectByPath,
  assignHubPort,
  upsertHubProject,
  migrateBatchUiIntoHub,
  readBatchUiRegistry,
  writeBatchUiRegistry,
  // N225 — the dashboard's real-port pointer (log-event delivery).
  writeServerPortPointer,
  readServerPortPointer,
  clearServerPortPointer,
} from "./core/global-config.js";
export type { HubProjectEntry, HubRegistry } from "./core/types.js";

// The other apps on this Mac that know the same projects, and a project's place in them.
export { neighbourApps, placeOf } from "./core/neighbours.js";
export { atWork, taskIn, whereIs, type AtWork } from "./core/at-work.js";
export { agentCards, projectAgents, type AgentCard } from "./agents/agent-cards.js";
export { givenUp, takeSuggestion, tuneAgent, withSuggestion } from "./agents/learn.js";
export { askLab, type LabReport } from "./core/lab.js";
export { lessonsFor, readTuning, type AgentTuning, type Tuning } from "./core/tuning.js";
export { atWorkProfiles, switchAtWork, type AtWorkProfile } from "./agents/at-work-hooks.js";
export type { NeighbourApp } from "./core/neighbours.js";
