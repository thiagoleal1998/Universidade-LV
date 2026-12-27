// Utilitários de autorização server-side (NÃO é arquivo de server actions —
// sem 'use server' de propósito, para não expor os helpers como endpoints).
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { getSessionUser } from '@/lib/session-user'
import { createAdminClient } from '@/lib/supabase/admin'
import { CAPABILITIES, type Capability } from '@/lib/capabilities'
import { PREVIEW_COOKIE } from '@/lib/preview'
import { ACCESS_REVIEWER_AREA_NAME } from '@/lib/access-lock'
import { isUuid } from '@/lib/slug'
import { isMfaBypassed } from '@/lib/mfa'

// Contexto de autorização do painel /admin. Admin tem todas as capacidades;
// colaborador tem as da sua área (collaborator_areas.capabilities). Member ou
// colaborador sem área/inativo → null (sem acesso ao painel).
export type AdminContext = {
  userId: string
  role: 'admin' | 'collaborator'
  areaId: string | null // null para admin
  capabilities: Capability[]
}

export async function getAdminContext(): Promise<AdminContext | null> {
  // getSessionUser (não `supabase.auth.getUser()` direto): em Server Actions o
  // client de cookies às vezes responde "Auth session missing" mesmo com o
  // cookie de sessão íntegro e no prazo — ver src/lib/session-user.ts.
  const user = await getSessionUser()
  if (!user) return null

  // Segundo fator obrigatório (auditoria de segurança, item 10): sem o
  // cookie httpOnly que só é setado depois de verifyMfaCode()/dispositivo
  // confiável (src/lib/mfa.ts), trata como sem contexto admin — fecha o
  // caminho de alguém com senha válida mas 2FA pendente chamar uma Server
  // Action admin/colaborador direto, contornando a tela /verify-2fa (que só
  // bloqueia navegação GET, não POST de action — ver proxy.ts).
  if (!isMfaBypassed()) {
    const jar = await cookies()
    if (!jar.get('mfa_ok')?.value) return null
  }

  const adminClient = createAdminClient()
  const { data: profile } = await adminClient
    .from('profiles')
    .select('role, active, collaborator_area_id')
    .eq('id', user.id)
    .single()

  if (!profile) return null

  if (profile.role === 'admin') {
    return { userId: user.id, role: 'admin', areaId: null, capabilities: [...CAPABILITIES] }
  }

  if (profile.role === 'collaborator' && profile.active && profile.collaborator_area_id) {
    const { data: area } = await adminClient
      .from('collaborator_areas')
      .select('capabilities')
      .eq('id', profile.collaborator_area_id)
      .single()
    if (!area) return null

    const caps = (area.capabilities ?? []).filter((c: string): c is Capability =>
      (CAPABILITIES as readonly string[]).includes(c)
    )
    return { userId: user.id, role: 'collaborator', areaId: profile.collaborator_area_id, capabilities: caps }
  }

  return null
}

export async function requireAdmin(): Promise<AdminContext | { error: string }> {
  const ctx = await getAdminContext()
  if (!ctx || ctx.role !== 'admin') return { error: 'Apenas admins podem fazer isso.' }
  return ctx
}

export async function requireCapability(cap: Capability): Promise<AdminContext | { error: string }> {
  const ctx = await getAdminContext()
  if (!ctx) return { error: 'Sem permissão.' }
  if (ctx.role === 'admin') return ctx
  if (!ctx.capabilities.includes(cap)) return { error: 'Sua área não tem permissão para isso.' }
  return ctx
}

export async function requireAnyCapability(caps: Capability[]): Promise<AdminContext | { error: string }> {
  const ctx = await getAdminContext()
  if (!ctx) return { error: 'Sem permissão.' }
  if (ctx.role === 'admin') return ctx
  if (!caps.some((c) => ctx.capabilities.includes(c))) return { error: 'Sua área não tem permissão para isso.' }
  return ctx
}

