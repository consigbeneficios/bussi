create schema bussi_internal;
revoke all on schema bussi_internal from public, anon, authenticated;
grant usage on schema bussi_internal to service_role;

create table bussi_internal.faturas (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  descricao text not null,
  original_centavos bigint not null check (original_centavos between 2 and 999999999),
  valor_centavos bigint not null check (valor_centavos > 0 and valor_centavos <= original_centavos),
  criada_em timestamptz not null default now(),
  vence_em timestamptz not null,
  situacao text not null default 'aberta' check (situacao in ('aberta','processando','pendente','pago','reembolsado','cancelado')),
  aceite_em timestamptz,
  pagador jsonb,
  nitro_id text unique,
  pix text,
  qr text,
  verificado_em timestamptz,
  pago_verificado_em timestamptz,
  consulta_emissao_em timestamptz,
  emissao_http_status smallint check (emissao_http_status between 400 and 599)
);
create table bussi_internal.payment_reconciliation (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(provider) between 1 and 80),
  provider_transaction_id text not null check (length(provider_transaction_id) between 1 and 200),
  internal_reference text not null,
  currency text not null check (currency='BRL'),
  amount_minor bigint not null check (amount_minor > 0),
  received_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (provider,provider_transaction_id)
);

alter table bussi_internal.faturas enable row level security;
alter table bussi_internal.payment_reconciliation enable row level security;
grant select, insert, update on bussi_internal.faturas to service_role;
grant select, insert on bussi_internal.payment_reconciliation to service_role;

CREATE OR REPLACE FUNCTION public.bussi_fatura_servidor(p_op text, p_chave text, p_dados jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare f bussi_internal.faturas; novo text;
begin
  if p_op='notificacao' then
    select * into f from bussi_internal.faturas where id::text=p_chave and aceite_em is not null;
  else
    select * into f from bussi_internal.faturas where token_hash=p_chave for update;
  end if;
  if f.id is null then return null; end if;
  if p_op='aceitar' then
    if f.situacao<>'aberta' or f.vence_em<=now() then return null; end if;
    update bussi_internal.faturas set situacao='processando',aceite_em=now(),emissao_http_status=null,pagador=coalesce(nullif(p_dados,'{}'::jsonb),f.pagador) where id=f.id returning * into f;
    -- Only a successful server-side claim needs payer data for the gateway.
    return to_jsonb(f);
  elsif p_op='falha_emissao' then
    if f.situacao='processando' and f.nitro_id is null then
      update bussi_internal.faturas set emissao_http_status=(p_dados->>'http')::smallint where id=f.id returning * into f;
    end if;
  elsif p_op='recusada' then
    if f.situacao='processando' and f.nitro_id is null then
      update bussi_internal.faturas set situacao='aberta',aceite_em=null where id=f.id returning * into f;
    end if;
  elsif p_op='vincular' then
    if f.situacao<>'processando' or f.nitro_id is not null then return null; end if;
    update bussi_internal.faturas set situacao='pendente',nitro_id=p_dados->>'id',pix=p_dados->>'pix',qr=p_dados->>'qr' where id=f.id returning * into f;
  elsif p_op='verificar' then
    novo=p_dados->>'situacao';
    if f.nitro_id is distinct from p_dados->>'id' or f.valor_centavos is distinct from (p_dados->>'centavos')::bigint or f.id::text is distinct from p_dados->>'ordem'
       or novo not in ('pendente','pago','reembolsado','cancelado') then return null; end if;
    if f.situacao='reembolsado' or (f.situacao='pago' and novo<>'reembolsado') or (f.situacao='cancelado' and novo='pendente') then novo=f.situacao; end if;
    update bussi_internal.faturas set situacao=novo,verificado_em=now(),
      pago_verificado_em=case when novo='pago' then coalesce(pago_verificado_em,now()) else pago_verificado_em end,
      pix=case when novo='pendente' then pix end,qr=case when novo='pendente' then qr end
      where id=f.id returning * into f;
    if novo = 'pago' then
      insert into bussi_internal.payment_reconciliation(provider,provider_transaction_id,internal_reference,currency,amount_minor,received_at)
      values('nitro',f.nitro_id,f.id::text,'BRL',f.valor_centavos,coalesce(f.pago_verificado_em,now()))
      on conflict(provider,provider_transaction_id) do nothing;
    end if;
  elsif p_op not in ('ler','notificacao') then raise exception 'Operação inválida'; end if;
  return case when p_op = 'aceitar' then to_jsonb(f) else to_jsonb(f) - 'pagador' end;
end $function$;

CREATE OR REPLACE FUNCTION public.bussi_reservar_consulta_emissao(p_hash text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
  with reserva as (
    update bussi_internal.faturas set consulta_emissao_em = now()
    where token_hash=p_hash and situacao='processando' and nitro_id is null
      and aceite_em between now()-interval '3 days' and now()-interval '45 seconds'
      and (consulta_emissao_em is null or consulta_emissao_em < now()-interval '2 minutes')
    returning 1
  ) select exists(select from reserva)
$function$;

CREATE OR REPLACE FUNCTION public.bussi_comprovante_verificado(p_numero bigint, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE f bussi_internal.faturas; r bussi_internal.payment_reconciliation;
BEGIN
 IF length(coalesce(p_hash,''))<>64 OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 SELECT * INTO f FROM bussi_internal.faturas
 WHERE numero=p_numero AND token_hash=p_hash AND situacao='pago' AND pago_verificado_em IS NOT NULL AND nitro_id IS NOT NULL;
 IF f.id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO r FROM bussi_internal.payment_reconciliation
 WHERE provider='nitro' AND provider_transaction_id=f.nitro_id AND internal_reference=f.id::text
   AND amount_minor=f.valor_centavos AND currency='BRL' LIMIT 1;
 IF r.provider_transaction_id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object(
  'invoice','fatura'||lpad(f.numero::text,4,'0'),
  'numero',f.numero,
  'receiptNumber','CLP-'||lpad(f.numero::text,6,'0'),
  'amount',f.valor_centavos::numeric/100,
  'original',f.original_centavos::numeric/100,
  'discount',round((1-f.valor_centavos::numeric/f.original_centavos::numeric)*100,2),
  'description',f.descricao,
  'confirmedAt',r.received_at,
  'paymentMethod','Pix',
  'transactionId',f.nitro_id,
  'confirmedBy','Nitro - conciliação verificada',
  'customer',coalesce(f.pagador->>'name',''),
  'contract',coalesce(f.pagador->>'contract',''),
  'payerName',coalesce(f.pagador->>'name',''),
  'payerDoc',coalesce(f.pagador->>'document',''),
  'verification','nitro_ledger',
  'status','LIQUIDADO'
 );
END $function$;

revoke all on function public.bussi_fatura_servidor(text,text,jsonb), public.bussi_reservar_consulta_emissao(text), public.bussi_comprovante_verificado(bigint,text) from public, anon, authenticated;
grant execute on function public.bussi_fatura_servidor(text,text,jsonb), public.bussi_reservar_consulta_emissao(text), public.bussi_comprovante_verificado(bigint,text) to service_role;
