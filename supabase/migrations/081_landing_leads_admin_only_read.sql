-- Auditoria de segurança (item 14): a policy "Allow authenticated read" em
-- landing_leads (20260614000000_landing_leads.sql) é `TO authenticated
-- USING (true)` — o comentário dizia "admin", mas a policy não checava
-- papel nenhum. Qualquer membro/colaborador logado podia ler nome+e-mail de
-- TODOS os leads captados pelo formulário da landing direto pelo client do
-- Supabase no navegador (o app nem tem tela que lê essa tabela — só insere,
-- src/app/actions/leads.ts — então ninguém notaria o vazamento).

drop policy if exists "Allow authenticated read" on landing_leads;

create policy "Admins read leads" on landing_leads
  for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));
