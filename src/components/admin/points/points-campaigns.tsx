'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  deletePointsCampaign, deletePointsGoal, savePointsCampaign, savePointsGoal,
  setActivePointsCampaign, setPointsCampaignVisibility,
} from '@/app/actions/points'
import { formatDay, formatPoints, type PointsCampaign, type PointsGoal } from '@/lib/points'

export function PointsCampaigns({ campaigns, selected, goals }: {
  campaigns: PointsCampaign[]
  selected: PointsCampaign | null
  goals: PointsGoal[]
}) {
  const [pending, start] = useTransition()
  // null = fechado; 'new' = criando.
  const [campaignForm, setCampaignForm] = useState<PointsCampaign | 'new' | null>(campaigns.length ? null : 'new')
  const [goalForm, setGoalForm] = useState<PointsGoal | 'new' | null>(null)

  function run(action: () => Promise<{ error?: string }>, ok: string, after?: () => void) {
    start(async () => {
      const res = await action()
      if (res.error) { toast.error(res.error); return }
      toast.success(ok)
      after?.()
    })
  }

  const editing = campaignForm === 'new' ? null : campaignForm
  const goal = goalForm === 'new' ? null : goalForm

  return (
    <div className="space-y-6">
      {selected && campaignForm === null && (
        <section className="rounded-2xl border border-border bg-card p-4 md:p-5 space-y-3">
          <div>
            <h3 className="font-semibold text-foreground">{selected.name}</h3>
            <p className="text-sm text-muted-foreground">
              {formatDay(selected.start_date)} a {formatDay(selected.end_date)} · {selected.is_active ? 'Ativa' : 'Inativa'} ·{' '}
              {selected.visible_to_agents ? 'Visível para os agentes' : 'Oculta para os agentes'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={selected.is_active ? 'outline' : 'default'} disabled={pending}
              onClick={() => run(() => setActivePointsCampaign(selected.id, !selected.is_active), selected.is_active ? 'Campanha desativada.' : 'Campanha ativada.')}>
              {selected.is_active ? 'Desativar' : 'Ativar campanha'}
            </Button>
            <Button size="sm" variant="outline" disabled={pending}
              onClick={() => {
                const show = !selected.visible_to_agents
                if (show && !window.confirm('Os agentes passarão a ver esta campanha, os prêmios e os próprios pontos. Continuar?')) return
                run(() => setPointsCampaignVisibility(selected.id, show), show ? 'Liberada para os agentes.' : 'Ocultada dos agentes.')
              }}>
              {selected.visible_to_agents ? <><EyeOff className="w-4 h-4" /> Ocultar dos agentes</> : <><Eye className="w-4 h-4" /> Mostrar aos agentes</>}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCampaignForm(selected)}><Pencil className="w-4 h-4" /> Editar</Button>
            <Button size="sm" variant="ghost" disabled={pending}
              onClick={() => { if (window.confirm(`Excluir a campanha "${selected.name}"?`)) run(() => deletePointsCampaign(selected.id), 'Campanha excluída.') }}>
              <Trash2 className="w-4 h-4" /> Excluir
            </Button>
          </div>
        </section>
      )}

      {campaignForm === null ? (
        <Button variant="outline" onClick={() => setCampaignForm('new')}><Plus className="w-4 h-4" /> Nova campanha</Button>
      ) : (
        <form
          key={editing?.id ?? 'new'}
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            run(() => savePointsCampaign(editing?.id ?? null, data), 'Campanha salva.', () => setCampaignForm(null))
          }}
          className="rounded-2xl border border-border bg-card p-4 md:p-5 space-y-4"
        >
          <h3 className="font-semibold text-foreground">{editing ? 'Editar campanha' : 'Nova campanha'}</h3>
          <div className="grid gap-4 sm:grid-cols-[1fr_170px_170px]">
            <div className="space-y-1.5">
              <Label htmlFor="name">Nome</Label>
              <Input id="name" name="name" required defaultValue={editing?.name ?? '#TamoJuntoLV'} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="start_date">Início</Label>
              <Input id="start_date" name="start_date" type="date" required defaultValue={editing?.start_date ?? ''} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="end_date">Fim</Label>
              <Input id="end_date" name="end_date" type="date" required defaultValue={editing?.end_date ?? ''} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rules">Regulamento</Label>
            <Textarea id="rules" name="rules" rows={6} defaultValue={editing?.rules ?? ''} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="banner">Banner {editing?.banner_url ? '(envie para substituir)' : ''}</Label>
            <Input id="banner" name="banner" type="file" accept="image/*,.heic,.heif" />
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" name="show_ranking" defaultChecked={editing?.show_ranking} className="w-4 h-4" />
            O agente vê o ranking
          </label>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" name="allow_self_approval" defaultChecked={editing?.allow_self_approval} className="w-4 h-4" />
            Quem lançou pode aprovar o próprio lançamento
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>Salvar</Button>
            {campaigns.length > 0 && <Button type="button" variant="outline" onClick={() => setCampaignForm(null)}>Cancelar</Button>}
          </div>
        </form>
      )}

      {selected && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-foreground">Metas e prêmios</h3>
            {goalForm === null && <Button size="sm" variant="outline" onClick={() => setGoalForm('new')}><Plus className="w-4 h-4" /> Nova meta</Button>}
          </div>

          {goalForm !== null && (
            <form
              key={goal?.id ?? 'new'}
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                run(() => savePointsGoal(selected.id, goal?.id ?? null, data), 'Meta salva.', () => setGoalForm(null))
              }}
              className="rounded-2xl border border-border bg-card p-4 md:p-5 space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
                <div className="space-y-1.5">
                  <Label htmlFor="goal_points">Pontos necessários</Label>
                  <Input id="goal_points" name="points" type="number" min={1} step={1} required defaultValue={goal?.points ?? ''} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prize_name">Prêmio</Label>
                  <Input id="prize_name" name="prize_name" required defaultValue={goal?.prize_name ?? ''} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prize_description">Descrição</Label>
                <Textarea id="prize_description" name="prize_description" rows={3} defaultValue={goal?.prize_description ?? ''} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="image">Foto {goal?.image_url ? '(envie para substituir)' : ''}</Label>
                <Input id="image" name="image" type="file" accept="image/*,.heic,.heif" />
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={pending}>Salvar</Button>
                <Button type="button" variant="outline" onClick={() => setGoalForm(null)}>Cancelar</Button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-border bg-card divide-y divide-border">
            {goals.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nenhuma meta cadastrada.</p>}
            {goals.map((g) => (
              <div key={g.id} className="p-3 md:px-4 flex items-center gap-3">
                {g.image_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={g.image_url} alt="" className="w-12 h-12 rounded-lg object-cover shrink-0" />
                  : <span className="w-12 h-12 rounded-lg bg-muted shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground truncate">{g.prize_name}</p>
                  <p className="text-xs text-muted-foreground">{formatPoints(g.points)} pontos</p>
                </div>
                <Button size="sm" variant="ghost" title="Editar" onClick={() => setGoalForm(g)}><Pencil className="w-4 h-4" /></Button>
                <Button size="sm" variant="ghost" title="Excluir" disabled={pending}
                  onClick={() => { if (window.confirm(`Excluir a meta "${g.prize_name}"?`)) run(() => deletePointsGoal(g.id), 'Meta excluída.') }}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
