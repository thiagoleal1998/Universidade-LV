import { createAdminClient } from '@/lib/supabase/admin'
import { toOne } from '@/lib/supabase/relations'

const clientId = process.env.RDSTATION_CLIENT_ID
const clientSecret = process.env.RDSTATION_CLIENT_SECRET
const TOKEN_URL = 'https://api.rd.services/auth/token'
const EVENTS_URL = 'https://api.rd.services/platform/events?event_type=conversion'

const RD_EVENTS = {
  cadastro: 'universidade-lv-cadastro',
  aprovado: 'universidade-lv-aprovado',
  recusado: 'universidade-lv-recusado',
  comunicado: 'universidade-lv-comunicado',
  conteudo_publicado: 'universidade-lv-conteudo-publicado',
  treinamento_novo: 'universidade-lv-treinamento-novo',
  treinamento_replay: 'universidade-lv-treinamento-replay',
  perfil_atualizado: 'universidade-lv-perfil-atualizado',
  admin_cadastro_pendente: 'universidade-lv-admin-cadastro-pendente',
  admin_feedback_novo: 'universidade-lv-admin-feedback-novo',
  tarefa_corrigida: 'universidade-lv-tarefa-corrigida',
  chamado_aberto: 'universidade-lv-chamado-aberto',
  chamado_andamento: 'universidade-lv-chamado-andamento',
  chamado_resolvido: 'universidade-lv-chamado-resolvido',
  redefinicao_senha: 'universidade-lv-redefinicao-senha',
  codigo_login: 'universidade-lv-codigo-login',
  consentimento_inicial: 'universidade-lv-consentimento-inicial',
  treinamento_acesso_solicitado: 'universidade-lv-treinamento-acesso-solicitado',
  famtour_acesso_solicitado: 'universidade-lv-famtour-acesso-solicitado',
  treinamento_acesso_aprovado: 'universidade-lv-treinamento-acesso-aprovado',
  treinamento_acesso_negado: 'universidade-lv-treinamento-acesso-negado',
  famtour_acesso_aprovado: 'universidade-lv-famtour-acesso-aprovado',
  famtour_acesso_negado: 'universidade-lv-famtour-acesso-negado',
} as const

// Destinatário dos 2 eventos admin-only abaixo — não é um membro, é o
// e-mail do próprio admin (mesma variável já usada pelo Resend antes).
const adminEmail = process.env.ADMIN_EMAIL ?? ''

// Busca (e renova se preciso) o access_token guardado em rdstation_tokens.
// Nunca lido/escrito via client de sessão — só adminClient (tabela sem
// nenhuma policy de leitura pública, diferente de site_settings).
//
// Bug real investigado (chamado LV-0766, v1.128.1): um membro aprovado nunca
// recebeu o e-mail de cadastro nem de aprovação, e não sobrava NENHUM rastro
// nos logs do servidor. Causa: os 3 pontos abaixo que hoje só `return null`
// (sem access_token/sem token configurado/refresh falhou) eram silenciosos —
// sem log nenhum, só a mensagem de exceção do catch cobria um caso. Consultando
// o contato dela direto na API da RD Station, `legal_bases` voltou vazio mesmo
// o código mandando consentimento tanto no cadastro quanto na aprovação — ou
// seja, pelo menos uma dessas chamadas nunca chegou a sair, e não havia como
// saber qual nem por quê. Cada `return null` agora loga o motivo específico.
async function getAccessToken(): Promise<string | null> {
  if (!clientId || !clientSecret) return null // sem chaves configuradas — no-op esperado em dev local

  const adminClient = createAdminClient()
  const { data: row } = await adminClient.from('rdstation_tokens').select('*').eq('id', 1).single()
  if (!row) {
    console.error('[rdstation] nenhum token em rdstation_tokens — fluxo OAuth nunca foi concluído')
    return null
  }

  const expiresAt = new Date(row.expires_at).getTime()
  if (Date.now() < expiresAt - 5 * 60 * 1000) return row.access_token

  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: row.refresh_token }),
    })
    if (!res.ok) {
      console.error(`[rdstation] falhou ao renovar access_token: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`)
      return null
    }
    const json = await res.json()
    const newExpiresAt = new Date(Date.now() + json.expires_in * 1000).toISOString()
    await adminClient
      .from('rdstation_tokens')
      .update({
        access_token: json.access_token,
        refresh_token: json.refresh_token ?? row.refresh_token,
        expires_at: newExpiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1)
    return json.access_token
  } catch (err) {
    console.error('[rdstation] falhou ao renovar access_token (exceção):', err instanceof Error ? err.message : err)
    return null
  }
}

