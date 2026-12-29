'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { decidePointsEntries } from '@/app/actions/points'
import { formatDay, formatPoints, type PointsEntry, type PointsMember } from '@/lib/points'

export function PointsApprovals({ userId, canApproveOwn, members, entries }: {
  userId: string
  canApproveOwn: boolean
  members: PointsMember[]
  entries: PointsEntry[]
}) {
  const [pending, start] = useTransition()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [reason, setReason] = useState('')
  const byId = new Map(members.map((m) => [m.id, m]))
  const queue = entries.filter((e) => e.status === 'pending')
  const chosen = queue.filter((e) => selected.has(e.id))

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function decide(approve: boolean) {
    start(async () => {
      const res = await decidePointsEntries(chosen.map((e) => ({ id: e.id, updatedAt: e.updated_at })), approve, reason)
      if (res.error) { toast.error(res.error); return }
      toast.success(`${res.done} lançamento(s) ${approve ? 'aprovado(s)' : 'recusado(s)'}.`)
      if (res.skipped) toast.warning(`${res.skipped} não foram processados (feitos por você ou já alterados).`)
      setSelected(new Set())
      setReason('')
    })
  }

  if (!queue.length) return <p className="text-sm text-muted-foreground">Nada aguardando aprovação nesta campanha.</p>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setSelected(chosen.length === queue.length ? new Set() : new Set(queue.map((e) => e.id)))}>
          {chosen.length === queue.length ? 'Limpar seleção' : 'Selecionar todos'}
        </Button>
        <Button size="sm" disabled={pending || !chosen.length} onClick={() => decide(true)}>Aprovar ({chosen.length})</Button>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo (obrigatório para recusar)" className="h-8 w-64" />
        <Button size="sm" variant="destructive" disabled={pending || !chosen.length || !reason.trim()} onClick={() => decide(false)}>Recusar</Button>
      </div>

      <div className="rounded-2xl border border-border bg-card divide-y divide-border">
        {queue.map((e) => {
          const m = byId.get(e.member_id)
          const own = e.created_by === userId && !canApproveOwn
          return (
            <label key={e.id} className="p-3 md:px-4 flex items-center gap-3 cursor-pointer">
              <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} className="w-4 h-4" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground truncate">{m?.full_name || 'Agente'}{m?.company ? ` · ${m.company}` : ''}</span>
                <span className="block text-xs text-muted-foreground">{formatDay(e.reference_date)} · {e.description}</span>
                {own && <span className="block text-xs text-amber-600 dark:text-amber-400">Lançado por você: outra pessoa precisa aprovar.</span>}
              </span>
              <span className="text-sm font-bold tabular-nums text-foreground">{formatPoints(e.points)}</span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