// Capacidade + posse: admin passa sempre; colaborador precisa da capacidade E
// o conteúdo precisa pertencer à área dele (owner_area_id). Conteúdo global
// (owner_area_id null) é só do admin.
export async function requireContentAccess(
  cap: Capability,
  ownerAreaId: string | null
): Promise<AdminContext | { error: string }> {
  const ctx = await requireCapability(cap)
  if ('error' in ctx) return ctx
  if (ctx.role === 'admin') return ctx
  if (ownerAreaId !== ctx.areaId) return { error: 'Este conteúdo pertence a outra área.' }
  return ctx
}

// Quem pode aprovar/negar uma solicitação de acesso a conteúdo exclusivo
// (treinamento OU famtour): admin OU colaborador ativo da área
// "Promotor Interno" — público FIXO, independente de quem é dono do
// conteúdo sendo solicitado (não usa requireContentAccess/owner_area_id de
// propósito). Precisa apontar pro MESMO público de notifyAccessReviewers
// (notifications.ts) — os dois leem ACCESS_REVIEWER_AREA_NAME de
// access-lock.ts —, senão quem recebe o aviso no sino não consegue de fato
// resolver a solicitação.
export async function requireAccessReviewer(): Promise<AdminContext | { error: string }> {
  const ctx = await getAdminContext()
  if (!ctx) return { error: 'Sem permissão.' }
  if (ctx.role === 'admin') return ctx

  const adminClient = createAdminClient()
  const { data: area } = await adminClient.from('collaborator_areas').select('name').eq('id', ctx.areaId).single()
  if (area?.name !== ACCESS_REVIEWER_AREA_NAME) return { error: 'Apenas admins ou a área "Promotor Interno" podem revisar esta solicitação.' }
  return ctx
}

// `courseId`/`moduleId`/`lessonId` aceitam o UUID real OU o slug legível —
// quem chama pode vir de uma URL (slug OU UUID antigo já persistido em
// notificação/RD Station/push) ou de código que já tem o UUID real em mãos
// (ex.: updateCourse(item.id)); os dois casos passam pelo mesmo dual lookup
// sem custo extra pro caminho já-UUID. Só a busca INICIAL (a que resolve o
// parâmetro recebido) precisa disso — o resto da cadeia de posse
// (mod.course_id, lesson.module_id) já são UUIDs de FK reais.
export async function requireCourseAccess(courseId: string): Promise<AdminContext | { error: string }> {
  const adminClient = createAdminClient()
  const { data: course } = await adminClient.from('courses').select('owner_area_id').eq(isUuid(courseId) ? 'id' : 'slug', courseId).single()
  if (!course) return { error: 'Curso não encontrado.' }
  return requireContentAccess('courses', course.owner_area_id)
}

export async function requireModuleAccess(moduleId: string): Promise<AdminContext | { error: string }> {
  const adminClient = createAdminClient()
  const { data: mod } = await adminClient.from('modules').select('course_id').eq(isUuid(moduleId) ? 'id' : 'slug', moduleId).single()
  if (!mod) return { error: 'Módulo não encontrado.' }
  if (!mod.course_id) return requireAdmin() // módulo sem curso = global, só admin
  return requireCourseAccess(mod.course_id)
}

export async function requireLessonAccess(lessonId: string): Promise<AdminContext | { error: string }> {
  const adminClient = createAdminClient()
  const { data: lesson } = await adminClient.from('lessons').select('module_id').eq(isUuid(lessonId) ? 'id' : 'slug', lessonId).single()
  if (!lesson) return { error: 'Aula não encontrada.' }
  return requireModuleAccess(lesson.module_id)
}

// Versões para uso no topo de páginas server — redirecionam em vez de retornar erro.
export async function requirePageCapability(caps: Capability | Capability[]): Promise<AdminContext> {
  const ctx = await getAdminContext()
  if (!ctx) redirect('/dashboard')
  if (ctx.role === 'admin') return ctx
  const wanted = Array.isArray(caps) ? caps : [caps]
  if (!wanted.some((c) => ctx.capabilities.includes(c))) redirect('/admin')
  return ctx
}

