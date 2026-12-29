'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireCapability } from '@/lib/authz'
import { logActivity } from '@/lib/activity-log'
import { notifyUser } from '@/app/actions/notifications'
import { toWebP } from '@/lib/image'
import { fetchAll } from '@/lib/points-data'
import { formatPoints } from '@/lib/points'

const MEMBER_PAGE = '/dashboard/pontos'
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']

function refresh() {
  revalidatePath('/admin/pontos')
  revalidatePath(MEMBER_PAGE)
}

const text = (formData: FormData, key: string) => ((formData.get(key) as string) ?? '').trim()
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

// Cria/remove prêmios conquistados conforme o total aprovado de cada membro.
// Prêmio já entregue nunca é removido.
async function syncAwards(campaignId: string, memberIds?: string[]) {
  const db = createAdminClient()
  const [{ data: campaign }, { data: goals }] = await Promise.all([
    db.from('points_campaigns').select('is_active, visible_to_agents').eq('id', campaignId).single(),
    db.from('points_goals').select('id, points, prize_name').eq('campaign_id', campaignId),
  ])

  const entries = await fetchAll<{ member_id: string; points: number }>((from, to) => {
    let q = db.from('points_entries').select('member_id, points')
      .eq('campaign_id', campaignId).eq('status', 'approved')
    if (memberIds) q = q.in('member_id', memberIds)
    return q.order('id').range(from, to)
  })
  const awards = await fetchAll<{ id: string; member_id: string; goal_id: string; delivered_at: string | null }>((from, to) => {
    let q = db.from('points_awards').select('id, member_id, goal_id, delivered_at').eq('campaign_id', campaignId)
    if (memberIds) q = q.in('member_id', memberIds)
    return q.order('id').range(from, to)
  })

  const totals = new Map<string, number>()
  for (const e of entries) totals.set(e.member_id, (totals.get(e.member_id) ?? 0) + e.points)

  const goalById = new Map((goals ?? []).map((g) => [g.id, g]))
  const has = new Set(awards.map((a) => `${a.member_id}:${a.goal_id}`))

  const lost = awards.filter((a) => !a.delivered_at && (totals.get(a.member_id) ?? 0) < (goalById.get(a.goal_id)?.points ?? Infinity))
  if (lost.length) await db.from('points_awards').delete().in('id', lost.map((a) => a.id))

  for (const [memberId, total] of totals) {
    for (const goal of goals ?? []) {
      if (total < goal.points || has.has(`${memberId}:${goal.id}`)) continue
      const { error } = await db.from('points_awards').insert({ campaign_id: campaignId, member_id: memberId, goal_id: goal.id })
      // Erro aqui = outra aprovação simultânea já registrou: não avisa de novo.
      if (!error && campaign?.is_active && campaign.visible_to_agents) {
        await notifyUser(memberId, {
          type: 'points_goal',
          title: 'Você conquistou um prêmio! 🏆',
          body: goal.prize_name,
          link: MEMBER_PAGE,
        })
      }
    }
  }
}

// ── Financeiro: lançamentos ──────────────────────────────────────────────

async function readEntryForm(formData: FormData) {
  const memberId = text(formData, 'member_id')
  const points = Number(text(formData, 'points'))
  const referenceDate = text(formData, 'reference_date')
  const description = text(formData, 'description')

  if (!memberId) return { error: 'Escolha o agente.' }
  if (!Number.isInteger(points) || points <= 0 || points > 1_000_000) return { error: 'Informe os pontos (número inteiro maior que zero).' }
  if (!isDay(referenceDate)) return { error: 'Informe a data de referência.' }
  if (!description) return { error: 'Informe a descrição (ex.: número da reserva).' }

  const db = createAdminClient()
  const [{ data: member }, { data: campaign }] = await Promise.all([
    db.from('profiles').select('company, cnpj, role').eq('id', memberId).single(),
    db.from('points_campaigns').select('id, start_date, end_date').eq('is_active', true).maybeSingle(),
  ])
  if (!member || member.role === 'admin') return { error: 'Agente não encontrado.' }
  if (!campaign) return { error: 'Não há campanha ativa.' }
  if (referenceDate < campaign.start_date || referenceDate > campaign.end_date) {
    return { error: 'A data de referência está fora do período da campanha.' }
  }

  return {
    values: {
      campaign_id: campaign.id as string,
      member_id: memberId,
      points,
      reference_date: referenceDate,
      description,
      agency: (member.company ?? '') as string,
      cnpj: (member.cnpj ?? '') as string,
    },
  }
}

