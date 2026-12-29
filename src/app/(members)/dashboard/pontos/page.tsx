import { redirect } from 'next/navigation'
import { CheckCircle2, EyeOff, Gift, Trophy } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, getCampaignEntries, getPointsMembers } from '@/lib/points-data'
import {
  buildRanking, formatDay, formatPoints, nextGoal,
  type PointsCampaign, type PointsEntry, type PointsGoal,
} from '@/lib/points'

export const metadata = { title: 'Meus Pontos' }

export default async function MyPointsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // service_role com filtro explícito por user.id; a visibilidade é checada aqui.
  const db = createAdminClient()
  const [{ data: profile }, { data: campaignData }] = await Promise.all([
    db.from('profiles').select('role').eq('id', user.id).single(),
    db.from('points_campaigns').select('*').eq('is_active', true).maybeSingle(),
  ])
  const campaign = campaignData as PointsCampaign | null
  // Campanha oculta: só o admin abre, como prévia.
  if (!campaign || (!campaign.visible_to_agents && profile?.role !== 'admin')) redirect('/dashboard')

  const [{ data: goalsData }, entries] = await Promise.all([
    db.from('points_goals').select('*').eq('campaign_id', campaign.id).order('points'),
    fetchAll<PointsEntry>((from, to) =>
      db.from('points_entries').select('*')
        .eq('campaign_id', campaign.id).eq('member_id', user.id).eq('status', 'approved')
        .order('reference_date', { ascending: false }).order('id').range(from, to)),
  ])
  const goals = (goalsData ?? []) as PointsGoal[]
  const total = entries.reduce((sum, e) => sum + e.points, 0)
  const next = nextGoal(goals, total)
  const progress = next ? Math.max(0, Math.min(100, (total / next.points) * 100)) : goals.length ? 100 : 0

  // Só o top 10, sem CNPJ: nada além do necessário vai para o agente.
  const ranking = campaign.show_ranking
    ? buildRanking(await getCampaignEntries(campaign.id), await getPointsMembers(), 'agent').slice(0, 10)
    : []

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto space-y-6">
      {!campaign.visible_to_agents && (
        <p className="flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-600 dark:text-violet-400">
          <EyeOff className="w-4 h-4 shrink-0" /> Prévia: esta campanha ainda está oculta para os agentes.
        </p>
      )}

      {campaign.banner_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={campaign.banner_url} alt={campaign.name} className="w-full rounded-2xl" />
      )}

      <div>
        <h1 className="text-2xl font-bold text-foreground">{campaign.name}</h1>
        <p className="text-sm text-muted-foreground">{formatDay(campaign.start_date)} a {formatDay(campaign.end_date)}</p>
      </div>

      <section className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-amber-500/10 to-orange-400/5 p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"><Trophy className="w-5 h-5 text-amber-500" /> Seus pontos</div>
        <p className="text-5xl font-bold tabular-nums text-foreground">{formatPoints(total)}</p>
        {goals.length > 0 && (
          <>
            <div className="h-3 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-amber-500" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-sm text-muted-foreground">
              {next ? <>Faltam <strong className="text-foreground">{formatPoints(next.points - total)}</strong> pontos para {next.prize_name}.</> : 'Você conquistou todas as metas!'}
            </p>
          </>
        )}
      </section>

      {goals.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">Premiações</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {goals.map((g) => {
              const won = total >= g.points
              return (
                <article key={g.id} className="rounded-2xl border border-border bg-card overflow-hidden">
                  {g.image_url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={g.image_url} alt={g.prize_name} className="w-full h-40 object-cover" />
                    : <div className="w-full h-40 bg-muted flex items-center justify-center"><Gift className="w-10 h-10 text-muted-foreground" /></div>}
                  <div className="p-4 space-y-1">
                    <p className="text-xs font-semibold text-muted-foreground">{formatPoints(g.points)} pontos</p>
                    <h3 className="font-bold text-foreground">{g.prize_name}</h3>
                    {g.prize_description && <p className="text-sm text-muted-foreground whitespace-pre-line">{g.prize_description}</p>}
                    {won
                      ? <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="w-4 h-4" /> Conquistado</p>
                      : <p className="text-sm font-semibold text-amber-600 dark:text-amber-400">Faltam {formatPoints(g.points - total)} pontos</p>}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-foreground">Extrato</h2>
        <div className="rounded-2xl border border-border bg-card divide-y divide-border">
          {entries.length === 0 && <p className="p-4 text-sm text-muted-foreground">Você ainda não tem pontos nesta campanha.</p>}
          {entries.map((e) => (
            <div key={e.id} className="p-3 md:px-4 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground">{e.description}</p>
                <p className="text-xs text-muted-foreground">{formatDay(e.reference_date)}</p>
              </div>
              <span className={e.points > 0 ? 'text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400' : 'text-sm font-bold tabular-nums text-destructive'}>
                {e.points > 0 ? '+' : ''}{formatPoints(e.points)}
              </span>
            </div>
          ))}
        </div>
      </section>

      {ranking.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-foreground">Ranking</h2>
          <ol className="rounded-2xl border border-border bg-card divide-y divide-border">
            {ranking.map((r, i) => (
              <li key={r.key} className="p-3 md:px-4 flex items-center gap-3 text-sm">
                <span className="w-8 font-bold text-muted-foreground">{i + 1}º</span>
                <span className="flex-1 min-w-0 truncate text-foreground">{r.label}{r.detail ? ` · ${r.detail}` : ''}</span>
                <span className="font-bold tabular-nums text-foreground">{formatPoints(r.points)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {campaign.rules && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold text-foreground">Regulamento</h2>
          <p className="text-sm text-muted-foreground whitespace-pre-line">{campaign.rules}</p>
        </section>
      )}
    </div>
  )
}