export async function requireAdminPage(): Promise<AdminContext> {
  const ctx = await getAdminContext()
  if (!ctx) redirect('/dashboard')
  if (ctx.role !== 'admin') redirect('/admin')
  return ctx
}

// Guard de página de CONTEÚDO (Cursos/Marketing): qualquer admin ou colaborador
// ativo pode entrar — a visibilidade de conteúdo deixou de depender de
// capacidade (colaborador vê tudo; só EDITAR continua exigindo
// capacidade+posse, checado em requireContentAccess/require*Access nas
// actions de mutação). getAdminContext() != null já é garantido pelo layout,
// mas cada página revalida por padrão do projeto.
export async function requireContentPage(): Promise<AdminContext> {
  const ctx = await getAdminContext()
  if (!ctx) redirect('/dashboard')
  return ctx
}

// Guards de página de DETALHE — só confirmam que a entidade existe (404-like).
// Não bloqueiam mais por posse: colaborador abre detalhe de conteúdo de
// qualquer área, em modo leitura (a página calcula `canEdit` comparando
// owner_area_id com ctx.areaId, e os componentes escondem os controles de
// mutação quando canEdit é false — a mutação em si continua protegida pelos
// guards de ACTION, que não mudaram).
export async function requireCoursePage(courseId: string): Promise<AdminContext> {
  const ctx = await requireContentPage()
  if (ctx.role === 'admin') return ctx
  const adminClient = createAdminClient()
  const { data } = await adminClient.from('courses').select('id').eq(isUuid(courseId) ? 'id' : 'slug', courseId).single()
  if (!data) redirect('/admin/cursos')
  return ctx
}

export async function requireModulePage(moduleId: string): Promise<AdminContext> {
  const ctx = await requireContentPage()
  if (ctx.role === 'admin') return ctx
  const adminClient = createAdminClient()
  const { data: mod } = await adminClient.from('modules').select('id').eq(isUuid(moduleId) ? 'id' : 'slug', moduleId).single()
  if (!mod) redirect('/admin/modulos')
  return ctx
}

export async function requireLessonPage(lessonId: string): Promise<AdminContext> {
  const ctx = await requireContentPage()
  if (ctx.role === 'admin') return ctx
  const adminClient = createAdminClient()
  const { data: lesson } = await adminClient.from('lessons').select('id').eq(isUuid(lessonId) ? 'id' : 'slug', lessonId).single()
  if (!lesson) redirect('/admin/modulos')
  return ctx
}

// Contexto "efetivo" pra cálculo de canEdit/canCreate/canModerate nas telas
// de conteúdo (Cursos/Módulos/Aulas/Marketing/Comunidade) — reflete o modo
// prévia de colaborador (cookie com o id da área) quando ativo, simulando
// exatamente o que um colaborador daquela área veria/poderia editar.
// **Nunca** usar isto nos guards de ACTION (requireCourseAccess etc.) — só
// pra decidir o que mostrar na tela. Passe o ctx real (de requireContentPage/
// requireCoursePage/etc.) como entrada; a saída é ou o mesmo ctx (sem prévia
// ativa, ou usuário já é colaborador de verdade) ou um ctx sintético de
// colaborador com a área escolhida.
export async function getPreviewAreaContext(ctx: AdminContext): Promise<AdminContext> {
  if (ctx.role !== 'admin') return ctx
  const jar = await cookies()
  const previewAreaId = jar.get(PREVIEW_COOKIE)?.value
  if (!previewAreaId) return ctx

  const adminClient = createAdminClient()
  const { data: area } = await adminClient
    .from('collaborator_areas')
    .select('capabilities')
    .eq('id', previewAreaId)
    .single()
  if (!area) return ctx

  const caps = (area.capabilities ?? []).filter((c: string): c is Capability =>
    (CAPABILITIES as readonly string[]).includes(c)
  )
  return { userId: ctx.userId, role: 'collaborator', areaId: previewAreaId, capabilities: caps }
}