export async function createPointsEntry(formData: FormData) {
  const ctx = await requireCapability('pontos_lancar')
  if ('error' in ctx) return { error: ctx.error }

  const form = await readEntryForm(formData)
  if ('error' in form) return { error: form.error }

  const db = createAdminClient()
  const { error } = await db.from('points_entries').insert({ ...form.values, created_by: ctx.userId })
  if (error) return { error: error.message }

  logActivity(ctx, { action: 'create', entityType: 'pontos', entityLabel: form.values.description, detail: `${form.values.points} pontos` })
  refresh()
  return { success: true }
}

// Editar um lançamento pendente ou recusado o devolve para a fila.
export async function updatePointsEntry(id: string, formData: FormData) {
  const ctx = await requireCapability('pontos_lancar')
  if ('error' in ctx) return { error: ctx.error }

  const form = await readEntryForm(formData)
  if ('error' in form) return { error: form.error }

  const db = createAdminClient()
  const { data, error } = await db.from('points_entries')
    .update({
      ...form.values,
      status: 'pending',
      rejection_reason: '',
      decided_by: null,
      decided_at: null,
      // Quem editou passa a ser o autor (não pode aprovar o que escreveu).
      created_by: ctx.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id).neq('status', 'approved').is('reversal_of', null)
    .select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Este lançamento não pode mais ser editado.' }

  logActivity(ctx, { action: 'update', entityType: 'pontos', entityId: id, entityLabel: form.values.description, detail: `${form.values.points} pontos` })
  refresh()
  return { success: true }
}

export async function deletePointsEntry(id: string) {
  const ctx = await requireCapability('pontos_lancar')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  const { data, error } = await db.from('points_entries').delete()
    .eq('id', id).neq('status', 'approved').select('description, points')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Lançamento aprovado não pode ser excluído. Use o estorno.' }

  logActivity(ctx, { action: 'delete', entityType: 'pontos', entityId: id, entityLabel: data[0].description, detail: `${data[0].points} pontos` })
  refresh()
  return { success: true }
}

export async function reversePointsEntry(id: string, reason: string) {
  const ctx = await requireCapability('pontos_lancar')
  if ('error' in ctx) return { error: ctx.error }

  const why = reason.trim()
  if (!why) return { error: 'Informe o motivo do estorno.' }

  const db = createAdminClient()
  const { data: original } = await db.from('points_entries').select('*').eq('id', id).single()
  if (!original || original.status !== 'approved' || original.reversal_of) {
    return { error: 'Só é possível estornar um lançamento aprovado.' }
  }

  const { error } = await db.from('points_entries').insert({
    campaign_id: original.campaign_id,
    member_id: original.member_id,
    points: -original.points,
    reference_date: original.reference_date,
    description: `Estorno: ${why}`,
    agency: original.agency,
    cnpj: original.cnpj,
    reversal_of: original.id,
    created_by: ctx.userId,
  })
  if (error) return { error: error.code === '23505' ? 'Este lançamento já tem um estorno.' : error.message }

  logActivity(ctx, { action: 'create', entityType: 'pontos', entityId: id, entityLabel: original.description, detail: 'estorno solicitado' })
  refresh()
  return { success: true }
}

// ── Comercial/Marketing: aprovação ───────────────────────────────────────

// `updatedAt` garante que o aprovador decide sobre a versão que ele viu.
export type PointsDecisionItem = { id: string; updatedAt: string }

export async function decidePointsEntries(items: PointsDecisionItem[], approve: boolean, reason = '') {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }
  if (!items.length) return { error: 'Selecione ao menos um lançamento.' }
  if (items.length > 200) return { error: 'Aprove no máximo 200 por vez.' }
  const why = reason.trim()
  if (!approve && !why) return { error: 'Informe o motivo da recusa.' }

  const db = createAdminClient()
  let done = 0
  let own = 0
  const affected = new Map<string, Set<string>>()

  for (const item of items) {
    const { data: entry } = await db.from('points_entries')
      .select('campaign_id, created_by, points_campaigns(allow_self_approval, visible_to_agents)')
      .eq('id', item.id).single()
    if (!entry) continue

    type Flags = { allow_self_approval: boolean; visible_to_agents: boolean }
    const rel = entry.points_campaigns as unknown as Flags | Flags[] | null
    const flags = Array.isArray(rel) ? rel[0] : rel
    if (approve && ctx.role !== 'admin' && !flags?.allow_self_approval && entry.created_by === ctx.userId) { own++; continue }

    const now = new Date().toISOString()
    const { data } = await db.from('points_entries')
      .update({ status: approve ? 'approved' : 'rejected', rejection_reason: approve ? '' : why, decided_by: ctx.userId, decided_at: now })
      .eq('id', item.id).eq('status', 'pending').eq('updated_at', item.updatedAt)
      .select('member_id, campaign_id, points')
    const row = data?.[0]
    if (!row) continue
    done++

    if (approve) {
      const set = affected.get(row.campaign_id) ?? new Set<string>()
      set.add(row.member_id)
      affected.set(row.campaign_id, set)
      if (flags?.visible_to_agents) {
        await notifyUser(row.member_id, {
          type: 'points',
          title: row.points > 0 ? `Você ganhou ${formatPoints(row.points)} pontos` : `Estorno de ${formatPoints(-row.points)} pontos`,
          body: 'Veja seu extrato em Meus Pontos.',
          link: MEMBER_PAGE,
        })
      }
    }
  }

  for (const [campaignId, members] of affected) await syncAwards(campaignId, [...members])

  if (done) {
    logActivity(ctx, { action: 'toggle', entityType: 'pontos', entityLabel: `${done} lançamento(s)`, detail: approve ? 'aprovado' : `recusado: ${why}` })
  }
  refresh()

  if (!done) {
    return { error: own ? 'Você não pode aprovar lançamentos que você mesmo fez.' : 'Nada mudou: os lançamentos foram alterados ou já decididos. Atualize a página.' }
  }
  return { success: true, done, skipped: items.length - done }
}

