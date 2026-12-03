create table bussi_internal.atendimento_11_clientes (
  contrato text primary key check (char_length(contrato) between 3 and 80),
  telefone text not null unique check (telefone ~ '^55[0-9]{10,11}$'),
  nome text not null check (char_length(nome) between 5 and 120),
  email text not null check (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  documento text not null check (documento ~ '^([0-9]{11}|[0-9]{14})$'),
  original_centavos bigint not null check (original_centavos between 200 and 999999999),
  desconto_centavos bigint generated always as ((original_centavos + 1) / 2) stored,
  atualizado_em timestamptz not null default now()
);
alter table bussi_internal.atendimento_11_clientes enable row level security;
revoke all on table bussi_internal.atendimento_11_clientes from public, anon, authenticated;

create function public.bussi_atendimento_11_clientes_importar(p_clientes jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare total integer;
begin
  if not public.bussi_operador_ativo() then raise insufficient_privilege; end if;
  if jsonb_typeof(p_clientes) is distinct from 'array' then raise exception 'Lista de clientes inválida'; end if;
  if jsonb_array_length(p_clientes) not between 1 and 200 then raise exception 'Importe entre 1 e 200 clientes por lote'; end if;
  insert into bussi_internal.atendimento_11_clientes (contrato,telefone,nome,email,documento,original_centavos)
    select btrim(c.contrato), c.telefone, btrim(c.nome), lower(btrim(c.email)), c.documento, c.original_centavos
    from jsonb_to_recordset(p_clientes) as c(contrato text,telefone text,nome text,email text,documento text,original_centavos bigint)
    on conflict (contrato) do update set telefone=excluded.telefone,nome=excluded.nome,email=excluded.email,
      documento=excluded.documento,original_centavos=excluded.original_centavos,atualizado_em=now();
  get diagnostics total = row_count;
  return total;
end;
$function$;

create function public.bussi_atendimento_11_cliente_por_contrato(p_telefone text, p_contrato text)
returns jsonb
language sql stable security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'nome',c.nome,'telefone',c.telefone,'contrato',c.contrato,'email',c.email,'documento',c.documento,
    'original',c.original_centavos,'desconto',c.desconto_centavos
  )
  from bussi_internal.atendimento_11_clientes c
  where c.telefone=p_telefone and c.contrato=p_contrato
$function$;

revoke all on function public.bussi_atendimento_11_clientes_importar(jsonb), public.bussi_atendimento_11_cliente_por_contrato(text,text) from public, anon, authenticated;
grant execute on function public.bussi_atendimento_11_clientes_importar(jsonb) to authenticated;
grant execute on function public.bussi_atendimento_11_cliente_por_contrato(text,text) to service_role;