type LegalBasis = { category: string; type: string; status: string }

// Consentimento de comunicação (LGPD) — enviado junto do cadastro pra que
// automações de e-mail que a RD Station trata como "marketing" (ex.: o
// comunicado geral) não fiquem bloqueadas por falta de base legal. Descoberto
// investigando um fluxo cujo bloco "Enviar Email" ficava em 0 entregues mesmo
// disparando corretamente, enquanto e-mails transacionais (redefinir senha,
// aprovação, etc.) sempre funcionaram sem isso.
const MARKETING_CONSENT: LegalBasis[] = [{ category: 'communications', type: 'consent', status: 'granted' }]

// 1 retry (com pausa curta) + log de toda falha, inclusive HTTP não-2xx que
// antes era ignorado (só exceção de rede caía no catch — uma resposta 4xx/5xx
// da RD Station passava batido, sem log e sem retry). Fire-and-forget continua
// não bloqueando quem chama (nunca lança), mas agora nunca falha em silêncio.
async function sendConversion(conversionIdentifier: string, email: string, extra: Record<string, string> = {}, legalBases?: LegalBasis[]) {
  if (!email) return
  const token = await getAccessToken()
  if (!token) {
    console.error(`[rdstation] evento "${conversionIdentifier}" não enviado (${email}): sem access_token disponível`)
    return
  }

  const body = JSON.stringify({
    event_type: 'CONVERSION',
    event_family: 'CDP',
    payload: {
      conversion_identifier: conversionIdentifier,
      email,
      ...extra,
      ...(legalBases ? { legal_bases: legalBases } : {}),
    },
  })

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body,
      })
      if (res.ok) return
      console.error(`[rdstation] evento "${conversionIdentifier}" rejeitado (${email}, tentativa ${attempt}/2): HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`)
    } catch (err) {
      console.error(`[rdstation] falhou ao enviar evento "${conversionIdentifier}" (${email}, tentativa ${attempt}/2):`, err instanceof Error ? err.message : err)
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 1000))
  }
}

export async function rdWelcomeOnRegister(email: string, name: string) {
  await sendConversion(RD_EVENTS.cadastro, email, { name }, MARKETING_CONSENT)
}

// Concede consentimento sem disparar nenhum e-mail — identificador dedicado,
// sem Automação vinculada a ele, só serve pra carregar o legal_bases. Usado
// nos caminhos de criação de conta que não passam por rdWelcomeOnRegister
// (ex.: admin criando membro direto, sem o fluxo de cadastro auto-serviço).
export async function rdGrantMarketingConsent(email: string) {
  await sendConversion(RD_EVENTS.consentimento_inicial, email, {}, MARKETING_CONSENT)
}

// MARKETING_CONSENT aqui de propósito, mesmo esses dois sendo tratados como
// transacionais pela RD Station (não precisavam de base legal antes) — LV-0766
// mostrou o lead com `legal_bases` vazio mesmo o cadastro supostamente já
// tendo concedido consentimento, então reforçar aqui é defesa em profundidade
// barata: nunca faz mal, e cobre o caso de o consentimento do cadastro ter
// falhado silenciosamente antes dessa correção existir.
export async function rdMemberApproved(email: string, name: string) {
  await sendConversion(RD_EVENTS.aprovado, email, { name }, MARKETING_CONSENT)
}

