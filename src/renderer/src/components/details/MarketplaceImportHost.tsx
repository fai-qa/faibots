import { useEffect, useRef, useState } from 'react'
import type { MarketplaceRequest } from '@shared/marketplace'
import { errorMessage, invoke, on } from '../../lib/bridge'
import { openBot } from '../../store/actions'
import { useData } from '../../store/data'
import { goBack, toast, useUi } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { RecipeImportDialog } from './RecipeTransfer'

/** Mounted after boot; subscribing before pulling prevents a lost startup delivery. */
export function MarketplaceImportHost() {
  const previous = useUi(s => s.route.kind === 'marketplace' ? s.back.at(-1) : undefined)
  const returnId = previous?.kind === 'conversation' ? previous.id : undefined
  const canReturn = useData(s => !!returnId && s.conversations.some(c => c.id === returnId))
  const [request, setRequest] = useState<MarketplaceRequest | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const generation = useRef(0)
  const dismissing = useRef(false)
  const refresh = async () => {
    const current = ++generation.current
    try {
      const next = await invoke('marketplace:pending', undefined)
      if (active.current && current === generation.current) {
        // Duplicate deliveries must not reset a user's memory/permission choices.
        setRequest(previous => previous?.token === next?.token && previous?.kind === next?.kind ? previous : next)
        setError('')
      }
    } catch (cause) {
      if (active.current && current === generation.current) setError(errorMessage(cause))
    }
  }
  useEffect(() => {
    active.current = true
    const off = on('marketplace:changed', () => { if (!dismissing.current) void refresh() })
    void refresh()
    return () => { active.current = false; generation.current++; off() }
  }, [])
  const dismiss = async () => {
    if (!request || dismissing.current) return
    dismissing.current = true
    generation.current++
    setBusy(true); setError('')
    try {
      await invoke('marketplace:dismiss', { token: request.token })
      if (active.current) { setRequest(null); await refresh() }
    } catch (cause) {
      if (active.current) {
        // If import succeeded but its acknowledgement failed, show the retained completion
        // instead of leaving an already-imported dialog locked in its busy state.
        await refresh()
        setError(errorMessage(cause))
      }
    } finally {
      dismissing.current = false
      if (active.current) setBusy(false)
    }
  }
  if (request?.kind === 'recipe') return <RecipeImportDialog key={request.token} marketplace={request} closing={busy} externalError={error}
    onClose={() => void dismiss()} returnToChat={canReturn ? {
      name: 'chat',
      open: bot => {
        // Never insert a mention, change membership or disclose the existing draft on import.
        const state = useUi.getState()
        if (state.route.kind !== 'marketplace' || state.back.at(-1) !== previous ||
          !useData.getState().conversations.some(c => c.id === returnId)) {
          toast('Your previous chat is unavailable. Open the new bot from the sidebar.')
          return
        }
        goBack()
        toast(`Type @${bot.handle} to choose how this bot can help.`)
      }
    } : undefined} />
  if (error) return <Dialog title="Marketplace import" onClose={() => { if (!busy) { setError(''); if (request) void dismiss() } }}
    footer={<Button disabled={busy} onClick={() => void refresh()}>Try again</Button>}>
    <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p>
  </Dialog>
  if (!request) return null
  return <Dialog title={request.kind === 'error' ? 'Could not open marketplace bot' : 'Bot imported'} onClose={() => { if (!busy) void dismiss() }}
    footer={<><Button disabled={busy} onClick={() => void dismiss()}>Close</Button>{request.kind === 'complete' && <Button variant="primary" disabled={busy} onClick={() => { void openBot(request.botId); void dismiss() }}>Open bot</Button>}</>}>
    <p role={request.kind === 'error' ? 'alert' : undefined} className="text-[12.5px] text-fg-2">{request.kind === 'error' ? request.message : `${request.name} is in your workspace. Open the bot to review its profile and send the first message.`}</p>
  </Dialog>
}