// ── Comercial/Marketing: campanhas, metas e entregas ─────────────────────

async function uploadImage(file: File, folder: string): Promise<{ url: string } | { error: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!IMAGE_EXTS.includes(ext)) return { error: 'Envie uma imagem JPG, PNG, WEBP ou HEIC.' }

  let webp: File
  try {
    webp = await toWebP(file, { maxWidth: 1600, quality: 85 })
  } catch {
    return { error: 'Não foi possível processar esta imagem.' }
  }
  const db = createAdminClient()
  const path = `points/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.webp`
  const { error } = await db.storage.from('marketing-files').upload(path, webp, { contentType: webp.type })
  if (error) return { error: error.message }
  return { url: db.storage.from('marketing-files').getPublicUrl(path).data.publicUrl }
}

export async function savePointsCampaign(id: string | null, formData: FormData) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const name = text(formData, 'name')
  const start = text(formData, 'start_date')
  const end = text(formData, 'end_date')
  if (!name) return { error: 'Informe o nome da campanha.' }
  if (!isDay(start) || !isDay(end) || end < start) return { error: 'Informe um período válido.' }

  const values: Record<string, unknown> = {
    name,
    start_date: start,
    end_date: end,
    rules: text(formData, 'rules'),
    show_ranking: formData.get('show_ranking') === 'on',
    allow_self_approval: formData.get('allow_self_approval') === 'on',
  }

  const banner = formData.get('banner') as File | null
  if (banner && banner.size > 0) {
    const up = await uploadImage(banner, 'banners')
    if ('error' in up) return { error: up.error }
    values.banner_url = up.url
  }

  const db = createAdminClient()
  const { error } = id
    ? await db.from('points_campaigns').update(values).eq('id', id)
    : await db.from('points_campaigns').insert(values)
  if (error) return { error: error.message }

  logActivity(ctx, { action: id ? 'update' : 'create', entityType: 'pontos', entityId: id ?? undefined, entityLabel: name, detail: 'campanha' })
  refresh()
  return { success: true }
}

