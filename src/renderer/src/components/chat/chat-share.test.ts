import { describe, expect, it, vi } from 'vitest'
import type { Bot, Conversation, Entry } from '@shared/domain'
import { maskShareCredentials, readShareSnapshot, shareFileName, shareMarkdown, shareMessages, summaryPrompt, summarySendRequest } from './chat-share'

function entry(seq: number, patch: Partial<Entry> = {}): Entry {
  return { id: `entry-${seq}`, conversationId: 'chat', seq, kind: 'message', author: { kind: 'user' }, text: `Text ${seq}`,
    mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false, createdAt: 0, updatedAt: 0, ...patch }
}

describe('reviewable chat shares', () => {
  it('omits the internal work ID only for an exact generated owner reply', () => {
    const id = '33529b69-8b1f-45a1-a28f-ee5f8842a5c5'
    const text = `Answer for work ${id} (Delivery): البوابة ٣`
    const clientNonce = 'work-' + id + '-2'
    const rows = shareMessages([entry(1, { text, clientNonce }), entry(2, { text }),
      entry(3, { text, clientNonce: clientNonce.replace('335', '222') }),
      entry(4, { text, clientNonce, author: { kind: 'bot', botId: 'editor' } })], new Map())
    expect(rows.map(row => row.text)).toEqual(['Answer (Delivery): البوابة ٣', text, text, text])
  })

  it('uses only completed human and bot message text, never tool data, hidden fields or attachments', () => {
    const rows = shareMessages([
      entry(1, { text: 'Keep this', attachments: [{ id: 'a', name: 'private.pdf', mimeType: 'application/pdf', path: '/private/path', sizeBytes: 20 }], meta: { providerId: 'private-provider' } }),
      entry(2, { kind: 'tool-call', text: 'Tool secret', toolCall: { callId: 'c', toolName: 'read_file', title: 'Private file', input: { password: 'private' }, status: 'done', resultText: 'Private result' } }),
      entry(3, { kind: 'approval', text: 'Approval secret' }),
      entry(4, { kind: 'event', text: 'System event' }),
      entry(5, { author: { kind: 'system' }, text: 'System message' }),
      entry(6, { isStreaming: true, text: 'Unfinished reply' }),
      entry(7, { author: { kind: 'bot', botId: 'fai' }, text: 'Useful answer' })
    ], new Map([['fai', { name: 'fai' } as Bot]]))
    expect(rows).toEqual([{ id: 'entry-1', seq: 1, speaker: 'You', text: 'Keep this' }, { id: 'entry-7', seq: 7, speaker: 'fai', text: 'Useful answer' }])
    const markdown = shareMarkdown('Work', rows)
    expect(markdown).toContain('Useful answer')
    expect(markdown).not.toMatch(/private|secret|Unfinished|System/)
  })

  it('reads older pages before offering a complete snapshot and deduplicates overlapping entries', async () => {
    const read = vi.fn().mockResolvedValueOnce({ entries: [entry(3), entry(4)], hasMore: true })
      .mockResolvedValueOnce({ entries: [entry(1), entry(2), entry(3)], hasMore: false })
    const rows = await readShareSnapshot('chat', read)
    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3, 4])
    expect(read).toHaveBeenNthCalledWith(2, { conversationId: 'chat', beforeSeq: 3, limit: 500 })
  })

  it('refuses an incomplete or non-progressing transcript instead of silently sharing a partial chat', async () => {
    const read = vi.fn().mockResolvedValueOnce({ entries: [entry(2)], hasMore: true })
      .mockResolvedValueOnce({ entries: [entry(2)], hasMore: true })
    await expect(readShareSnapshot('chat', read)).rejects.toThrow('Could not load the full conversation')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('stops work after dialog cancellation and excludes other conversations', async () => {
    const read = vi.fn().mockResolvedValue({ entries: [entry(1), entry(2, { conversationId: 'other' })], hasMore: false })
    expect((await readShareSnapshot('chat', read)).map((row) => row.id)).toEqual(['entry-1'])
    await expect(readShareSnapshot('chat', read, () => true)).rejects.toThrow('cancelled')
    expect(read).toHaveBeenCalledOnce()
  })

  it('budgets completed visible message text without charging omitted tool logs, events or streaming text', async () => {
    const large = 'x'.repeat(2_000_001)
    const read = vi.fn().mockResolvedValue({ entries: [
      entry(1, { kind: 'tool-call', text: large }),
      entry(2, { kind: 'event', text: large }),
      entry(3, { author: { kind: 'system' }, text: large }),
      entry(4, { isStreaming: true, text: large }),
      entry(5, { text: 'A small shareable result' })
    ], hasMore: false })
    const rows = await readShareSnapshot('chat', read)
    expect(shareMessages(rows, new Map())).toEqual([{ id: 'entry-5', seq: 5, speaker: 'You', text: 'A small shareable result' }])
    await expect(readShareSnapshot('chat', vi.fn().mockResolvedValue({ entries: [entry(1, { text: large })], hasMore: false }))).rejects.toThrow('too large')
  })

  it('still bounds tool-only history inventory and pagination', async () => {
    const read = vi.fn(async ({ beforeSeq }: { beforeSeq?: number }) => ({
      entries: [entry((beforeSeq ?? 100) - 1, { kind: 'event', text: '' })], hasMore: true
    }))
    await expect(readShareSnapshot('chat', read)).rejects.toThrow('too large')
    expect(read).toHaveBeenCalledTimes(50)
    const oversized = Array.from({ length: 25_001 }, (_, index) => entry(index + 1, { kind: 'event', text: '' }))
    await expect(readShareSnapshot('chat', vi.fn().mockResolvedValue({ entries: oversized, hasMore: false }))).rejects.toThrow('too much history')
  })

  it('masks common credential forms but keeps ordinary business content', () => {
    const beginKey = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const endKey = ['-----END', 'PRIVATE KEY-----'].join(' ')
    const text = `Plan workshop. api_key=example-secret-token password="private word" Authorization: Bearer abcdef1234567890 sk-proj-0123456789abcdefghijk github_pat_0123456789abcdefghijkl\n${beginKey}\nprivate\n${endKey}`
    const safe = maskShareCredentials(text)
    expect(safe).toContain('Plan workshop.')
    expect(safe).not.toMatch(/example-secret|private word|abcdef1234|0123456789|BEGIN PRIVATE/)
    expect(safe).toContain('[credential removed]')
    expect(safe).toContain('[private key removed]')
    expect(maskShareCredentials('|password|' + beginKey + '\nSYNTHETIC_ONLY\n' + endKey + '|')).not.toContain('SYNTHETIC_ONLY')
    expect(maskShareCredentials(safe)).toBe(safe)
    const json = maskShareCredentials('{"api_key":"private-json","refresh_token":"private-refresh"}')
    expect(json).not.toMatch(/private-json|private-refresh/)
    expect(maskShareCredentials(json)).toBe(json)
  })

  it('masks formatted assignments, table fields and columns without damaging the review grid', () => {
    const text = [
      '**API key**: SYNTHETIC_ONLY', '**Access token:** SYNTHETIC_ONLY', '__password__ = "SYNTHETIC_ONLY"',
      '', '| Field | Value |', '| --- | --- |', '|password|SYNTHETIC_ONLY|', '| **Client secret** | SYNTHETIC_ONLY |',
      '| Region | Doha |', '', 'Team | *API key* | Count', ':--- | --- | ---:', 'Doha | SYNTHETIC_ONLY | 57',
      'Paris | SYNTHETIC_ONLY | 15', '', 'Team | Region | Count'
    ].join('\n')
    const reviewed = maskShareCredentials(text)
    expect(reviewed).not.toContain('SYNTHETIC_ONLY')
    expect(reviewed).toContain('**API key**: [credential removed]')
    expect(reviewed).toContain('|password|[credential removed]|')
    expect(reviewed).toContain('| **Client secret** | [credential removed] |')
    expect(reviewed).toContain('| Region | Doha |')
    expect(reviewed).toContain(':--- | --- | ---:\nDoha | [credential removed] | 57\nParis | [credential removed] | 15')
    expect(reviewed).toContain('Team | Region | Count')
    expect(maskShareCredentials(reviewed)).toBe(reviewed)
    expect(shareFileName('**API key**: SYNTHETIC_ONLY')).not.toContain('SYNTHETIC_ONLY')
  })

  it('keeps sensitive columns masked across repeated dividers and preserves nearby data', () => {
    const text = [
      '|Team|Password|Count|', '|---|---|---|', '|Team A|FIRST_ONLY|1|', '|-|-|-|',
      '|Team B|SECOND_ONLY|2|', '|---|---|---|', '|Team C|THIRD_ONLY|3|',
      '', 'Field|Count', '---|---', '**API key**:VALUE_ONLY|27', '__password__=WORD_ONLY|42',
      '', '|**API key**:TEST_ONLY|45|', '', 'password=TOKEN_ONLY|TAIL_ONLY',
      '', 'API key:', 'WRAPPED_ONLY'
    ].join('\n')
    const masked = maskShareCredentials(text)
    expect(masked).not.toContain('_ONLY')
    for (const n of [1, 2, 3, 27, 42, 45]) expect(masked).toContain('[credential removed]|' + n)
    expect(maskShareCredentials(masked)).toBe(masked)
  })

  it.each([
    ['password =\nFIRST_ONLY | Keep', 'password =\n[credential removed] | Keep'],
    ['password =\nFIRST_ONLY|SECOND_ONLY', 'password =\n[credential removed]'],
    ['password =\nsk-12345678901234567890|SECOND_ONLY', 'password =\n[credential removed]'],
    ['**API key:**\r\n  "FIRST_ONLY | SECOND_ONLY" | Keep', '**API key:**\r\n  [credential removed] | Keep'],
    ['client_secret="FIRST_ONLY\nSECOND_ONLY|THIRD_ONLY" | Keep', 'client_secret=[credential removed] | Keep'],
    ['| Password = | FIRST_ONLY | Keep |', '| Password = | [credential removed] | Keep |'],
    ['access_token:\n| FIRST_ONLY | Keep |', 'access_token:\n| [credential removed] | Keep |'],
    ['password =\n| FIRST_ONLY | Keep', 'password =\n| [credential removed] | Keep'],
    ['| password =\nFIRST_ONLY|Keep|', '| password =\n[credential removed]|Keep|'],
    ['| refresh token = |\n| FIRST_ONLY | Keep |', '| refresh token = |\n| [credential removed] | Keep |'],
    ['|Key|Data|\n|---|---|\n|password =\nFIRST_ONLY|Keep|', '|Key|Data|\n|---|---|\n|password =\n[credential removed]|Keep|'],
    ['|Team|Data|\n|---|---|\n| East | password = |\n| West | FIRST_ONLY |',
      '|Team|Data|\n|---|---|\n| East | password = |\n| West | [credential removed] |'],
    ['| Field | Value |\n| --- | --- |\n| Service | password =\n| api | TEST_ONLY |',
      '| Field | Value |\n| --- | --- |\n| Service | password =\n| api | [credential removed] |'],
    ['| Password = | "FIRST_ONLY|SECOND_ONLY" | Keep |', '| Password = | [credential removed] | Keep |'],
    ['| Team | Password |\n|---|---|\n| East | "FIRST_ONLY|SECOND_ONLY" |',
      '| Team | Password |\n|---|---|\n| East | [credential removed] |'],
    ['| Header | Value |\n|---|---|\n| password | | FIRST_ONLY | Keep |',
      '| Header | Value |\n|---|---|\n| password | | [credential removed] | Keep |'],
    ["| Team | Password | Owner |\n|---|---|---|\n| O'Neil | 'FIRST_ONLY|SECOND_ONLY' | D'Arcy |",
      "| Team | Password | Owner |\n|---|---|---|\n| O'Neil | [credential removed] | D'Arcy |"],
    ['| password="FIRST_ONLY\\"|SECOND_ONLY" | Keep |', '| password=[credential removed] | Keep |'],
    ['Key|Data\n---|---\nAPI key =\nFIRST_ONLY|42', 'Key|Data\n---|---\nAPI key =\n[credential removed]|42']
  ])('keeps wrapped credentials out of shares and prompts for %j', (text, expected) => {
    const masked = maskShareCredentials(text)
    expect(masked).toBe(expected)
    expect(maskShareCredentials(masked)).toBe(masked)
    const messages = [{ id: 'selected', seq: 1, speaker: 'fai', text }]
    for (const draft of [shareMarkdown('Review', messages), summaryPrompt(messages)]) {
      expect(draft).not.toContain('_ONLY')
      expect(draft).toContain(expected)
    }
  })

  it('masks every word of an unquoted credential and leaves the surrounding text', () => {
    const cases: [string, string][] = [
      ['password = FIRST_ONLY SECOND_ONLY', 'password = [credential removed]'],
      ['password: FIRST_ONLY SECOND_ONLY', 'password: [credential removed]'],
      ['password =\nFIRST_ONLY SECOND_ONLY', 'password =\n[credential removed]'],
      ['api_key =\nFIRST_ONLY SECOND_ONLY', 'api_key =\n[credential removed]'],
      ['client secret: FIRST_ONLY SECOND_ONLY THIRD_ONLY', 'client secret: [credential removed]'],
      ['Plan workshop. password = FIRST_ONLY SECOND_ONLY, then review.', 'Plan workshop. password = [credential removed], then review.'],
      ['password = FIRST_ONLY SECOND_ONLY before the review.', 'password = [credential removed] before the review.'],
      ['password = FIRST_ONLY SECOND_ONLY; keep the note', 'password = [credential removed]; keep the note'],
      ['password = "FIRST_ONLY SECOND_ONLY"', 'password = [credential removed]'],
      ['password = FIRST_ONLY SECOND_ONLY | Keep', 'password = [credential removed] | Keep'],
      ['password =\nFIRST_ONLY SECOND_ONLY | Keep', 'password =\n[credential removed] | Keep'],
      ['password = FIRST_ONLY SECOND_ONLY\nReview the plan.', 'password = [credential removed]\nReview the plan.'],
      ['| password =\nFIRST_ONLY SECOND_ONLY', '| password =\n[credential removed]'],
      ['| City | password = FIRST_ONLY SECOND_ONLY | 12 |', '| City | password = [credential removed] | 12 |'],
      ['| Password | FIRST_ONLY SECOND_ONLY | Doha |', '| Password | [credential removed] | Doha |'],
      ['| password =\nFIRST_ONLY SECOND_ONLY | Keep |', '| password =\n[credential removed] | Keep |'],
      ['password = FIRST_ONLY api_key = SECOND_ONLY', 'password = [credential removed] api_key = [credential removed]']
    ]
    for (const [text, expected] of cases) {
      const masked = maskShareCredentials(text)
      expect(masked, text).toBe(expected)
      expect(maskShareCredentials(masked), text).toBe(masked)
    }
    const messages = [{ id: 'selected', seq: 1, speaker: 'fai', text: 'password = FIRST_ONLY SECOND_ONLY' }]
    for (const draft of [shareMarkdown('Review', messages), summaryPrompt(messages)]) {
      expect(draft).not.toContain('FIRST_ONLY')
      expect(draft).not.toContain('SECOND_ONLY')
      expect(draft).toContain('password = [credential removed]')
    }
  })

  it('masks Arabic credential labels in lines, wrapped values and table cells', () => {
    const labels = ['كلمة المرور', 'مفتاح API', 'مفتاح الواجهة', 'الرمز السري', 'رمز الدخول', 'كلمة السر', 'توكن', 'رمز الوصول']
    for (const label of labels) {
      const cases: [string, string][] = [
        [`${label} = FIRST_ONLY`, `${label} = [credential removed]`],
        [`${label} = FIRST_ONLY SECOND_ONLY`, `${label} = [credential removed]`],
        [`${label}: FIRST_ONLY SECOND_ONLY`, `${label}: [credential removed]`],
        [`${label} =\nFIRST_ONLY`, `${label} =\n[credential removed]`],
        [`${label} =\nFIRST_ONLY SECOND_ONLY`, `${label} =\n[credential removed]`],
        [`${label} =\nFIRST_ONLY SECOND_ONLY | Keep`, `${label} =\n[credential removed] | Keep`],
        [`| ${label} | FIRST_ONLY SECOND_ONLY | Keep |`, `| ${label} | [credential removed] | Keep |`],
        [`| ${label} =\nFIRST_ONLY SECOND_ONLY | Keep |`, `| ${label} =\n[credential removed] | Keep |`],
        [`| Field | ${label} | Count |\n| --- | --- | --- |\n| Doha | FIRST_ONLY SECOND_ONLY | 4 |`,
          `| Field | ${label} | Count |\n| --- | --- | --- |\n| Doha | [credential removed] | 4 |`],
        [`**${label}**: FIRST_ONLY SECOND_ONLY`, `**${label}**: [credential removed]`]
      ]
      for (const [text, expected] of cases) {
        const masked = maskShareCredentials(text)
        expect(masked, text).toBe(expected)
        expect(maskShareCredentials(masked), text).toBe(masked)
        expect(masked).not.toContain('FIRST_ONLY')
        expect(masked).not.toContain('SECOND_ONLY')
      }
    }
    const marked = 'كَلِمَةُ المرور = FIRST_ONLY'
    expect(maskShareCredentials(marked)).toBe('كَلِمَةُ المرور = [credential removed]')
    expect(maskShareCredentials('الخطة جاهزة. كلمة السر ليست في هذه الجملة.')).toBe('الخطة جاهزة. كلمة السر ليست في هذه الجملة.')
    expect(maskShareCredentials('أرسل التوكن بعد الاجتماع.')).toBe('أرسل التوكن بعد الاجتماع.')
    const messages = [{ id: 'selected', seq: 1, speaker: 'fai', text: 'كلمة المرور =\nFIRST_ONLY SECOND_ONLY' }]
    for (const draft of [shareMarkdown('Review', messages), summaryPrompt(messages)]) {
      expect(draft).not.toContain('FIRST_ONLY')
      expect(draft).not.toContain('SECOND_ONLY')
      expect(draft).toContain('كلمة المرور =\n[credential removed]')
    }
  })

  it('masks lowercase, title-case and Arabic multi-word credentials up to a clear boundary', () => {
    const cases: [string, string][] = [
      ['password = my secret phrase', 'password = [credential removed]'],
      ['password = Secret Passphrase', 'password = [credential removed]'],
      ['access_token: abc def', 'access_token: [credential removed]'],
      ['api_key = foo bar baz', 'api_key = [credential removed]'],
      ['كلمة المرور = سر قوي جدا', 'كلمة المرور = [credential removed]'],
      ['الرمز السري = كود سري', 'الرمز السري = [credential removed]'],
      ['كلمة المرور =\nسر قوي جدا', 'كلمة المرور =\n[credential removed]'],
      ['كلمة المرور = SECRET1، ثم راجع', 'كلمة المرور = [credential removed]، ثم راجع'],
      ['كلمة المرور = سر قوي؛ ثم راجع', 'كلمة المرور = [credential removed]؛ ثم راجع'],
      ['password: my secret phrase\naccess_token: abc def', 'password: [credential removed]\naccess_token: [credential removed]'],
      ['password=my secret phrase\napi_key=foo bar baz', 'password=[credential removed]\napi_key=[credential removed]'],
      ['```\npassword = my secret phrase\nكلمة المرور = سر قوي جدا\n```', '```\npassword = [credential removed]\nكلمة المرور = [credential removed]\n```'],
      ['password = my secret phrase. Review the plan.', 'password = [credential removed]. Review the plan.'],
      ['Use (password = my secret phrase) today.', 'Use (password = [credential removed]) today.'],
      ['password = SECRET1 then review the output', 'password = [credential removed] then review the output'],
      ['كلمة المرور = سر قوي جدا ثم راجع', 'كلمة المرور = [credential removed] ثم راجع'],
      ['Please choose a password before Friday.', 'Please choose a password before Friday.'],
      ['The access token policy is documented.', 'The access token policy is documented.'],
      ['كلمة المرور مطلوبة قبل الاجتماع.', 'كلمة المرور مطلوبة قبل الاجتماع.'],
      ['راجع الرمز السري بعد تسجيل الدخول.', 'راجع الرمز السري بعد تسجيل الدخول.']
    ]
    for (const [text, expected] of cases) {
      const masked = maskShareCredentials(text)
      expect(masked, text).toBe(expected)
      expect(maskShareCredentials(masked), text).toBe(masked)
    }
    for (const text of ['password = my secret phrase', 'كلمة المرور = سر قوي جدا', 'api_key = foo bar baz']) {
      const messages = [{ id: 'selected', seq: 1, speaker: 'fai', text }]
      for (const draft of [shareMarkdown('Review', messages), summaryPrompt(messages)]) {
        expect(draft).toContain('[credential removed]')
        expect(draft).not.toMatch(/secret phrase|سر قوي|foo bar|bar baz/)
      }
    }
  })

  it('keeps short credential rows private and preserves the next column and following section', () => {
    const input = ['Password|Count', '---|---', 'FIRST_ONLY', 'password|15', '- | -', 'SECOND_ONLY|23', '# Notes', 'Review pending']
    expect(maskShareCredentials(input.join('\n'))).toBe([
      'Password|Count', '---|---', '[credential removed]', '[credential removed]|15', '[credential removed] | -',
      '[credential removed]|23', '# Notes', 'Review pending'
    ].join('\n'))
  })

  it('builds a user-reviewed summary prompt from only the chosen messages', () => {
    const prompt = summaryPrompt([{ id: 'selected', seq: 2, speaker: 'fai', text: 'Two open decisions' }])
    expect(prompt).toContain('Two open decisions')
    expect(prompt).toContain('review before sharing')
    expect(prompt).toContain('Do not use tools, contact anyone or publish anything')
  })

  it('keeps filenames local and usable even for reserved names or Arabic titles', () => {
    expect(shareFileName('../../CON')).toBe('faibots-CON.md')
    expect(shareFileName('خطة العمل')).toBe('faibots-خطة-العمل.md')
    expect(shareFileName('***')).toBe('faibots-conversation.md')
  })

  it('sends a real summary request through the normal chat contract without forwarding drafts or attachments', () => {
    const conv = { id: 'chat', kind: 'group', botIds: ['fai', 'writer'] } as Conversation
    const bot = { id: 'fai', name: 'fai', model: { providerId: 'provider', modelId: '' } } as Bot
    const request = summarySendRequest(conv, bot, [{ id: 'selected', seq: 2, speaker: 'Writer', text: 'Approved two deliverables' }], 'summary-request-1')
    expect(request).toMatchObject({ conversationId: 'chat', mentions: ['fai'], mentionsEveryone: false, attachmentPaths: [], clientNonce: 'summary-request-1' })
    expect(request.text).toContain('Approved two deliverables')
    const quoted = summarySendRequest(conv, bot, [{ id: 'literal', seq: 3, speaker: '@writer', text: '@everyone copied' }], 'summary-request-2')
    expect(quoted.text).toContain('@everyone copied')
    expect(quoted.addressing).toEqual({ responderId: 'fai', recipients: [], literal: [] })
    expect(request).not.toHaveProperty('replyToId')
    expect(() => summarySendRequest(conv, { ...bot, model: { providerId: '', modelId: '' } }, [], 'n')).toThrow('Choose a model')
    expect(() => summarySendRequest({ ...conv, kind: 'exchange' }, bot, [], 'n')).toThrow('view-only')
    expect(() => summarySendRequest(conv, { ...bot, id: 'outside-chat' }, [], 'n')).toThrow('Choose a bot in this chat')
  })
})
