import { Trophy } from 'lucide-react'
import { getPreviewAreaContext, requirePageCapability } from '@/lib/authz'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, getCampaignEntries, getPointsMembers } from '@/lib/points-data'
import { PointsAdmin } from '@/components/admin/points/points-admin'
import type { PointsAward, PointsCampaign, PointsGoal } from '@/lib/points'

export const metadata = { title: 'Pontos' }

export default async function AdminPointsPage({ searchParams }: { searchParams: Promise<{ campanha?: string }> }) {
  const ctx = await requirePageCapability(['pontos_lancar', 'pontos_gerir'])
  const view = await getPreviewAreaContext(ctx)
  const canLaunch = view.role === 'admin' || view.capabilities.includes('pontos_lancar')
  const canManage = view.role === 'admin' || view.capabilities.includes('pontos_gerir')

  const { campanha } = await searchParams
  const db = createAdminClient()
  const { data: campaignsData, error } = await db.from('points_campaigns').select('*').order('start_date', { ascending: false })
  if (error) throw new Error(error.message)
  const campaigns = (campaignsData ?? []) as PointsCampaign[]
  const selected = campaigns.find((c) => c.id === campanha) ?? campaigns.find((c) => c.is_active) ?? campaigns[0] ?? null

  const [members, entries, goalsRes, awards] = await Promise.all([
    getPointsMembers(),
    selected ? getCampaignEntries(selected.id) : [],
    selected ? db.from('points_goals').select('*').eq('campaign_id', selected.id).order('points') : null,
    selected
      ? fetchAll<PointsAward>((from, to) =>
          db.from('points_awards').select('*').eq('campaign_id', selected.id)
            .order('achieved_at', { ascending: false }).order('id').range(from, to))
      : [],
  ])

  return (
    <div className="p-4 md:p-8 max-w-6xl">
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-1">
          <Trophy className="w-6 h-6 text-primary" />
          <h2 className="text-2xl font-bold text-foreground">Pontos #TamoJuntoLV</h2>
        </div>
        <p className="text-sm text-muted-foreground">Lançamentos, aprovação, campanhas, prêmios e ranking.</p>
      </div>

      <PointsAdmin
        userId={ctx.userId}
        isAdmin={ctx.role === 'admin'}
        canLaunch={canLaunch}
        canManage={canManage}
        campaigns={campaigns}
        selected={selected}
        members={members}
        entries={entries}
        goals={(goalsRes?.data ?? []) as PointsGoal[]}
        awards={awards}
      />
    </div>
  )
}
