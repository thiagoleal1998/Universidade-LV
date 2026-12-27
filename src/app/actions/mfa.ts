'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSessionUser } from '@/lib/session-user'
import { rdLoginMfaCode } from '@/lib/rdstation'
import {
  MFA_OK_COOKIE,
  MFA_OK_MAX_AGE_SECONDS,
  TRUSTED_DEVICE_COOKIE,
  TRUSTED_DEVICE_MAX_AGE_SECONDS,
  createMfaCode,
  trustThisDevice,
  verifyMfaCodeForUser,
} from '@/lib/mfa'

async function redirectForRole(userId: string): Promise<never> {
  const adminClient = createAdminClient()
  const { data: profile } = await adminClient.from('profiles').select('role').eq('id', userId).single()
  redirect(profile?.role === 'admin' || profile?.role === 'collaborator' ? '/admin' : '/dashboard')
}

// Chamado pelo login() (auth.ts) e pela própria página /verify-2fa (quando o
// mfa_ok expirou no meio de uma sessão ainda válida do Supabase, sem passar
// de novo pelo formulário de senha) — único ponto que de fato gera e manda
// o código, pra não duplicar a lógica de cooldown/envio em dois lugares.
export async function sendMfaCodeToUser(userId: string, email: string, name: string): Promise<{ error?: string }> {
  const result = await createMfaCode(userId)
  if ('error' in result) return { error: result.error }
  rdLoginMfaCode(email, name, result.code)
  return {}
}

export async function resendMfaCode(): Promise<{ error?: string; success?: true }> {
  const user = await getSessionUser()
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' }

  const adminClient = createAdminClient()
  const { data: profile } = await adminClient.from('profiles').select('full_name').eq('id', user.id).single()

  const result = await sendMfaCodeToUser(user.id, user.email ?? '', profile?.full_name ?? '')
  if (result.error) return { error: result.error }
  return { success: true }
}

export async function verifyMfaCode(_state: unknown, formData: FormData) {
  const user = await getSessionUser()
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' }

  const code = (formData.get('code') as string | null)?.trim() ?? ''
  const rememberDevice = formData.get('remember_device') === 'on'

  if (!/^\d{6}$/.test(code)) return { error: 'Digite os 6 dígitos do código.' }

  const result = await verifyMfaCodeForUser(user.id, code)
  if ('error' in result) return { error: result.error }

  const jar = await cookies()
  jar.set(MFA_OK_COOKIE, '1', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MFA_OK_MAX_AGE_SECONDS,
  })

  if (rememberDevice) {
    const token = await trustThisDevice(user.id)
    jar.set(TRUSTED_DEVICE_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: TRUSTED_DEVICE_MAX_AGE_SECONDS,
    })
  }

  await redirectForRole(user.id)
}
