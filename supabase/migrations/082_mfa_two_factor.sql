-- Auditoria de segurança (item 10 + pedido do usuário): segundo fator
-- obrigatório no login (código de 6 dígitos por e-mail via RD Station),
-- com opção de "lembrar este aparelho por 14 dias" — mesmo padrão de UX já
-- usado pela própria RD Station.
--
-- Duas tabelas novas, mesmo padrão de posse já usado em rdstation_tokens/
-- short_links/push_subscriptions: SEM policy de leitura/escrita via sessão —
-- toda mutação passa por adminClient dentro das Server Actions (src/lib/
-- mfa.ts), nunca pelo client do navegador.

create table if not exists mfa_codes (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references profiles(id) on delete cascade,
  code_hash  text        not null, -- SHA-256 do código de 6 dígitos — nunca o código cru
  attempts   integer     not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table mfa_codes enable row level security;

create index if not exists mfa_codes_user_id_idx on mfa_codes (user_id, created_at desc);

-- Dispositivo confiável: guarda o HASH de um token aleatório de alta entropia
-- (nunca o token cru — mesmo princípio de nunca guardar senha em texto
-- puro), gravado num cookie httpOnly no navegador do membro ao marcar
-- "lembrar este aparelho". Login futuro que apresente esse cookie (ainda
-- dentro de expires_at) pula o código por e-mail.
create table if not exists trusted_devices (
  id           uuid        primary key default gen_random_uuid(),
  user_id      uuid        not null references profiles(id) on delete cascade,
  token_hash   text        not null unique,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_seen_at timestamptz not null default now()
);

alter table trusted_devices enable row level security;

create index if not exists trusted_devices_user_id_idx on trusted_devices (user_id);
