alter table public.bussi_atendimento_11_mensagens
  add column pedido uuid unique,
  add column apagada_em timestamptz,
  add column texto_editado text,
  add column editada_em timestamptz,
  add column respondendo_id bigint,
  add column reenvio_de bigint;

create table bussi_internal.atendimento_11_leituras (
  telefone text primary key,
  ultimo_id bigint not null check (ultimo_id > 0)
);
alter table bussi_internal.atendimento_11_leituras enable row level security;
revoke all on bussi_internal.atendimento_11_leituras from public, anon, authenticated;
grant select on bussi_internal.atendimento_11_leituras to service_role;
CREATE OR REPLACE FUNCTION public.bussi_atendimento_11_conversas_v5(p_busca text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(telefone text, nome text, texto text, direcao text, tipo text, ocorrido_em timestamp with time zone, ultima_entrada timestamp with time zone, nao_lidas bigint, ultima_saida_estado text, ultima_saida_estado_em timestamp with time zone, ultima_saida_em timestamp with time zone, ultima_saida_erro integer)
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  with latest as (
    select distinct on (m.telefone) m.telefone, case when m.apagada_em is null then coalesce(m.texto_editado,m.texto) else 'Mensagem apagada' end as texto, m.direcao, m.tipo, m.ocorrido_em, m.estado, m.meta_id, m.pedido
      from public.bussi_atendimento_11_mensagens m order by m.telefone, m.id desc
  )
  select l.telefone, coalesce(nullif(p.contato,''),l.telefone),l.texto,l.direcao,l.tipo,l.ocorrido_em,p.ocorrido_em,
      (select count(*) from public.bussi_atendimento_11_mensagens m where m.telefone=l.telefone
        and m.direcao='entrada' and m.apagada_em is null and m.id>coalesce(read_state.ultimo_id,0)),
      coalesce(delivery.estado,outbound.estado),delivery.ocorrido_em,outbound.ocorrido_em,delivery.codigo_erro
    from latest l
    left join bussi_internal.atendimento_11_leituras read_state on read_state.telefone=l.telefone
    left join lateral (
      select m.contato,m.ocorrido_em from public.bussi_atendimento_11_mensagens m
      where m.telefone = l.telefone and m.direcao = 'entrada'
      order by m.ocorrido_em desc limit 1
    ) p on true
    left join lateral (
      select sent.estado,sent.meta_id,sent.pedido,sent.ocorrido_em
      from public.bussi_atendimento_11_mensagens sent where sent.telefone=l.telefone and sent.direcao='saida' and sent.apagada_em is null
      order by sent.id desc limit 1
    ) outbound on true
    left join lateral (
      select s.estado,s.ocorrido_em,s.codigo_erro from public.bussi_atendimento_11_status s
      where s.meta_id=outbound.meta_id or s.pedido=outbound.pedido
      order by case s.estado when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 else 1 end desc
      limit 1
    ) delivery on true
    where position(lower(coalesce(p_busca,'')) in lower(coalesce(p.contato,''))) > 0
      or (regexp_replace(coalesce(p_busca,''), '[^0-9]', '', 'g') <> ''
          and position(regexp_replace(p_busca, '[^0-9]', '', 'g') in l.telefone) > 0)
    order by l.ocorrido_em desc, l.telefone
    limit 51 offset greatest(p_offset, 0)
$function$;

CREATE OR REPLACE FUNCTION public.bussi_atendimento_11_historico_v7(p_tel text, p_antes bigint DEFAULT NULL::bigint)
 RETURNS TABLE(id bigint, direcao text, tipo text, texto text, estado text, ocorrido_em timestamp with time zone, estado_em timestamp with time zone, apagada boolean, editada_em timestamp with time zone, editavel boolean, citacao text, codigo_erro integer, imagem_disponivel boolean, pode_reencaminhar boolean)
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  select m.id, m.direcao, m.tipo, case when m.apagada_em is null then coalesce(m.texto_editado,m.texto) else '' end, coalesce(e.estado,m.estado),m.ocorrido_em,e.ocorrido_em,m.apagada_em is not null,m.editada_em,
      (m.apagada_em is null and m.direcao='saida' and m.tipo='text' and m.pedido is not null),
      case when m.apagada_em is null and quoted.id is not null then case when quoted.apagada_em is null then left(coalesce(quoted.texto_editado,quoted.texto),180) else 'Mensagem apagada' end else null end,e.codigo_erro,(m.apagada_em is null and m.tipo='image' and m.media_id is not null),
      (m.direcao='saida' and m.apagada_em is null and coalesce(e.estado,m.estado) in ('failed','recusado') and not exists(select 1 from public.bussi_atendimento_11_mensagens retry where retry.reenvio_de=m.id))
    from public.bussi_atendimento_11_mensagens m
    left join public.bussi_atendimento_11_mensagens quoted on quoted.id=m.respondendo_id and quoted.telefone=m.telefone
    left join lateral (
      select a.estado,a.ocorrido_em,a.codigo_erro from public.bussi_atendimento_11_status a where a.meta_id = m.meta_id or a.pedido = m.pedido
      order by case a.estado when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 else 1 end desc limit 1
    ) e on true
    where m.telefone = p_tel and (p_antes is null or m.id < p_antes)
    order by m.id desc limit 61
$function$;
revoke all on function public.bussi_atendimento_11_conversas_v5(text,integer), public.bussi_atendimento_11_historico_v7(text,bigint) from public, anon, authenticated;
grant execute on function public.bussi_atendimento_11_conversas_v5(text,integer), public.bussi_atendimento_11_historico_v7(text,bigint) to service_role;