export async function rdMemberRejected(email: string, name: string) {
  await sendConversion(RD_EVENTS.recusado, email, { name }, MARKETING_CONSENT)
}

export async function rdMembersNewAnnouncement(emails: string[], title: string, body: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.comunicado, email, { cf_titulo: title, cf_corpo: body })
  }
}

export async function rdCourseContentPublished(emails: string[], title: string, body: string, link: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.conteudo_publicado, email, { cf_titulo: title, cf_corpo: body, cf_link: link })
  }
}

export async function rdNewTraining(emails: string[], title: string, body: string, link: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.treinamento_novo, email, { cf_titulo: title, cf_corpo: body, cf_link: link })
  }
}

// Evento PRÓPRIO pro caso "treinamento virou replay" — não reaproveita
// RD_EVENTS.treinamento_novo de propósito: reaproveitar fazia o e-mail sair
// com o texto "Novo Treinamento" fixo (o assunto configurado NA PRÓPRIA
// Automação da RD Station, fora deste código, não só cf_titulo/cf_corpo),
// mesmo com os campos certos. `cf_titulo` aqui nunca contém a palavra "novo"
// — mas a Automação ligada a `universidade-lv-treinamento-replay` (criada
// manualmente no painel da RD Station) precisa ter o PRÓPRIO assunto, sem
// reaproveitar o texto/template da Automação de "novo treinamento" — senão
// o e-mail sai errado mesmo com o evento certo disparando.
export async function rdTrainingReplay(emails: string[], title: string, body: string, link: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.treinamento_replay, email, { cf_titulo: title, cf_corpo: body, cf_link: link })
  }
}

// Os 2 avisos internos ao admin (antes via Resend, agora aqui também) —
// o "lead" desse evento é o próprio admin, marcado com cf_tags_lv: "Admin"
// pra dar pra filtrar/segmentar fora dos leads reais nos relatórios da RD
// Station (mesmo campo já usado pra tags de membro, reaproveitado aqui).
export async function rdAdminNewMemberPending(memberName: string, memberEmail: string) {
  if (!adminEmail) return
  await sendConversion(RD_EVENTS.admin_cadastro_pendente, adminEmail, {
    cf_tags_lv: 'Admin',
    cf_titulo: memberName || memberEmail,
    cf_corpo: memberEmail,
  })
}

export async function rdAdminNewFeedback(memberName: string, memberEmail: string, type: string, title: string, excerpt: string) {
  if (!adminEmail) return
  const typeLabel = type === 'bug' ? 'Bug reportado' : 'Sugestão enviada'
  await sendConversion(RD_EVENTS.admin_feedback_novo, adminEmail, {
    cf_tags_lv: 'Admin',
    cf_titulo: `${typeLabel}: ${title || memberName || memberEmail}`,
    cf_corpo: `${memberName} (${memberEmail}): ${excerpt}`,
  })
}

export async function rdTaskGraded(email: string, name: string, taskTitle: string, grade: number, link: string) {
  await sendConversion(RD_EVENTS.tarefa_corrigida, email, {
    name,
    cf_titulo: taskTitle,
    cf_corpo: `Sua tarefa "${taskTitle}" foi corrigida e recebeu nota ${grade}/10.`,
    cf_link: link,
  })
}

export async function rdFeedbackOpened(email: string, name: string, title: string, link: string) {
  await sendConversion(RD_EVENTS.chamado_aberto, email, {
    name,
    cf_titulo: title,
    cf_corpo: `Recebemos seu chamado "${title}". Nossa equipe vai analisar e te avisamos por aqui.`,
    cf_link: link,
  })
}

export async function rdFeedbackInProgress(email: string, name: string, title: string, link: string) {
  await sendConversion(RD_EVENTS.chamado_andamento, email, {
    name,
    cf_titulo: title,
    cf_corpo: `Seu chamado "${title}" está em andamento — nossa equipe já começou a analisar.`,
    cf_link: link,
  })
}

