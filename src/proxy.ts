import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          // Descarta escritas que APAGAM a sessão (valor vazio): o
          // @supabase/ssr faz isso quando uma renovação de token falha, e uma
          // renovação concorrente que perde a corrida não pode deslogar o
          // usuário. Mesma proteção de `src/lib/supabase/server.ts` (v1.102.6).
          const safe = cookiesToSet.filter(({ name, value }) => !(name.startsWith('sb-') && value === ''))
          if (safe.length === 0) return
          safe.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          safe.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname

  // Server Action (POST com header `next-action`) NUNCA pode receber redirect
  // deste middleware. O cliente do Next espera o payload da action na resposta;
  // se vier um 307 pra outra rota, ele recebe HTML no lugar e derruba a aba
  // inteira ("This page couldn't load") em vez de mostrar um erro tratável.
  //
  // Bug real (v1.102.2): um diálogo que dispara várias actions em sequência
  // (EditMemberDialog) com o access_token perto de expirar causa disputa na
  // renovação — a primeira requisição rotaciona o refresh_token e as seguintes
  // chegam aqui com o token antigo, sem `user`. Nos logs: `POST 200` seguido
  // de `POST 307` no MESMO segundo. Só afetava sessão antiga (token precisando
  // renovar); em janela anônima, com login novo, nunca reproduzia.
  //
  // Deixar passar é seguro: toda action de mutação tem guard próprio
  // (requireAdmin/requireCapability/...) e devolve `{ error }`, que o cliente
  // exibe como toast — a segurança não depende deste middleware.
  const isServerAction = request.method === 'POST' && request.headers.has('next-action')

  // Checagem inline (não importa src/lib/mfa.ts) pra não arriscar puxar
  // `crypto`/adminClient pro runtime deste middleware — mesma dupla trava
  // de lá (ver mfa.ts: NODE_ENV não distingue dev local de produção aqui,
  // já que `next start` seta production nos dois; o sinal real é
  // NEXT_PUBLIC_SITE_URL apontar pra localhost, só em .env.local).
  const mfaBypassed = process.env.MFA_TEST_BYPASS === '1' && (process.env.NEXT_PUBLIC_SITE_URL ?? '').includes('localhost')

  // Rotas públicas: acessíveis sem autenticação
  const isPublic =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/register' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password' ||
    pathname === '/verify-2fa' ||
    pathname === '/sitemap.xml' ||
    pathname === '/robots.txt' ||
    pathname.startsWith('/auth/') ||
    // Callback OAuth2 da RD Station: recebido pelo navegador do admin logo após
    // autorizar o app na própria RD Station — não pode depender de sessão do
    // nosso app (a checagem de quem pode iniciar o fluxo já é manual/pontual).
    pathname.startsWith('/api/rdstation/') ||
    // Encurtador de link genérico (hoje só usado no e-mail de redefinição de
    // senha) — quem clica ainda não tem sessão nenhuma, é exatamente o caso de
    // uso que precisa ser público.
    pathname.startsWith('/r/')

  if (isPublic) {
    // Se já autenticado E já com 2FA confirmado, tentar acessar /login
    // redireciona direto pro painel. A raiz "/" continua mostrando a landing
    // page mesmo autenticado.
    //
    // Bug real corrigido: este redirect não checava `mfa_ok` — uma sessão com
    // senha válida mas 2FA pendente (cookie expirado após as 12h, ou nunca
    // verificado neste navegador) pulava direto pro /dashboard/admin, que por
    // sua vez jogava pro /verify-2fa SEM nunca passar pela tela de login de
    // verdade — e só `login()` (a submissão do formulário) gera e manda o
    // código por e-mail de forma determinística. O usuário relatou isso como
    // "caí direto na tela de código, sem nunca digitar e-mail/senha". Agora,
    // sem `mfa_ok` (e sem o bypass de teste), `/login` renderiza normalmente
    // — submeter o formulário de novo é o único caminho que garante o e-mail.
    if (user && pathname === '/login' && (request.cookies.get('mfa_ok')?.value || mfaBypassed)) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single()

      const redirectTo = profile?.role === 'admin' || profile?.role === 'collaborator' ? '/admin' : '/dashboard'
      return NextResponse.redirect(new URL(redirectTo, request.url))
    }
    return supabaseResponse
  }

  if (!user && !isServerAction) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // Segundo fator obrigatório (auditoria de segurança, item 10): sessão de
  // senha válida não basta pra navegar o painel/dashboard sem o código por
  // e-mail confirmado (cookie httpOnly setado só depois de verifyMfaCode()
  // ou de um dispositivo já confiável — src/lib/mfa.ts). Só verifica
  // PRESENÇA do cookie aqui (sem DB) — a emissão/consumo de verdade mora em
  // login()/verifyMfaCode(). Server Action nunca é redirecionada (mesmo
  // motivo do bloco acima) — fica a cargo do guard de cada action.
  if (user && !isServerAction && !mfaBypassed && (pathname.startsWith('/admin') || pathname.startsWith('/dashboard'))) {
    const mfaOk = request.cookies.get('mfa_ok')?.value
    if (!mfaOk) {
      return NextResponse.redirect(new URL('/verify-2fa', request.url))
    }
  }

  if (user && pathname.startsWith('/admin')) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active')
      .eq('id', user.id)
      .single()

    // Colaborador entra no painel (as páginas filtram o que ele pode ver),
    // mas precisa estar ativo — admin não exige active (comportamento original).
    const allowed =
      profile?.role === 'admin' ||
      (profile?.role === 'collaborator' && profile.active)

    if (!allowed && !isServerAction) {
      return NextResponse.redirect(new URL('/dashboard', request.url))
    }
  }

  if (user && pathname.startsWith('/dashboard')) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('active')
      .eq('id', user.id)
      .single()

    if ((!profile || !profile.active) && !isServerAction) {
      return NextResponse.redirect(new URL('/login?error=inactive', request.url))
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
      // Prefetch do Next NÃO passa por aqui. O Next pré-carrega todo <Link>
      // visível, e cada passagem pelo middleware chama `supabase.auth.getUser()`
      // — que RENOVA o token quando ele está vencendo. Com dezenas de prefetches
      // disparando juntos, várias renovações concorriam pelo mesmo
      // refresh_token; o Supabase rotaciona esse token, então as retardatárias
      // chegavam com um token já consumido e a sessão inteira era invalidada.
      // Sintoma: o usuário era deslogado no meio de um salvamento e a action
      // respondia "Apenas admins podem fazer isso" (v1.102.3).
      //
      // Seguro: prefetch é só pré-carregamento, e cada página protegida tem
      // guard próprio (`requireAdminPage`/`requireContentPage`/…), que continua
      // valendo quando a rota é realmente aberta.
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
}
