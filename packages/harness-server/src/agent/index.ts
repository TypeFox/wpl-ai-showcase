/**
 * Server-internal barrel for the AI agent surface (ADR-0012, ADR-0017). These
 * exports are deliberately NOT re-exported from the package barrel (../index.ts)
 * — the tool surface and agent loop never cross the WS wire.
 */

import { PolicyCompiler } from "../apply.js";
import type { HarnessSession } from "../session.js";
import type { AgentContext, PolicyDraft } from "./tools.js";

export { AGENT_TOOLS, executeTool } from "./tools.js";
export type { AgentContext, PolicyDraft, ToolResult } from "./tools.js";
export { DOC_TOPICS, lookupDocumentation } from "./docs.js";
export type { DocLookup, DocTopic } from "./docs.js";
export { runWorkflow } from "./workflow.js";
export type {
    LogListener,
    PhaseListener,
    PlanStepResult,
    WorkflowConfig,
    WorkflowLog,
    WorkflowLogLevel,
    WorkflowPhase,
    WorkflowResult,
} from "./workflow.js";
export {
    runAgent,
    PLAN_STEP_SYNTAX,
    SYSTEM_PRIMER,
    type AgentLoopConfig,
    type AgentRunResult,
    type MessagesClient,
} from "./agent-loop.js";

/**
 * Assemble an {@link AgentContext} for a session and a client-supplied policy.
 * The policy source is the working draft the AI reads and edits; it is cached in
 * the returned context's draft and held until the caller builds a new context
 * with a fresh source. A dedicated {@link PolicyCompiler} backs getDiagnostics.
 *
 * @param session the live sim + run-control session
 * @param policySource the initial WPL policy source supplied by the client
 * @returns a context the agent loop passes to the tools
 */
export function createAgentContext(
    session: HarnessSession,
    policySource: string,
): AgentContext {
    const draft: PolicyDraft = { source: policySource };
    return { session, compiler: new PolicyCompiler(), draft };
}
