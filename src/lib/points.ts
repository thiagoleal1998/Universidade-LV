// Tipos e cálculos do sistema de pontos. Puro (sem imports de servidor):
// usado pelas actions, pelas páginas e pelos componentes client.

export type PointsStatus = 'pending' | 'approved' | 'rejected'

export type PointsCampaign = {
  id: string
  name: string
  start_date: string
  end_date: string
  rules: string
  banner_url: string
  is_active: boolean
  visible_to_agents: boolean
  show_ranking: boolean
  allow_self_approval: boolean
}

export type PointsGoal = {
  id: string
  campaign_id: string
  points: number
  prize_name: string
  prize_description: string
  image_url: string
}

export type PointsEntry = {
  id: string
  campaign_id: string
  member_id: string
  points: number
  reference_date: string
  description: string
  agency: string
  cnpj: string
  status: PointsStatus
  rejection_reason: string
  reversal_of: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type PointsAward = {
  id: string
  campaign_id: string
  member_id: string
  goal_id: string
  achieved_at: string
  delivered_at: string | null
}

export type PointsMember = {
  id: string
  full_name: string
  company: string
  cnpj: string
  uf: string
}

export const STATUS_LABELS: Record<PointsStatus, string> = {
  pending: 'Aguardando aprovação',
  approved: 'Aprovado',
  rejected: 'Recusado',
}

export function formatPoints(n: number): string {
  return n.toLocaleString('pt-BR')
}

/** 'AAAA-MM-DD' → 'DD/MM/AAAA', sem passar por Date (evita erro de fuso). */
export function formatDay(day: string): string {
  const [y, m, d] = day.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

export function totalsByMember(entries: Pick<PointsEntry, 'member_id' | 'points' | 'status'>[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const e of entries) {
    if (e.status !== 'approved') continue
    totals.set(e.member_id, (totals.get(e.member_id) ?? 0) + e.points)
  }
  return totals
}

export type RankingRow = { key: string; label: string; detail: string; points: number }
export type RankingGroup = 'agent' | 'agency' | 'uf'

export function buildRanking(
  entries: Pick<PointsEntry, 'member_id' | 'points' | 'status' | 'agency' | 'cnpj'>[],
  members: PointsMember[],
  group: RankingGroup
): RankingRow[] {
  const byId = new Map(members.map((m) => [m.id, m]))
  const rows = new Map<string, RankingRow>()

  for (const e of entries) {
    if (e.status !== 'approved') continue
    const member = byId.get(e.member_id)
    let key: string
    let label: string
    let detail = ''

    if (group === 'agent') {
      key = e.member_id
      label = member?.full_name || 'Sem nome'
      detail = member?.company ?? ''
    } else if (group === 'agency') {
      // CNPJ identifica a agência; sem ele, o nome (ignorando caixa e espaços).
      const digits = e.cnpj.replace(/\D/g, '')
      key = digits || e.agency.trim().toLowerCase() || 'sem-agencia'
      label = e.agency.trim() || 'Sem agência'
      detail = e.cnpj
    } else {
      const uf = member?.uf?.trim().toUpperCase() || ''
      key = uf || 'sem-uf'
      label = uf || 'Sem UF'
    }

    const row = rows.get(key)
    if (row) row.points += e.points
    else rows.set(key, { key, label, detail, points: e.points })
  }

  return [...rows.values()].sort((a, b) => b.points - a.points || a.label.localeCompare(b.label, 'pt-BR'))
}

export function nextGoal(goals: PointsGoal[], total: number): PointsGoal | null {
  return [...goals].sort((a, b) => a.points - b.points).find((g) => g.points > total) ?? null
}

/** CSV no formato que o Excel em pt-BR abre direto (BOM e ponto e vírgula). */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    let s = String(v)
    // Impede que um nome de agência/membro vire fórmula ao abrir a planilha.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return `"${s.replace(/"/g, '""')}"`
  }
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
}
