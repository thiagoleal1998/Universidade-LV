-- Auditoria de segurança (item 9, CRÍTICO): a policy "profiles_update_own"
-- (001_initial.sql) é `for update using (auth.uid() = id)`, SEM `with check`.
-- Sem `with check` explícito, o Postgres reusa o `using` para validar a linha
-- NOVA — e `auth.uid() = id` não restringe nenhuma coluna. Na prática,
-- qualquer membro logado podia chamar a REST API do Supabase direto (com o
-- próprio token de sessão, sem passar pelo app) e rodar
-- `UPDATE profiles SET role = 'admin' WHERE id = auth.uid()`, se promovendo a
-- admin — contornando 100% dos guards de src/lib/authz.ts, que só protegem
-- as Server Actions do Next.js, nunca o banco em si.
--
-- Corrigido com um gatilho (não um `with check` direto na policy): colunas de
-- permissão (role, active, approved_at, rejected_at, collaborator_area_id,
-- member_number) só podem mudar quando quem está editando é admin OU quando
-- a mutação vem da service role (adminClient — usada pelas Server Actions já
-- guardadas, ex.: approveMember/updateMemberRole). Gatilho roda mesmo em
-- updates via service role (RLS é ignorada pela service role, gatilho não) —
-- por isso o próprio gatilho precisa liberar esse caminho explicitamente.
--
-- Confirmado lendo src/app/actions/members.ts que toggleMemberActive/
-- approveMember usam o client de SESSÃO (não adminClient) pra essas colunas —
-- mas sempre depois de requireAdmin(), então quem chama já É admin, e a
-- policy "profiles_update_admin" (001_initial.sql) permite a mutação; o
-- gatilho abaixo também libera nesse caso (is_requester_admin = true). Só
-- bloqueia quando NEM admin nem service_role — exatamente o caminho do ataque
-- (membro comum chamando a REST API com o próprio token de sessão).

create or replace function public.protect_profile_privilege_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_requester_admin boolean;
begin
  -- Mutação feita com a service role key (adminClient, usada pelas Server
  -- Actions já guardadas por requireAdmin()/requireCapability() em
  -- src/lib/authz.ts) sempre passa — é o único caminho legítimo de mudar
  -- essas colunas em nome de outra pessoa.
  if auth.role() = 'service_role' then
    return new;
  end if;

  select exists(
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) into is_requester_admin;

  if is_requester_admin then
    return new;
  end if;

  if new.role is distinct from old.role
     or new.active is distinct from old.active
     or new.approved_at is distinct from old.approved_at
     or new.rejected_at is distinct from old.rejected_at
     or new.collaborator_area_id is distinct from old.collaborator_area_id
     or new.member_number is distinct from old.member_number
  then
    raise exception 'Alteração não permitida: campos de permissão (role, active, approved_at, rejected_at, collaborator_area_id, member_number) só podem ser alterados por um administrador.'
      using errcode = '42501'; -- insufficient_privilege
  end if;

  return new;
end;
$$;

drop trigger if exists trigger_protect_profile_privilege_columns on public.profiles;
create trigger trigger_protect_profile_privilege_columns
  before update on public.profiles
  for each row execute function public.protect_profile_privilege_columns();
