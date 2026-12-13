export interface UserQuestion {
  id: string
  options: string[]
  status: 'pending' | 'answered' | 'dismissed' | 'interrupted'
}

export type QuestionResponse =
  | { questionId: string; action: 'answer'; text: string }
  | { questionId: string; action: 'dismiss' }

export const MAX_QUESTION_ANSWER = 4000
