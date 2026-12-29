'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCheck, ListPlus, Medal, Settings2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PointsEntries } from './points-entries'
import { PointsApprovals } from './points-approvals'
import { PointsCampaigns } from './points-campaigns'
import { PointsRanking } from './points-ranking'
import type { PointsAward, PointsCampaign, PointsEntry, PointsGoal, PointsMember } from '@/lib/points'

type Tab = 'lancamentos' | 'aprovacoes' | 'campanhas' | 'ranking'

export function PointsAdmin({ userId, isAdmin, canLaunch, canManage, campaigns, selected, members, entries, goals, awards }: {
  userId: string
  isAdmin: boolean
  canLaunch: boolean
  canManage: boolean
  campaigns: PointsCampaign[]
  selected: PointsCampaign | null
  members: PointsMember[]
  entries: PointsEntry[]
  goals: PointsGoal[]
  awards: PointsAward[]
}) {
  const router = useRouter()
  const pending = entries.filter((e) => e.status === 'pending').length
  const tabs = [
    { id: 'lancamentos' as const, label: 'Lançamentos', icon: ListPlus, show: canLaunch },
    { id: 'aprovacoes' as const, label: `Aprovações${pending ? ` (${pending})` : ''}`, icon: CheckCheck, show: canManage },
    { id: 'campanhas' as const, label: 'Campanhas e prêmios', icon: Settings2, show: canManage },
    { id: 'ranking' as const, label: 'Ranking e entregas', icon: Medal, show: canManage },
  ].filter((t) => t.show)

  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? 'lancamentos')

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex gap-1 p-1 bg-muted rounded-xl flex-wrap">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                tab === id ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </div>

        {campaigns.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Campanha
            <select
              value={selected?.id ?? ''}
              onChange={(e) => router.push(`/admin/pontos?campanha=${e.target.value}`)}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.is_active ? ' (ativa)' : ''}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {tab === 'lancamentos' && <PointsEntries campaign={selected} members={members} entries={entries} />}
      {tab === 'aprovacoes' && (
        <PointsApprovals
          userId={userId}
          canApproveOwn={isAdmin || !!selected?.allow_self_approval}
          members={members}
          entries={entries}
        />
      )}
      {tab === 'campanhas' && <PointsCampaigns campaigns={campaigns} selected={selected} goals={goals} />}
      {tab === 'ranking' && (
        <PointsRanking campaign={selected} members={members} entries={entries} goals={goals} awards={awards} />
      )}
    </>
  )
}
