'use client'

import { useActionState, useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { verifyMfaCode, resendMfaCode } from '@/app/actions/mfa'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import type { Settings } from '@/lib/settings'
import { AuthShell } from '@/components/auth/auth-shell'
import { ShieldCheck } from 'lucide-react'

type VerifyState = { error?: string } | undefined

const RESEND_COOLDOWN_SECONDS = 30

export function Verify2faForm({ settings, messages, email }: { settings: Settings; messages: string[]; email: string }) {
  const [state, action, pending] = useActionState<VerifyState, FormData>(verifyMfaCode, undefined)
  const [remember, setRemember] = useState(true)
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS)
  const [isResending, startResend] = useTransition()

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000)
    return () => clearInterval(t)
  }, [cooldown])

  function handleResend() {
    if (cooldown > 0 || isResending) return
    startResend(async () => {
      const result = await resendMfaCode()
      if (result.error) toast.error(result.error)
      else {
        toast.success('Um novo código foi enviado para o seu e-mail.')
        setCooldown(RESEND_COOLDOWN_SECONDS)
      }
    })
  }

  return (
    <AuthShell settings={settings} messages={messages}>
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center mb-4">
            <ShieldCheck className="w-5 h-5 text-primary" />
          </div>
          <h2 className="text-2xl font-bold text-foreground">Verificação em duas etapas</h2>
          <p className="text-muted-foreground text-sm mt-1.5">
            Enviamos um código de 6 dígitos para <span className="font-medium text-foreground">{email}</span>. Ele vale por 20 minutos — o e-mail pode demorar alguns minutos para chegar.
          </p>
        </div>

        <form action={action} className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="code">Código de verificação</Label>
            <Input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              required
              autoFocus
              className="text-center text-2xl tracking-[0.5em] font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              name="remember_device"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="accent-primary w-4 h-4 shrink-0"
            />
            Lembrar este aparelho por 14 dias
          </label>

          {state?.error && (
            <p className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2.5">
              {state.error}
            </p>
          )}

          <Button type="submit" className="w-full gap-2" disabled={pending}>
            {pending ? <><Spinner className="w-4 h-4" /> Verificando...</> : 'Confirmar'}
          </Button>
        </form>

        <div className="mt-6 pt-6 border-t border-border text-center">
          <button
            type="button"
            onClick={handleResend}
            disabled={cooldown > 0 || isResending}
            className="text-sm text-primary hover:underline font-medium disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
          >
            {isResending ? 'Enviando...' : cooldown > 0 ? `Reenviar código (${cooldown}s)` : 'Reenviar código'}
          </button>
        </div>
      </div>
    </AuthShell>
  )
}
