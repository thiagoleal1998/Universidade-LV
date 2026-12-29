'use client'

import { useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Pencil, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createPointsEntry, deletePointsEntry, reversePointsEntry, updatePointsEntry } from '@/app/actions/points'
import { formatDay, formatPoints, type PointsCampaign, type PointsEntry, type PointsMember } from '@/lib/points'
import { StatusBadge } from './status-badge'

const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const memberLabel = (m: PointsMember) => [m.full_name || 'Sem nome', m.company, m.cnpj].filter(Boolean).join(' · ')

export function PointsEntries({ campaign, members, entries }: {
  campaign: PointsCampaign | null
  members: PointsMember[]
  entries: PointsEntry[]
}) {
  const [pending, start] = useTransition()
  const [editing, setEditing] = useState<PointsEntry | null>(null)
  const [search, setSearch] = useState('')
  const [memberId, setMemberId] = useState('')
  const [formKey, setFormKey] = useState(0)
  const [reversing, setReversing] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])

  const matches = useMemo(() => {
    const q = normalize(search.trim())
    if (q.length < 2) return []
    return members.filter((m) => normalize(memberLabel(m)).includes(q)).slice(0, 8)
  }, [search, members])

  function reset() {
    setEditing(null)
    setMemberId('')
    setSearch('')
    setFormKey((k) => k + 1)
  }

  function run(action: () => Promise<{ error?: string }>, ok: string, after?: () => void) {
    start(async () => {
      const res = await action()
      if (res.error) { toast.error(res.error); return }
      toast.success(ok)
      after?.()
    })
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    data.set('member_id', memberId)
    run(
      () => (editing ? updatePointsEntry(editing.id, data) : createPointsEntry(data)),
      'Lançamento enviado para aprovação.',
      reset,
    )
  }

  if (!campaign) return <p className="text-sm text-muted-foreground">Nenhuma campanha cadastrada ainda. O Comercial ou o Marketing precisa criar a campanha.</p>

  const reversed = new Set(entries.filter((e) => e.reversal_of && e.status !== 'rejected').map((e) => e.reversal_of))
  const member = byId.get(memberId)

  return (
    <div className="space-y-6">
      {campaign.is_active ? (
        <form key={formKey} onSubmit={submit} className="rounded-2xl border border-border bg-card p-4 md:p-5 space-y-4">
          <h3 className="font-semibold text-foreground">{editing ? 'Editar lançamento' : 'Novo lançamento'}</h3>

          <div className="space-y-1.5">
            <Label htmlFor="agent">Agente</Label>
            {member ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                <span className="text-foreground">{memberLabel(member)}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setMemberId('')}>Trocar</Button>
              </div>
            ) : (
              <>
                <Input id="agent" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Busque por nome, agência ou CNPJ" autoComplete="off" />
                {matches.length > 0 && (
                  <ul className="rounded-lg border border-border divide-y divide-border">
                    {matches.map((m) => (
                      <li key={m.id}>
                        <button type="button" onClick={() => setMemberId(m.id)} className="w-full text-left px-3 py-2 text-sm hover:bg-muted">
                          {memberLabel(m)}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-[140px_180px_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="points">Pontos</Label>
              <Input id="points" name="points" type="number" min={1} step={1} required defaultValue={editing?.points ?? ''} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reference_date">Data de referência</Label>
              <Input id="reference_date" name="reference_date" type="date" required min={campaign.start_date} max={campaign.end_date} defaultValue={editing?.reference_date ?? ''} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="description">Descrição</Label>
              <Input id="description" name="description" required maxLength={200} placeholder="Ex.: reserva 12345" defaultValue={editing?.description ?? ''} />
            </div>
          </div>

          <div className="flex gap-2">
            <Button type="submit" disabled={pending || !memberId}>{editing ? 'Salvar e reenviar' : 'Lançar'}</Button>
            {editing && <Button type="button" variant="outline" onClick={reset}>Cancelar</Button>}
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground rounded-lg border border-border bg-muted/40 px-3 py-2">Esta campanha não está ativa: não recebe lançamentos novos.</p>
      )}

      <div className="rounded-2xl border border-border bg-card divide-y divide-border">
        {entries.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nenhum lançamento nesta campanha.</p>}
        {entries.map((e) => {
          const m = byId.get(e.member_id)
          return (
            <div key={e.id} className="p-3 md:px-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate">{m ? memberLabel(m) : e.agency || 'Agente'}</p>
                <p className="text-xs text-muted-foreground">{formatDay(e.reference_date)} · {e.description}</p>
                {e.status === 'rejected' && <p className="text-xs text-destructive">Motivo da recusa: {e.rejection_reason}</p>}
              </div>
              <span className="text-sm font-bold tabular-nums text-foreground">{formatPoints(e.points)}</span>
              <StatusBadge status={e.status} />
              <div className="flex gap-1">
                {e.status !== 'approved' && !e.reversal_of && campaign.is_active && (
                  <Button size="sm" variant="ghost" title="Editar" onClick={() => { setEditing(e); setMemberId(e.member_id); setFormKey((k) => k + 1); window.scrollTo(0, 0) }}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                )}
                {e.status !== 'approved' && (
                  <Button size="sm" variant="ghost" title="Excluir" disabled={pending}
                    onClick={() => { if (window.confirm('Excluir este lançamento?')) run(() => deletePointsEntry(e.id), 'Lançamento excluído.') }}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
                {e.status === 'approved' && !e.reversal_of && !reversed.has(e.id) && (
                  <Button size="sm" variant="ghost" onClick={() => { setReversing(e.id); setReason('') }}>
                    <Undo2 className="w-4 h-4" /> Estornar
                  </Button>
                )}
              </div>
              {reversing === e.id && (
                <div className="w-full flex flex-wrap gap-2">
                  <Input value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Motivo do estorno" className="flex-1 min-w-52" />
                  <Button size="sm" disabled={pending || !reason.trim()}
                    onClick={() => run(() => reversePointsEntry(e.id, reason), 'Estorno enviado para aprovação.', () => setReversing(null))}>
                    Enviar estorno
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setReversing(null)}>Cancelar</Button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