export async function setActivePointsCampaign(id: string, active: boolean) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  if (active) {
    const { error } = await db.from('points_campaigns').update({ is_active: false }).eq('is_active', true).neq('id', id)
    if (error) return { error: error.message }
  }
  const { data, error } = await db.from('points_campaigns').update({ is_active: active }).eq('id', id).select('name')
  if (error) return { error: error.message }

  logActivity(ctx, { action: 'toggle', entityType: 'pontos', entityId: id, entityLabel: data?.[0]?.name ?? id, detail: active ? 'campanha ativada' : 'campanha desativada' })
  refresh()
  // O item do menu do agente depende de haver campanha ativa.
  revalidatePath('/dashboard', 'layout')
  return { success: true }
}

export async function setPointsCampaignVisibility(id: string, visible: boolean) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  const { data, error } = await db.from('points_campaigns').update({ visible_to_agents: visible }).eq('id', id).select('name')
  if (error) return { error: error.message }

  logActivity(ctx, { action: 'toggle', entityType: 'pontos', entityId: id, entityLabel: data?.[0]?.name ?? id, detail: visible ? 'liberada aos agentes' : 'ocultada dos agentes' })
  refresh()
  revalidatePath('/dashboard', 'layout')
  return { success: true }
}

export async function deletePointsCampaign(id: string) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  const { data, error } = await db.from('points_campaigns').delete().eq('id', id).select('name')
  if (error) return { error: error.code === '23503' ? 'Esta campanha já tem lançamentos. Desative em vez de excluir.' : error.message }

  logActivity(ctx, { action: 'delete', entityType: 'pontos', entityId: id, entityLabel: data?.[0]?.name ?? id, detail: 'campanha' })
  refresh()
  revalidatePath('/dashboard', 'layout')
  return { success: true }
}

export async function savePointsGoal(campaignId: string, id: string | null, formData: FormData) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const points = Number(text(formData, 'points'))
  const prizeName = text(formData, 'prize_name')
  if (!Number.isInteger(points) || points <= 0) return { error: 'Informe a pontuação da meta.' }
  if (!prizeName) return { error: 'Informe o nome do prêmio.' }

  const values: Record<string, unknown> = {
    campaign_id: campaignId,
    points,
    prize_name: prizeName,
    prize_description: text(formData, 'prize_description'),
  }
  const image = formData.get('image') as File | null
  if (image && image.size > 0) {
    const up = await uploadImage(image, 'prizes')
    if ('error' in up) return { error: up.error }
    values.image_url = up.url
  }

  const db = createAdminClient()
  const { error } = id
    ? await db.from('points_goals').update(values).eq('id', id).eq('campaign_id', campaignId)
    : await db.from('points_goals').insert(values)
  if (error) return { error: error.message }

  await syncAwards(campaignId)
  logActivity(ctx, { action: id ? 'update' : 'create', entityType: 'pontos', entityId: id ?? undefined, entityLabel: prizeName, detail: `meta de ${points} pontos` })
  refresh()
  return { success: true }
}

export async function deletePointsGoal(id: string) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  const { count } = await db.from('points_awards').select('id', { count: 'exact', head: true })
    .eq('goal_id', id).not('delivered_at', 'is', null)
  if (count) return { error: 'Este prêmio já foi entregue a alguém e não pode ser excluído.' }

  const { data, error } = await db.from('points_goals').delete().eq('id', id).select('prize_name')
  if (error) return { error: error.message }

  logActivity(ctx, { action: 'delete', entityType: 'pontos', entityId: id, entityLabel: data?.[0]?.prize_name ?? id, detail: 'meta' })
  refresh()
  return { success: true }
}

export async function setPointsAwardDelivered(id: string, delivered: boolean) {
  const ctx = await requireCapability('pontos_gerir')
  if ('error' in ctx) return { error: ctx.error }

  const db = createAdminClient()
  const { error } = await db.from('points_awards')
    .update({ delivered_at: delivered ? new Date().toISOString() : null, delivered_by: delivered ? ctx.userId : null })
    .eq('id', id)
  if (error) return { error: error.message }

  logActivity(ctx, { action: 'toggle', entityType: 'pontos', entityId: id, entityLabel: 'Prêmio', detail: delivered ? 'entregue' : 'entrega desfeita' })
  refresh()
  return { success: true }
}
