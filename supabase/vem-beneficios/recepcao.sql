-- Esquema inicial do receptor Vem Benefícios. Pode ser instalado em um projeto vazio.
begin;

create table public.bussi_atendimento_vem_mensagens (
  id bigint generated always as identity primary key,
  telefone text not null,
  contato text,
  direcao text not null check (direcao in ('entrada', 'saida')),
  tipo text not null,
  texto text not null,
  meta_id text unique,
  estado text not null,
  media_id text,
  ocorrido_em timestamptz not null default now()
);

create index bussi_atendimento_vem_mensagens_telefone_id_idx
  on public.bussi_atendimento_vem_mensagens (telefone, id desc);

create table public.bussi_atendimento_vem_status (
  meta_id text not null,
  estado text not null check (estado in ('sent', 'delivered', 'read', 'failed')),
  pedido uuid,
  ocorrido_em timestamptz,
  codigo_erro integer,
  primary key (meta_id, estado)
);

alter table public.bussi_atendimento_vem_mensagens enable row level security;
alter table public.bussi_atendimento_vem_status enable row level security;
revoke all on table public.bussi_atendimento_vem_mensagens, public.bussi_atendimento_vem_status
  from public, anon, authenticated;
grant select, insert on table public.bussi_atendimento_vem_mensagens, public.bussi_atendimento_vem_status
  to service_role;

commit;
