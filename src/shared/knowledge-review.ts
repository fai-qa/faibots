export type KnowledgeChange =
  | { kind: 'memory-fact'; factId?: string; text: string }
  | { kind: 'memory-profile'; content: string }
  | { kind: 'skill'; skillId?: string; name: string; description: string; body: string }
export type KnowledgeStatus = 'pending' | 'accepted' | 'rejected' | 'failed'
export type KnowledgeSource = { kind: 'manual' } | { kind: 'tool'; available: boolean } | { kind: 'legacy' }
export interface KnowledgeSourceAddress { conversationId: string; turnId: string; entryId?: string }
export interface KnowledgeProposal {
  id: string; botId: string; change: KnowledgeChange; before: string; status: KnowledgeStatus
  error?: string; createdAt: number; updatedAt: number
  source?: KnowledgeSource
}
export interface KnowledgeReviewInvoke {
  'knowledge:list': { req: { botId: string }; res: KnowledgeProposal[] }
  'knowledge:propose': { req: { botId: string; change: KnowledgeChange }; res: KnowledgeProposal }
  'knowledge:decide': { req: { botId: string; ids: string[]; decision: 'accept' | 'reject' }; res: KnowledgeProposal[] }
  'knowledge:source': { req: { botId: string; id: string }; res: KnowledgeSourceAddress }
}
export const KNOWLEDGE_CHANNELS = ['knowledge:list', 'knowledge:propose', 'knowledge:decide', 'knowledge:source'] as const
