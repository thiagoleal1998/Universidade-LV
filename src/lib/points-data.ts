// Leituras do sistema de pontos com service_role. NÃO é arquivo de server
// actions (sem 'use server'): quem chama precisa ter passado pelo guard.
import { createAdminClient } from '@/lib/supabase/admin'
import type { PointsEntry, PointsMember } from '@/lib/points'

const PAGE = 1000

/** O PostgREST corta em 1000 linhas sem avisar; soma de pontos precisa de todas. */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const chunk = (data ?? []) as T[]
    rows.push(...chunk)
    if (chunk.length < PAGE) return rows
  }
}

export function getCampaignEntries(campaignId: string): Promise<PointsEntry[]> {
  const db = createAdminClient()
  return fetchAll<PointsEntry>((from, to) =>
    db.from('points_entries').select('*').eq('campaign_id', campaignId)
      .order('created_at', { ascending: false }).order('id').range(from, to)
  )
}

export function getPointsMembers(): Promise<PointsMember[]> {
  const db = createAdminClient()
  return fetchAll<PointsMember>((from, to) =>
    db.from('profiles').select('id, full_name, company, cnpj, uf')
      .in('role', ['member', 'collaborator'])
      .order('full_name').order('id').range(from, to)
  )
}
