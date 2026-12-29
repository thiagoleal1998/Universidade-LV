'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { setPointsAwardDelivered } from '@/app/actions/points'
import {
  buildRanking, formatPoints, toCsv,
  type PointsAward, type PointsCampaign, type PointsEntry, type PointsGoal, type PointsMember, type RankingGroup,
} from '@/lib/points'
import { cn } from '@/lib/utils'

const GROUPS: { id: RankingGroup; label: string }[] = [
  { id: 'agent', label: 'Por agente' },
  { id: 'agency', label: 'Por agência' },
  { id: 'uf', label: 'Por UF' },
]

export function PointsRanking({ campaign, members, entries, goals, awards }: {
  campaign: PointsCampaign | null
  members: PointsMember[]
  entries: PointsEntry[]
  goals: PointsGoal[]
  awards: PointsAward[]
}) {
  const [group, setGroup] = useState<RankingGroup>('agent')
  const [pending, start] = useTransition()
  if (!campaign) return <p className="text-sm text-muted-foreground">Nenhuma campanha cadastrada.</p>

  const rows = buildRanking(entries, members, group)
  const memberById = new Map(members.map((m) => [m.id, m]))
  const goalById = new Map(goals.map((g) => [g.id, g]))

  function download() {
    const label = GROUPS.find((g) => g.id === group)!.label.replace('Por ', '')
    const csv = toCsv(['Posição', label, 'Detalhe', 'Pontos'], rows.map((r, i) => [i + 1, r.label, r.detail, r.points]))
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `ranking-${group}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {GROUPS.map((g) => (
            <Button key={g.id} size="sm" variant={group === g.id ? 'default' : 'outline'} onClick={() => setGroup(g.id)}>{g.label}</Button>
          ))}
          <Button size="sm" variant="ghost" disabled={!rows.length} onClick={download} className="ml-auto"><Download className="w-4 h-4" /> Exportar CSV</Button>
        </div>
        <div className="rounded-2xl border border-border bg-card divide-y divide-border">
          {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">Ainda não há pontos aprovados.</p>}
          {rows.map((r, i) => (
            <div key={r.key} className="p-3 md:px-4 flex items-center gap-3">
              <span className={cn('w-8 text-sm font-bold tabular-nums', i < 3 ? 'text-amber-500' : 'text-muted-foreground')}>{i + 1}º</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate">{r.label}</p>
                {r.detail && <p className="text-xs text-muted-foreground truncate">{r.detail}</p>}
              </div>
              <span className="text-sm font-bold tabular-nums text-foreground">{formatPoints(r.points)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold text-foreground">Entregas de prêmios</h3>
        <div className="rounded-2xl border border-border bg-card divide-y divide-border">
          {awards.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nenhum prêmio conquistado ainda.</p>}
          {awards.map((a) => {
            const m = memberById.get(a.member_id)
            return (
              <div key={a.id} className="p-3 md:px-4 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground truncate">{m?.full_name || 'Agente'}{m?.company ? ` · ${m.company}` : ''}</p>
                  <p className="text-xs text-muted-foreground">{goalById.get(a.goal_id)?.prize_name}</p>
                </div>
                <span className={cn('text-xs font-semibold', a.delivered_at ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
                  {a.delivered_at ? 'Entregue' : 'A entregar'}
                </span>
                <Button size="sm" variant="outline" disabled={pending}
                  onClick={() => start(async () => {
                    const res = await setPointsAwardDelivered(a.id, !a.delivered_at)
                    if (res.error) toast.error(res.error)
                  })}>
                  {a.delivered_at ? 'Desfazer' : 'Marcar como entregue'}
                </Button>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
