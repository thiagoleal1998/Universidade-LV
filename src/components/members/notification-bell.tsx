'use client'

import { useState, useTransition, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { Bell, BellPlus, BellOff, ClipboardCheck, Star, Megaphone, Video, BookOpen, Bug, UserPlus, MessageSquare, Lock, CheckCircle2, XCircle, Trophy } from 'lucide-react'
import { toast } from 'sonner'
import { getNotifications, markAllNotificationsRead } from '@/app/actions/notifications'
import type { Notification } from '@/app/actions/notifications'
import { cn } from '@/lib/utils'
import { formatDistanceToNow } from '@/lib/time'
import { isPushSupported, getExistingSubscription, enablePushNotifications } from '@/lib/push-client'

function NotifIcon({ type }: { type: string }) {
  const base = 'w-7 h-7 rounded-lg flex items-center justify-center shrink-0'
  if (type === 'task_submitted')
    return <div className={cn(base, 'bg-amber-500/15')}><ClipboardCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /></div>
  if (type === 'task_graded')
    return <div className={cn(base, 'bg-green-500/15')}><Star className="w-3.5 h-3.5 text-green-600 dark:text-green-400" /></div>
  if (type === 'points' || type === 'points_goal')
    return <div className={cn(base, 'bg-amber-500/15')}><Trophy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /></div>
  if (type === 'announcement')
    return <div className={cn(base, 'bg-blue-500/15')}><Megaphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" /></div>
  if (type === 'new_feedback')
    return <div className={cn(base, 'bg-violet-500/15')}><Bug className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /></div>
  if (type === 'new_member_pending')
    return <div className={cn(base, 'bg-emerald-500/15')}><UserPlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /></div>
  if (type === 'feedback_update')
    return <div className={cn(base, 'bg-violet-500/15')}><MessageSquare className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /></div>
  if (type === 'new_training' || type === 'training_replay')
    return <div className={cn(base, 'bg-purple-500/15')}><Video className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" /></div>
  if (type === 'training_access_requested' || type === 'famtour_access_requested')
    return <div className={cn(base, 'bg-amber-500/15')}><Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /></div>
  if (type === 'training_access_approved' || type === 'famtour_access_approved')
    return <div className={cn(base, 'bg-green-500/15')}><CheckCircle2 className="w-3.5 h-3.5 text-green-600 dark:text-green-400" /></div>
  if (type === 'training_access_denied' || type === 'famtour_access_denied')
    return <div className={cn(base, 'bg-red-500/15')}><XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" /></div>
  return <div className={cn(base, 'bg-primary/10')}><BookOpen className="w-3.5 h-3.5 text-primary" /></div>
}

export function NotificationBell({
  unreadCount: initialCount,
  placement = 'header',
  isAdmin = false,
  redirectFeedbackToAdmin,
  triggerClassName,
}: {
  unreadCount: number
  placement?: 'header' | 'sidebar'
  isAdmin?: boolean
  // Admin/colaborador que estiver navegando em /dashboard (área do aluno) também
  // deve permanecer no ambiente de colaborador ao clicar numa notificação de
  // chamado — independente de onde o sino está montado (diferente de `isAdmin`,
  // que reflete só o shell atual). Default: mesmo valor de `isAdmin` (cobre o
  // sino do próprio painel admin sem precisar passar de novo).
  redirectFeedbackToAdmin?: boolean
  // Sobrescreve as cores do botão-gatilho (não o painel) — usado quando o
  // sino é montado sobre um fundo colorido sólido (ex.: sidebar verde do
  // membro), onde as cores neutras padrão (text-muted-foreground etc.)
  // ficam com contraste ruim.
  triggerClassName?: string
}) {
  const feedbackToAdmin = redirectFeedbackToAdmin ?? isAdmin
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(initialCount)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loaded, setLoaded] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({})
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  // Notificação nativa do navegador/SO (Web Push). "denied" é o ÚNICO caso
  // sem retry possível por aqui (o navegador bloqueia reabrir o prompt
  // programaticamente) — qualquer outro erro (rede, servidor, etc.) volta
  // pra "offerable" e deixa clicar em Ativar de novo. Bug real corrigido
  // (v1.120.1): antes QUALQUER erro travava em "unavailable" pra sempre,
  // escondendo o botão sem dar nenhum jeito de tentar de novo — relatado
  // pelo Cesar, que teve um erro ao ativar e ficou sem opção nenhuma depois.
  const [pushState, setPushState] = useState<'checking' | 'unsupported' | 'denied' | 'offerable' | 'enabled'>('checking')
  const [enablingPush, setEnablingPush] = useState(false)

  async function checkPushState(guard?: () => boolean) {
    if (!isPushSupported() || typeof Notification === 'undefined') {
      if (!guard || guard()) setPushState('unsupported')
      return
    }
    if (Notification.permission === 'denied') {
      if (!guard || guard()) setPushState('denied')
      return
    }
    const sub = await getExistingSubscription()
    if (!guard || guard()) setPushState(sub ? 'enabled' : 'offerable')
  }

  useEffect(() => {
    let cancelled = false
    checkPushState(() => !cancelled)
    return () => { cancelled = true }
  }, [])

  async function handleEnablePush() {
    setEnablingPush(true)
    const r = await enablePushNotifications()
    setEnablingPush(false)
    if (r.error) {
      toast.error(r.error)
      // Só trava em "denied" se a permissão foi mesmo negada — qualquer
      // outro erro deixa tentar de novo, em vez de esconder o botão.
      setPushState(typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'denied' : 'offerable')
    } else {
      setPushState('enabled')
      toast.success('Notificações do navegador ativadas!')
    }
  }

  // Pra quando a pessoa foi nas configurações do navegador liberar
  // manualmente e volta pra tentar de novo sem recarregar a página.
  function handleRecheckPermission() {
    if (typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
      checkPushState()
    } else {
      toast.error('Ainda bloqueado. Confira as configurações de notificação do site no navegador.')
    }
  }

  const updatePosition = useCallback(() => {
    if (!buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    // Encolhe em telas bem estreitas (celulares antigos <336px) — nunca deixa
    // o painel estourar a largura da viewport, mesmo com a folga de 16px.
    const panelW = Math.min(320, window.innerWidth - 16)

    if (placement === 'sidebar') {
      // Abre para cima e para a direita do botão — mas nunca deixa passar da
      // borda direita da viewport. No desktop a sidebar é estreita e a tela é
      // larga, então isso nunca entrava em jogo; a sidebar mobile (drawer)
      // reaproveita esse mesmo placement, e em retrato o botão fica perto da
      // borda esquerda de uma tela estreita — sem esse teto, o painel abria
      // parcialmente fora da tela, cortado (chamado CLV-0018; em paisagem a
      // tela é larga o bastante pra caber mesmo sem o limite, por isso só
      // reproduzia em retrato).
      const left = Math.min(rect.right + 8, window.innerWidth - panelW - 8)
      setPanelStyle({
        position: 'fixed',
        left,
        bottom: window.innerHeight - rect.bottom,
        width: panelW,
        zIndex: 9999,
      })
    } else {
      // Abre abaixo alinhado à direita do botão
      const right = window.innerWidth - rect.right
      setPanelStyle({
        position: 'fixed',
        top: rect.bottom + 8,
        right: Math.max(right, 8),
        width: panelW,
        zIndex: 9999,
      })
    }
  }, [placement])

  useEffect(() => {
    if (!open) return
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)

    function handleClick(e: MouseEvent) {
      const target = e.target as Node
      if (
        buttonRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, updatePosition])

  function handleToggle() {
    if (!open && !loaded) {
      startTransition(async () => {
        const notifs = await getNotifications()
        setNotifications(notifs)
        setLoaded(true)
        if (count > 0) {
          markAllNotificationsRead()
          setCount(0)
        }
      })
    }
    setOpen((o) => !o)
  }

  const panel = open ? (
    <div
      ref={panelRef}
      style={panelStyle}
      className="bg-popover border border-border rounded-xl shadow-xl overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-border">
        <p className="text-sm font-semibold text-foreground">Notificações</p>
      </div>

      {pushState === 'offerable' && (
        <div className="px-4 py-2.5 border-b border-border bg-primary/5 flex items-center gap-2.5">
          <BellPlus className="w-4 h-4 text-primary shrink-0" />
          <p className="text-xs text-muted-foreground flex-1">Ative para receber avisos mesmo com a aba fechada.</p>
          <button
            onClick={handleEnablePush}
            disabled={enablingPush}
            className="text-xs font-medium text-primary hover:underline shrink-0 disabled:opacity-50"
          >
            {enablingPush ? 'Ativando...' : 'Ativar'}
          </button>
        </div>
      )}

      {pushState === 'denied' && (
        <div className="px-4 py-2.5 border-b border-border bg-amber-50 dark:bg-amber-950/30 space-y-1.5">
          <div className="flex items-center gap-2.5">
            <BellOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-xs text-amber-800 dark:text-amber-300 flex-1">Notificações bloqueadas neste navegador.</p>
          </div>
          <p className="text-[11px] text-amber-700/80 dark:text-amber-400/80 leading-snug">
            Clique no ícone de cadeado/informações ao lado do endereço do site, permita notificações e depois clique abaixo.
          </p>
          <button
            onClick={handleRecheckPermission}
            className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
          >
            Já ativei, tentar de novo
          </button>
        </div>
      )}

      {isPending ? (
        <p className="px-4 py-8 text-sm text-muted-foreground text-center">Carregando...</p>
      ) : notifications.length === 0 ? (
        <p className="px-4 py-8 text-sm text-muted-foreground text-center">
          Nenhuma notificação ainda.
        </p>
      ) : (
        <ul className="max-h-80 overflow-y-auto divide-y divide-border">
          {notifications.map((n) => (
            <li key={n.id}>
              <NotificationItem notification={n} onClose={() => setOpen(false)} isAdmin={isAdmin} redirectFeedbackToAdmin={feedbackToAdmin} />
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null

  return (
    // z-[9999] (mesmo valor do painel logo abaixo, via createPortal) — sem
    // isso, o sino fica sob o overlay de qualquer Dialog aberto (z-50,
    // src/components/ui/dialog.tsx) e um clique nele é absorvido pelo
    // overlay (fecha o modal em vez de abrir as notificações), em vez de
    // chegar ao botão. Bug real (relatado pelo Cesar): abrir um chamado no
    // modal de Feedback e clicar no sino pra ver uma notificação nova não
    // abria nada — o clique só fechava o chamado que já estava aberto.
    <div className="relative z-[9999]">
      <button
        ref={buttonRef}
        onClick={handleToggle}
        className={cn(
          'relative flex items-center justify-center w-8 h-8 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors',
          open && 'bg-muted text-foreground',
          triggerClassName,
        )}
        title="Notificações"
      >
        <Bell className={cn('w-4 h-4', count > 0 && !open && 'bell-ringing')} />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center px-0.5">
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      {typeof document !== 'undefined' && panel && createPortal(panel, document.body)}
    </div>
  )
}

function NotificationItem({
  notification: n,
  onClose,
  isAdmin = false,
  redirectFeedbackToAdmin = isAdmin,
}: {
  notification: Notification
  onClose: () => void
  isAdmin?: boolean
  redirectFeedbackToAdmin?: boolean
}) {
  const inner = (
    <div
      className={cn(
        'px-4 py-3 hover:bg-muted/50 transition-colors cursor-pointer',
        !n.read_at && 'bg-primary/5'
      )}
    >
      <div className="flex items-start gap-3">
        <NotifIcon type={n.type} />
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-1">
            <p className="text-sm font-medium text-foreground leading-tight">{n.title}</p>
            {!n.read_at && (
              <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1 shrink-0" />
            )}
          </div>
          {n.area_tag && (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-violet-600 dark:text-violet-400 bg-violet-500/10 rounded-full px-1.5 py-0.5 mt-1">
              🏷 {n.area_tag}
            </span>
          )}
          {n.body && (
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.body}</p>
          )}
          <p className="text-xs text-muted-foreground/60 mt-1">
            {formatDistanceToNow(n.created_at)}
          </p>
        </div>
      </div>
    </div>
  )

  if (n.link) {
    let href = n.link
    if (isAdmin) href = href.replace('/dashboard/comunidade/', '/admin/comunidade/')
    if (redirectFeedbackToAdmin) href = href.replace('/dashboard/feedback', '/admin/feedback')
    // `n=<timestamp>` força toda navegação a ser "nova" aos olhos do Next —
    // sem isso, clicar em duas notificações seguidas sobre o MESMO chamado
    // (ex.: duas respostas diferentes) faz a segunda virar um no-op: a URL de
    // destino já é idêntica à atual (mesmo ?report=), então nada navega e o
    // modal não reabre (bug real: "funcionou uma vez, depois para de abrir").
    href += (href.includes('?') ? '&' : '?') + 'n=' + Date.now()
    return (
      <Link href={href} onClick={onClose} className="block">
        {inner}
      </Link>
    )
  }

  return inner
}