export async function rdFeedbackResolved(email: string, name: string, title: string, link: string) {
  await sendConversion(RD_EVENTS.chamado_resolvido, email, {
    name,
    cf_titulo: title,
    cf_corpo: `Seu chamado "${title}" foi finalizado.`,
    cf_link: link,
  })
}

// Um e-mail por destinatário (mesmo padrão de rdMembersNewAnnouncement/
// rdNewTraining) — os destinatários são sempre admins + colaboradores da
// área "Promotor Interno" (ver notifyTrainingAccessReviewers), nunca um
// único e-mail fixo.
export async function rdTrainingAccessRequested(emails: string[], requesterName: string, trainingTitle: string, link: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.treinamento_acesso_solicitado, email, {
      cf_titulo: `${requesterName} solicitou acesso a um treinamento exclusivo`,
      cf_corpo: `"${trainingTitle}" — acesse o painel de Treinamentos pra aprovar ou negar.`,
      cf_link: link,
    })
  }
}

// Evento PRÓPRIO, não reaproveita rdTrainingAccessRequested — texto muda
// ("famtour" em vez de "treinamento") e precisa de Automação dedicada na
// RD Station de qualquer forma (mesmo padrão de manter 1 evento por cenário
// de negócio já usado pros 3 eventos de chamado de feedback).
export async function rdFamtourAccessRequested(emails: string[], requesterName: string, famtourTitle: string, link: string) {
  for (const email of emails) {
    await sendConversion(RD_EVENTS.famtour_acesso_solicitado, email, {
      cf_titulo: `${requesterName} solicitou acesso a um famtour exclusivo`,
      cf_corpo: `"${famtourTitle}" — acesse o painel de Famtours pra aprovar ou negar.`,
      cf_link: link,
    })
  }
}

// Aprovação/negação de acesso a conteúdo exclusivo — 4 eventos PRÓPRIOS
// (aprovado/negado × treinamento/famtour, mesmo motivo de rdFamtourAccessRequested
// não reaproveitar o de treinamento: texto muda, Automação própria na RD
// Station). Diferente de rdTrainingAccessRequested/rdFamtourAccessRequested
// (um e-mail por revisor), estes são pro MEMBRO solicitante — um único
// destinatário, mesmo padrão de rdFeedbackInProgress/rdFeedbackResolved.
export async function rdTrainingAccessApproved(email: string, name: string, trainingTitle: string, link: string) {
  await sendConversion(RD_EVENTS.treinamento_acesso_aprovado, email, {
    name,
    cf_titulo: 'Acesso liberado a um treinamento exclusivo',
    cf_corpo: `Seu acesso a "${trainingTitle}" foi aprovado — já pode acessar o treinamento.`,
    cf_link: link,
  })
}

export async function rdTrainingAccessDenied(email: string, name: string, trainingTitle: string, link: string) {
  await sendConversion(RD_EVENTS.treinamento_acesso_negado, email, {
    name,
    cf_titulo: 'Solicitação de acesso negada',
    cf_corpo: `Sua solicitação de acesso a "${trainingTitle}" foi negada.`,
    cf_link: link,
  })
}

export async function rdFamtourAccessApproved(email: string, name: string, famtourTitle: string, link: string) {
  await sendConversion(RD_EVENTS.famtour_acesso_aprovado, email, {
    name,
    cf_titulo: 'Acesso liberado a um famtour exclusivo',
    cf_corpo: `Seu acesso a "${famtourTitle}" foi aprovado — já pode acessar o famtour.`,
    cf_link: link,
  })
}

export async function rdFamtourAccessDenied(email: string, name: string, famtourTitle: string, link: string) {
  await sendConversion(RD_EVENTS.famtour_acesso_negado, email, {
    name,
    cf_titulo: 'Solicitação de acesso negada',
    cf_corpo: `Sua solicitação de acesso a "${famtourTitle}" foi negada.`,
    cf_link: link,
  })
}

