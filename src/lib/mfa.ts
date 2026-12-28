// Segundo fator de autenticação (2FA) — código de 6 dígitos por e-mail +
// "lembrar este aparelho por 14 dias", mesmo padrão de UX já usado pela
// própria RD Station. Sem 'use server' de propósito (helper puro, não
// server action) — ver mesmo racional de src/lib/authz.ts.
import crypto from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'

export const MFA_OK_COOKIE = 'mfa_ok'
export const TRUSTED_DEVICE_COOKIE = 'tdv'

// Quanto tempo um código de 6 dígitos vale depois de enviado. 20min (não 10)
// porque o e-mail via RD Station pode demorar alguns minutos pra chegar —
// 10min reais de janela é apertado demais contando essa demora.
export const MFA_CODE_TTL_MS = 20 * 60 * 1000
// Quantas tentativas erradas um código aceita antes de ser invalidado —
// 1.000.000 de combinações / 5 tentativas é inviável de forçar por brute force
// dentro da janela de 20 minutos acima.
export const MFA_MAX_ATTEMPTS = 5
// Intervalo mínimo entre reenvios — evita bombardear o e-mail do membro.
export const MFA_RESEND_COOLDOWN_MS = 30 * 1000
// "mfa_ok" marca que ESTA sessão de navegador já passou pelo código — expira
// sozinho depois de meio expediente de uso contínuo; passado isso, qualquer
// navegação pro painel pede o código de novo (mesmo com a sessão do Supabase
// ainda válida — reforço periódico deliberado, não é bug).
export const MFA_OK_MAX_AGE_SECONDS = 12 * 60 * 60
// "lembrar este aparelho" — mesma janela usada pela RD Station.
export const TRUSTED_DEVICE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60

// Permite pular o 2FA só em dev local, pra não quebrar os scripts de E2E
// existentes (scripts/e2e.mjs, agente verificador-visual) que logam pela
// UI de verdade e não têm como ler o código enviado por e-mail.
//
// Dupla trava, nenhuma delas é NODE_ENV: `npm run build && npm run start`
// (como o próprio e2e.mjs roda local) já deixa NODE_ENV=production mesmo
// numa máquina de dev — next start sempre seta isso sozinho, então checar
// NODE_ENV não distinguiria dev de produção aqui. Em vez disso, reaproveita
// o mesmo sinal que o projeto já usa pra essa distinção (ver auth/callback/
// route.ts): NEXT_PUBLIC_SITE_URL aponta pra localhost só em .env.local,
// nunca no .env real da VPS. Precisa do opt-in explícito NA VARIÁVEL *E*
// de estar em localhost — mesmo que MFA_TEST_BYPASS sobre por engano no
// .env da VPS, o domínio real mantém o bypass inerte lá.
export function isMfaBypassed(): boolean {
  return process.env.MFA_TEST_BYPASS === '1' && (process.env.NEXT_PUBLIC_SITE_URL ?? '').includes('localhost')
}

function sha256(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex')
}

// crypto.randomInt é CSPRNG (ao contrário de Math.random) — importante pra um
// código que protege login.
export function generateOtpCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')
}

export function generateDeviceToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export type CreateCodeResult = { code: string } | { error: string }

// Gera um código novo pro usuário, respeitando o cooldown de reenvio.
// NÃO envia o e-mail — quem chama decide o texto/evento RD Station.
export async function createMfaCode(userId: string): Promise<CreateCodeResult> {
  const adminClient = createAdminClient()

  const { data: last } = await adminClient
    .from('mfa_codes')
    .select('created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (last) {
    const elapsed = Date.now() - new Date(last.created_at).getTime()
    if (elapsed < MFA_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((MFA_RESEND_COOLDOWN_MS - elapsed) / 1000)
      return { error: `Aguarde ${waitSec}s para solicitar um novo código.` }
    }
  }

  const code = generateOtpCode()
  const { error } = await adminClient.from('mfa_codes').insert({
    user_id: userId,
    code_hash: sha256(code),
    expires_at: new Date(Date.now() + MFA_CODE_TTL_MS).toISOString(),
  })
  if (error) return { error: 'Não foi possível gerar o código. Tente novamente.' }

  return { code }
}

export type VerifyCodeResult = { success: true } | { error: string }

// Confere o código digitado contra o mais recente gerado pro usuário.
// Single-use: a linha é apagada em qualquer tentativa bem-sucedida.
export async function verifyMfaCodeForUser(userId: string, inputCode: string): Promise<VerifyCodeResult> {
  const adminClient = createAdminClient()

  const { data: row } = await adminClient
    .from('mfa_codes')
    .select('id, code_hash, attempts, expires_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!row) return { error: 'Nenhum código pendente. Solicite um novo.' }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await adminClient.from('mfa_codes').delete().eq('id', row.id)
    return { error: 'Código expirado. Solicite um novo.' }
  }
  if (row.attempts >= MFA_MAX_ATTEMPTS) {
    await adminClient.from('mfa_codes').delete().eq('id', row.id)
    return { error: 'Muitas tentativas incorretas. Solicite um novo código.' }
  }

  if (sha256(inputCode.trim()) !== row.code_hash) {
    await adminClient.from('mfa_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id)
    const remaining = MFA_MAX_ATTEMPTS - (row.attempts + 1)
    return { error: remaining > 0 ? `Código incorreto. Restam ${remaining} tentativa(s).` : 'Código incorreto. Solicite um novo.' }
  }

  await adminClient.from('mfa_codes').delete().eq('id', row.id)
  return { success: true }
}

// true quando o token (cru, lido do cookie) corresponde a um dispositivo
// confiável ainda válido do usuário. Atualiza last_seen_at de passagem.
export async function isTrustedDevice(userId: string, rawToken: string | undefined): Promise<boolean> {
  if (!rawToken) return false
  const adminClient = createAdminClient()
  const tokenHash = sha256(rawToken)

  const { data: row } = await adminClient
    .from('trusted_devices')
    .select('id, expires_at')
    .eq('user_id', userId)
    .eq('token_hash', tokenHash)
    .maybeSingle()

  if (!row || new Date(row.expires_at).getTime() < Date.now()) return false

  await adminClient.from('trusted_devices').update({ last_seen_at: new Date().toISOString() }).eq('id', row.id)
  return true
}

// Marca este aparelho como confiável por 14 dias — devolve o token CRU que
// quem chama grava no cookie (só o hash fica no banco).
export async function trustThisDevice(userId: string): Promise<string> {
  const token = generateDeviceToken()
  const adminClient = createAdminClient()
  await adminClient.from('trusted_devices').insert({
    user_id: userId,
    token_hash: sha256(token),
    expires_at: new Date(Date.now() + TRUSTED_DEVICE_MAX_AGE_SECONDS * 1000).toISOString(),
  })
  return token
}
