import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { getSessionUser } from '@/lib/session-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSettings } from '@/lib/settings'
import { MFA_OK_COOKIE } from '@/lib/mfa'
import { sendMfaCodeToUser } from '@/app/actions/mfa'
import { Verify2faForm } from '@/components/auth/verify-2fa-form'

export default async function Verify2faPage() {
  const user = await getSessionUser()
  if (!user) redirect('/login')

  const adminClient = createAdminClient()
  const { data: profile } = await adminClient.from('profiles').select('role, full_name').eq('id', user.id).single()
  const redirectTo = profile?.role === 'admin' || profile?.role === 'collaborator' ? '/admin' : '/dashboard'

  // Já verificado nesta sessão (mfa_ok ainda válido) — não faz sentido pedir
  // o código de novo, manda direto pro destino certo.
  const jar = await cookies()
  if (jar.get(MFA_OK_COOKIE)?.value) redirect(redirectTo)

  // Garante que exista um código pendente mesmo quando a pessoa chega aqui
  // sem ter acabado de passar pelo login() (ex.: mfa_ok expirou no meio de
  // uma sessão do Supabase ainda válida). Se já houver um código recente
  // (cooldown de reenvio), isso é ignorado em silêncio — o código já
  // enviado continua valendo.
  await sendMfaCodeToUser(user.id, user.email ?? '', profile?.full_name ?? '')

  const settings = await getSettings()
  const messages = settings.login_messages.split('\n').map((m) => m.trim()).filter(Boolean)

  return <Verify2faForm settings={settings} messages={messages} email={user.email ?? ''} />
}
