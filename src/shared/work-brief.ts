export type WorkState = 'active' | 'waiting' | 'needs_input' | 'review' | 'accepted' | 'cancelled'
export type WorkDecision = 'steer' | 'answer' | 'accept' | 'request_changes' | 'cancel'

export const MAX_ASKS_PER_CHAIN = 12

export type WorkWait =
  | { kind: 'all'; deadline?: string }
  | { kind: 'assignment'; assignmentId: string; deadline?: string }
  | { kind: 'first_match'; assignmentIds: string[]; expectedReply: string; remaining: 'continue' | 'cancel'; deadline?: string }
  | { kind: 'time'; at: string }
  | { kind: 'webhook'; routineId: string; deadline?: string }

export interface WorkConstraints {
  exclusions: string
  stopWhen: string
  assignmentLimit: number
}

export interface WorkBrief extends WorkConstraints {
  id: string
  conversationId: string
  userEntryId: string
  objective: string
  deliverable: string
  checks: string
  state: WorkState
  revision: number
  lastInstruction: string
  question: string
  choices: string[]
  waitingFor?: WorkWait
  partial: boolean
  result: string
  evidenceIds: string[]
  /** Owner list only. Keep status counts out of the model's work record. */
  assignments?: { total: number; answered: number; failed: number }
  updatedAt: number
}

export type WorkInputWarning = 'unavailable' | 'too-large' | 'mixed-projects' | 'no-original'
export type WorkInputCheck =
  | { status: 'checked'; sources: number; attachments: number; pages: number }
  | { status: WorkInputWarning }

export interface WorkReply {
  id: string
  revision: number
  decision: WorkDecision
  note: string
  /** Acknowledges this warning for the exact work revision only. Does not grant Page publication. */
  acknowledgedInputWarning?: WorkInputWarning
}

/** Only the original request and explicitly linked inputs. Re-resolve when the owner opens the card. */
export interface WorkScope {
  inputs: string[]
  withheld: boolean
  waitingOn?: string[]
}
