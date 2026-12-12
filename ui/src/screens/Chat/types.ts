// The shapes the chat dock reads. They mirror what lib/chat/session.js returns; the page never builds a plan itself.
export interface ChatMessage { id: string; role: 'user' | 'agent' | 'system'; kind: string; text: string; at: number }

export interface Candidate {
  operationId: string; label: string; method: string; path: string; service: string;
  score: number; scorePct: number; why: string[]; warnings: string[];
}
export interface ChoiceGoal { id: string; text: string; chosen: string; candidates: Candidate[] }
export interface InputField {
  name: string; in: string; required: boolean; type: string; enum: string[] | null;
  source: 'user' | 'default' | 'binding' | 'proposed' | 'needs-input' | 'missing'; value: string | number | boolean; expr: string; from: string; why: string[]; confirmed: boolean;
}
export interface InputStep { id: string; goalId: string; operationId: string; label: string; method: string; path: string; inputs: InputField[] }
export interface PreviewRequest { method: string; url: string; headers: Record<string, string>; body: Record<string, unknown> | null; bound: Array<{ name: string; expr: string; from: string; confirmed: boolean }> }
export interface ApprovalStep { id: string; operationId: string; request: PreviewRequest | null; write: boolean; destructive: boolean; needsConfirmation: boolean; dryRun: boolean; reasons: string[] }
export interface RunStep { id: string; operationId: string; status: 'pending' | 'running' | 'ok' | 'failed' | 'skipped'; httpStatus: number | null; resultClass: string; stored: boolean }
export interface EnvironmentChoice { environmentId: string; name: string; production: boolean }

export interface FlowInput { stepId: string; input: string; value: string }
export interface FlowSummary { id: string; name: string; steps: number; parameters: Array<{ name: string; label: string; default: string }>; updatedAt: number }

export type ChatCard =
  | { type: 'question'; question: string }
  | { type: 'choice'; error: string; goals: ChoiceGoal[] }
  | { type: 'inputs'; steps: InputStep[]; missing: Array<{ stepId: string; field: string; reason: string }>; environmentId: string; productionOptIn: boolean; environments: EnvironmentChoice[]; problems: string[] }
  | { type: 'approval'; digest: string; digestShort: string; environment: EnvironmentChoice | null; steps: ApprovalStep[]; requiredConfirmations: string[]; writeCount: number; destructiveCount: number; blocked: string[]; reasons: string[]; productionOptIn: boolean; defaultFocus: 'cancel' | 'approve'; typeEnvironmentName: boolean; useAccessToken: boolean; expiresInMs: number }
  | { type: 'run'; state: string; steps: RunStep[]; error: string; canRetry: boolean; canSaveFlow: boolean; flowInputs: FlowInput[] }
  | { type: 'result'; text: string; usedModel: boolean; note?: string; steps: RunStep[]; canSaveFlow: boolean; flowInputs: FlowInput[] };

export interface ChatView {
  sessionId: string; state: string; messages: ChatMessage[]; card: ChatCard | null; offline: boolean; notes: string[]; environmentId: string; updatedAt: number;
}
export interface ChatStatus { enabled: boolean; online: boolean; reason: string; apis: number }
export interface StoredStep {
  stepId: string; operationId: string; inputs: Record<string, unknown>;
  request: { method: string; url: string; headers: Record<string, string>; body: string | null } | null;
  response: { status: number | null; headers: Record<string, unknown>; body: string; truncated: boolean; problems: string[] } | null; resultClass: string;
}