// Link de recuperação gerado via adminClient.auth.admin.generateLink (não
// envia e-mail nenhum sozinho, só devolve o link) — substitui o e-mail nativo
// do Supabase (auth.resetPasswordForEmail), que ia direto pelo SMTP deles.
export async function rdPasswordReset(email: string, name: string, link: string) {
  await sendConversion(RD_EVENTS.redefinicao_senha, email, {
    name,
    cf_titulo: 'Redefinição de senha',
    cf_corpo: 'Recebemos um pedido para redefinir a senha da sua conta na Universidade LV. Se foi você, clique no link abaixo para criar uma nova senha.',
    cf_link: link,
  })
}

// Código do segundo fator (2FA) de login — src/lib/mfa.ts. Sem cf_link (não
// é um link, é um código pra digitar na própria tela de verificação).
export async function rdLoginMfaCode(email: string, name: string, code: string) {
  await sendConversion(RD_EVENTS.codigo_login, email, {
    name,
    cf_titulo: 'Código de verificação',
    cf_corpo: `Seu código de verificação é: ${code}. Ele é válido por 20 minutos (esse e-mail pode demorar alguns minutos para chegar). Se você não tentou entrar na Universidade LV, ignore este e-mail.`,
  })
}

// Busca e-mail + nome de um membro pra alimentar os eventos de e-mail acima —
// os call sites (gradeTaskResponse, updateFeedbackStatus) só têm o userId.
export async function getMemberEmailAndName(userId: string): Promise<{ email: string; name: string } | null> {
  try {
    const adminClient = createAdminClient()
    const [{ data: userData }, { data: profile }] = await Promise.all([
      adminClient.auth.admin.getUserById(userId),
      adminClient.from('profiles').select('full_name').eq('id', userId).single(),
    ])
    const email = userData.user?.email
    if (!email) return null
    return { email, name: profile?.full_name ?? '' }
  } catch {
    return null
  }
}

// Mantém cursos/tags/empresa/cargo do lead sempre atualizados na RD Station
// (pra segmentação de marketing) — sem Automação de e-mail associada a este
// identificador, é só atualização de campos do Lead.
export async function syncLeadProfile(userId: string) {
  try {
    const adminClient = createAdminClient()
    const [{ data: profile }, { data: userData }, { data: tagRows }, { data: courseRows }] = await Promise.all([
      adminClient.from('profiles').select('full_name, company, job_title').eq('id', userId).single(),
      adminClient.auth.admin.getUserById(userId),
      adminClient.from('profile_tags').select('tags(name)').eq('profile_id', userId),
      adminClient.from('member_courses').select('courses(name)').eq('member_id', userId),
    ])

    const email = userData.user?.email
    if (!email) return

    const tags = (tagRows ?? [])
      .map((r: { tags: unknown }) => toOne<{ name: string }>(r.tags as never)?.name)
      .filter(Boolean)
      .join(', ')
    const cursos = (courseRows ?? [])
      .map((r: { courses: unknown }) => toOne<{ name: string }>(r.courses as never)?.name)
      .filter(Boolean)
      .join(', ')

    // legalBases aqui de propósito: syncLeadProfile roda sempre que um admin
    // edita um membro, inclusive quando o e-mail muda — sem isso, o e-mail
    // NOVO nunca teria consentimento registrado (a RD Station trata como um
    // lead novo), mesmo o antigo já tendo.
    await sendConversion(RD_EVENTS.perfil_atualizado, email, {
      name: profile?.full_name ?? '',
      cf_empresa_lv: profile?.company ?? '',
      cf_cargo_lv: profile?.job_title ?? '',
      cf_tags_lv: tags,
      cf_cursos: cursos,
    }, MARKETING_CONSENT)
  } catch {
    console.error('[rdstation] falhou ao sincronizar perfil do lead:', userId)
  }
}
