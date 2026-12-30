-- 0054: GSI (broker MACA, ej. 26-115, 26-138, 26-146): el certificado de peso y el de calidad
-- van por separado y los hacemos nosotras (no ISB; ISB solo fumiga). En esas operaciones se piden los dos (dr_/doc_peso y dr_/doc_calidad);
-- en el resto sigue siendo uno solo ("peso y calidad"), y un certificado de calidad suelto cuenta.

create or replace function public.op_es_gsi(p_cliente text)
returns boolean language sql immutable as $$ select coalesce(p_cliente, '') ~* '\mgsi\M' $$;

-- Peso y calidad listos: en GSI hacen falta los dos; en el resto, cualquiera de los dos.
create or replace function public.op_peso_ok(p_clave text, p_cliente text, p_pre text)
returns boolean language sql stable security definer set search_path = public as $$
  select case when op_es_gsi(p_cliente)
    then exists (select 1 from op_hitos h where h.clave = p_clave and h.paso = p_pre || 'peso')
     and exists (select 1 from op_hitos h where h.clave = p_clave and h.paso = p_pre || 'calidad')
    else exists (select 1 from op_hitos h where h.clave = p_clave and h.paso in (p_pre || 'peso', p_pre || 'calidad'))
  end
$$;

-- El robot necesita el cliente para saber si separa peso y calidad
drop function if exists public.op_activas_token(text);
create function public.op_activas_token(p_token text)
returns table (clave text, cv text, lote text, booking text, destino text, cliente text)
language plpgsql
stable
security definer set search_path = public
as $$
begin
  if p_token is null or p_token <> (select valor from op_config where op_config.clave = 'token_sync') then
    raise exception 'token inválido';
  end if;
  return query select o.clave, o.cv, o.lote, o.booking, o.destino, o.cliente from op_operaciones o where o.activa order by o.clave;
end;
$$;
revoke all on function public.op_activas_token(text) from public;
grant execute on function public.op_activas_token(text) to anon, authenticated;

-- Lo que ya estaba cargado en GSI: si el archivo es el certificado de calidad, pasa a "calidad"
update public.op_hitos h set paso = replace(h.paso, '_peso', '_calidad')
from public.op_operaciones o
where o.clave = h.clave and op_es_gsi(o.cliente) and h.paso in ('dr_peso', 'doc_peso')
  and coalesce(h.detalle, '') ~* '(calidad|quality)' and coalesce(h.detalle, '') !~* '(peso|weight)'
  and not exists (select 1 from public.op_hitos x where x.clave = h.clave and x.paso = replace(h.paso, '_peso', '_calidad'));

create or replace function public.op_calcular_alertas()
returns table (
  clave text, cv text, lote text, cliente text, destino text, responsable text,
  paso text, nivel text, mensaje text, fecha_limite date, en_mail boolean, mail_url text
)
language sql
security definer set search_path = public
stable
as $$
  with o as (
    select op.*,
      coalesce((select fecha from op_hitos h where h.clave = op.clave and h.paso = 'firma'), op.fecha_contrato) as f_firma,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'firma') as firma,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'etiqueta') as etiqueta,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'anticipo') as anticipo,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'ip') as ip,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'retiro') as retiro,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'retiro') as f_retiro,
      -- Ya cargó: los pasos previos a la carga dejan de alertar aunque no estén registrados
      (exists (select 1 from op_hitos h where h.clave = op.clave
              and (h.paso in ('camiones', 'retiro', 'consolidado', 'ddee_recibida', 'ddee_enviada', 'ddee_aprobada',
                              'drafts', 'draft_enviado', 'draft_aprobado', 'draft_modif', 'draft_reenviado',
                              'originales', 'flete', 'liberacion_bl', 'envio_docs', 'cobranza', 'cruce', 'descarga')
                   or h.paso like 'dr\_%' or h.paso like 'doc\_%'))
       -- coalesce: sin fecha de consolidado (siempre en los terrestres) daba null y no alertaba nada
       or coalesce(op.fecha_carga_planta < op_hoy(), false)
       or coalesce(op.fecha_consolidado < op_hoy(), false)) as cargada,
      -- Ya consolidó: hay consolidado o cualquier paso posterior, o la fecha de consolidado ya pasó
      (exists (select 1 from op_hitos h where h.clave = op.clave
              and (h.paso in ('consolidado', 'ddee_recibida', 'ddee_enviada', 'ddee_aprobada',
                              'drafts', 'draft_enviado', 'draft_aprobado', 'draft_modif', 'draft_reenviado',
                              'originales', 'flete', 'liberacion_bl', 'envio_docs', 'cobranza')
                   or h.paso like 'dr\_%' or h.paso like 'doc\_%'))
       or coalesce(op.fecha_consolidado < op_hoy(), false)) as consolidada,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'draft_enviado') as f_draft_env,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'draft_enviado') as draft_env,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'draft_aprobado') as f_draft_ok,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'draft_aprobado') as draft_ok,
      -- Originales completos: marcado (a mano o por el scan) o todos los documentos originales
      -- (terrestres: fito, CO, factura, MIC/CRT y PL)
      (exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'originales')
       or (not op_es_terrestre(op.destino) and (select count(distinct h.paso) from op_hitos h where h.clave = op.clave
           and h.paso in ('doc_fumigacion', 'doc_co', 'doc_fito', 'doc_bl', 'doc_pl', 'doc_factura'))
          = 6 and op_peso_ok(op.clave, op.cliente, 'doc_'))
       or (op_es_terrestre(op.destino) and (select count(distinct h.paso) from op_hitos h where h.clave = op.clave
           and h.paso in ('doc_co', 'doc_factura', 'doc_crt', 'doc_pl')) = 4
           -- el azúcar a veces va sin fito: no se exige
           and (op.producto ~* 'az[uú]car' or exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'doc_fito')))) as originales,
      -- Cuándo se completaron los originales (marcado o el último documento original que llegó)
      coalesce((select fecha from op_hitos h where h.clave = op.clave and h.paso = 'originales'),
               (select max(fecha) from op_hitos h where h.clave = op.clave and h.paso like 'doc\_%')) as f_orig,
      -- Scan de originales enviado al cliente: tildado a mano, o el mail con el adjunto "scan cv ..."
      -- (el robot lo registra como "originales" con fuente mail)
      exists (select 1 from op_hitos h where h.clave = op.clave
              and (h.paso = 'scan_enviado' or (h.paso = 'originales' and h.fuente = 'mail'))) as scan,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'flete') as flete,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'proforma') as proforma,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'ddee_recibida') as ddee_recibida,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'ddee_aprobada') as ddee_aprobada,
      -- Draft BL que manda el forwarder (del mail o de la carpeta)
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'dr_bl') as f_draft_bl,
      -- ISB: drafts de peso y calidad y de fumigación; y cuándo se le mandó el draft del BL
      op_peso_ok(op.clave, op.cliente, 'dr_') as dr_peso,
      op_es_gsi(op.cliente) as gsi,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_fumigacion') as dr_fumigacion,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'bl_a_isb') as f_bl_isb,
      -- Solapa ANALISIS de la planilla: análisis de ISB cargado y sus modificaciones (col. D)
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'analisis_isb') as analisis_isb,
      -- fecha en que el robot vio el análisis por primera vez en la solapa
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'analisis_isb') as f_analisis,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'analisis_modif') as analisis_modif,
      (select count(distinct h.paso) from op_hitos h where h.clave = op.clave
        and h.paso in ('dr_co', 'dr_fito', 'dr_bl', 'dr_pl')) = 4 as otros_drafts,
      -- Drafts completos: todos los de la lista con tilde (o el paso marcado a mano) y cuándo se completaron
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'drafts') as f_drafts_manual,
      (select count(distinct h.paso) from op_hitos h where h.clave = op.clave
        and h.paso in ('dr_fumigacion', 'dr_co', 'dr_fito', 'dr_bl', 'dr_pl')) = 5
        and op_peso_ok(op.clave, op.cliente, 'dr_') as drafts_base,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_factura_silver') as dr_silver,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_gmo') as dr_gmo,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_co') as dr_co,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_fito') as dr_fito,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_pl') as dr_pl,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'dr_factura') as dr_factura,
      -- Factura Argreen: se hace con el BL original (fechado)
      (select h.fecha from op_hitos h where h.clave = op.clave and h.paso = 'doc_bl') as f_bl_original,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'doc_factura') as factura_hecha,
      (select max(h.fecha) from op_hitos h where h.clave = op.clave
        and h.paso in ('dr_peso', 'dr_calidad', 'dr_fumigacion', 'dr_co', 'dr_fito', 'dr_bl', 'dr_pl', 'dr_factura_silver', 'dr_gmo')) as f_drafts_ult,
      -- GMO: se pide si hay borrador u original de GMO en la operación
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso in ('dr_gmo', 'doc_gmo', 'gmo_requerido')) as pide_gmo,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'doc_gmo') as gmo,
      -- Fito original recibido (el GMO se pide a los 2 días)
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'doc_fito') as f_fito,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'cobranza') as cobranza,
      -- Fecha del cobro (col. S de COBRANZAS; si está vacía, cuándo lo vio el robot)
      (select coalesce(h.fecha, h.updated_at::date) from op_hitos h where h.clave = op.clave and h.paso = 'cobranza') as f_cobro,
      exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'envio_docs') as envio_docs,
      op_es_copy_docs(op.payment_terms) as copy_docs,
      -- Originales que todavía no están (para decir por qué no salen los documentos)
      (select string_agg(n.nombre, ', ' order by n.ord) from (values
          (1, 'doc_bl', 'BL'), (2, 'doc_factura', 'factura'), (3, 'doc_pl', 'PL'), (4, 'doc_co', 'CO'),
          (5, 'doc_fito', 'fito'), (6, 'doc_peso', case when op_es_gsi(op.cliente) then 'peso' else 'peso y calidad' end),
          (7, 'doc_calidad', 'calidad'), (8, 'doc_fumigacion', 'fumigación'),
          (9, 'doc_gmo', 'GMO')) n(ord, paso, nombre)
        where not exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = n.paso)
          and (n.paso <> 'doc_gmo' or exists (select 1 from op_hitos h where h.clave = op.clave and h.paso in ('dr_gmo', 'gmo_requerido')))
          -- calidad aparte solo en GSI; en el resto un certificado de calidad cuenta como peso y calidad
          and (n.paso <> 'doc_calidad' or op_es_gsi(op.cliente))
          and (n.paso <> 'doc_peso' or op_es_gsi(op.cliente) or not exists (select 1 from op_hitos h where h.clave = op.clave and h.paso = 'doc_calidad'))
      ) as orig_faltan,
      -- Plazo de pago largo ("30 dias de la descarga"): se cobra N días después de la descarga
      op_plazo_cobro(op.payment_terms) as plazo,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'descarga') as f_descarga,
      -- Links a Gmail: el mail con que se mandaron los drafts, o una búsqueda por CV / AG
      (select mail_url from op_hitos h where h.clave = op.clave and h.paso = 'draft_enviado') as url_draft_env,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'draft_modif') as f_draft_modif,
      (select fecha from op_hitos h where h.clave = op.clave and h.paso = 'draft_reenviado') as f_draft_reenv,
      (select mail_url from op_hitos h where h.clave = op.clave and h.paso = 'draft_modif') as url_draft_modif,
      (select count(*) from op_mails m where m.clave = op.clave and m.paso = 'draft_modif' and m.estado = 'aplicado') as n_draft_modif,
      (select count(*) from op_mails m where m.clave = op.clave and m.paso = 'draft_reenviado' and m.estado = 'aplicado') as n_draft_reenv,
      coalesce(op.mail_cliente_url, 'https://mail.google.com/mail/#search/subject%3A%22' || op.cv || '%22') as url_cv,
      coalesce(op.mail_forwarder_url, op.mail_cliente_url, 'https://mail.google.com/mail/#search/subject%3A%22' || op.cv || '%22') as url_ffww,
      'https://mail.google.com/mail/#search/subject%3A%22AG%20' || substr(op.cv, 4) || '%22' as url_ag,
      op_es_terrestre(op.destino) as terrestre,
      op_es_control_union(op.destino) as control_union,
      op_hoy() as hoy
    from op_operaciones op
    where op.activa
  ),
  a as (
    -- Etiqueta: aprobada al menos 2 días antes de la carga en planta
    select o.*, 'etiqueta' as a_paso,
      case when o.hoy > o.fecha_carga_planta - 2 then 'vencida' else 'proxima' end as a_nivel,
      'Etiqueta sin aprobar: la carga en planta es el ' || to_char(o.fecha_carga_planta, 'DD/MM') as a_msg,
      o.fecha_carga_planta - 2 as a_lim, true as a_mail, o.url_cv as a_url
    from o where not o.etiqueta and not o.cargada and o.fecha_carga_planta is not null
      and o.hoy >= o.fecha_carga_planta - 5
    union all
    -- Anticipo: recordatorio cada 3 días desde la firma
    select o.*, 'anticipo', 'vencida',
      'Consultar anticipo: ' || (op_habiles(o.f_firma, o.hoy)) || ' días desde la firma del contrato',
      op_mas_habiles(o.f_firma, 3), ((op_habiles(o.f_firma, o.hoy)) % 3 = 0), o.url_cv
    from o where not o.anticipo and o.f_firma is not null
      -- Lleva anticipo: marcado a mano, o según las condiciones de pago (estas dejan de alertar si ya cargó)
      and coalesce(o.pide_anticipo, coalesce(o.payment_terms, '') ~* '(anticip|advance|adelant|previo)')
      and (o.pide_anticipo is true or not o.cargada)
      and op_habiles(o.f_firma, o.hoy) >= 3
    union all
    -- IP: 7 días desde la firma (solo destinos que lo piden)
    select o.*, 'ip',
      case when op_habiles(o.f_firma, o.hoy) > 7 then 'vencida' else 'proxima' end,
      'IP sin emitir: ' || (op_habiles(o.f_firma, o.hoy)) || ' días desde la firma del contrato',
      op_mas_habiles(o.f_firma, 7), true, o.url_cv
    from o where not o.ip and o.f_firma is not null
      -- Lleva IP: marcado a mano, o según el destino (este deja de alertar si ya cargó)
      and coalesce(o.pide_ip, coalesce(o.destino, '') ~* '(pakist|karachi|filipin|manila|venezuel|cabello|colombia|buenaventura|cartagena)')
      and (o.pide_ip is true or not o.cargada)
      and o.hoy >= op_mas_habiles(o.f_firma, 5)
    union all
    -- Proforma: el día antes del consolidado, si todavía no se envió
    select o.*, 'proforma', 'vencida',
      'Enviar proforma: el consolidado es el ' || to_char(o.fecha_consolidado, 'DD/MM'),
      o.fecha_consolidado - 1, true, null::text
    from o where not o.terrestre and not o.proforma and not o.consolidada and o.fecha_consolidado is not null
      and o.hoy >= o.fecha_consolidado - 1
    union all
    -- Terrestres: proforma y apertura de embarque el día antes de la carga en planta
    select o.*, 'proforma', 'vencida',
      'Enviar proforma y apertura de embarque: la carga en planta es el ' || to_char(o.fecha_carga_planta, 'DD/MM'),
      o.fecha_carga_planta - 1, true, null::text
    from o where o.terrestre and not o.proforma and not o.cargada and o.fecha_carga_planta is not null
      and o.hoy >= o.fecha_carga_planta - 1
    union all
    -- DDEE: Reymar la manda después del consolidado; tiene que estar aprobada antes del corte documental
    select o.*, 'ddee_aprobada',
      case when o.corte_documental is null or o.hoy >= o.corte_documental - 1 then 'vencida' else 'proxima' end,
      'Aprobar DDEE' || coalesce(': corte documental el ' || to_char(o.corte_documental, 'DD/MM'), ''),
      o.corte_documental - 1, true, null::text
    from o where o.ddee_recibida and not o.ddee_aprobada and not o.draft_ok and not o.originales
    union all
    -- Contenedores retirados con el lote sin Apto en calidad
    select o.*, 'retiro', 'vencida',
      'Contenedores retirados y el lote todavía no está Apto en calidad',
      null::date, true, null::text
    from o where o.retiro and not o.cobranza
      and o.f_retiro >= (select valor::date from op_config where op_config.clave = 'inicio_control_calidad')
      and not op_tiene_apto(o.clave, o.cv)
      and not o.consolidada
    union all
    -- Mandar drafts al cliente: recién cuando están todos los drafts con tilde.
    -- Amarillo el día que se completan, rojo desde el día hábil siguiente.
    select o.*, 'draft_enviado',
      case when op_habiles(coalesce(o.f_drafts_manual, o.f_drafts_ult), o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Mandar drafts al cliente: están todos desde el ' || to_char(coalesce(o.f_drafts_manual, o.f_drafts_ult), 'DD/MM'),
      op_mas_habiles(coalesce(o.f_drafts_manual, o.f_drafts_ult), 1), true, o.url_cv
    from o where not o.terrestre and not o.draft_env and not o.draft_ok and not o.originales
      and (o.f_drafts_manual is not null
           or (o.drafts_base and (not o.silver or o.dr_silver) and (not o.pide_gmo or o.dr_gmo)))
      and coalesce(o.f_drafts_manual, o.f_drafts_ult) is not null
    union all
    -- Faltan drafts: llegó el draft del BL y todavía falta alguno de los demás
    -- (los de ISB tienen su propio aviso; en Control Union van acá)
    select o.*, 'drafts',
      case when op_habiles(o.f_draft_bl, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Faltan drafts: ' || concat_ws(', ',
        case when o.control_union and not o.dr_peso then 'reportes Control Union' end,
        case when o.control_union and not o.dr_fumigacion then 'fumigación' end,
        case when o.gsi and not o.dr_peso then 'certificados de peso y calidad' end,
        case when not o.dr_co then 'CO' end,
        case when not o.dr_fito then 'fito' end,
        case when not o.dr_pl then 'PL' end,
        case when o.silver and not o.dr_silver then 'factura Silver' end,
        case when o.pide_gmo and not o.dr_gmo then 'GMO' end)
        || ' (el draft del BL llegó el ' || to_char(o.f_draft_bl, 'DD/MM') || ')',
      op_mas_habiles(o.f_draft_bl, 1), true, o.url_cv
    from o where not o.terrestre and o.f_draft_bl is not null and o.f_drafts_manual is null
      and not o.draft_env and not o.draft_ok and not o.originales
      and ((o.control_union and not (o.dr_peso and o.dr_fumigacion))
           or (o.gsi and not o.dr_peso)
           or not (o.dr_co and o.dr_fito and o.dr_pl)
           or (o.silver and not o.dr_silver) or (o.pide_gmo and not o.dr_gmo))
    union all
    -- Análisis de ISB cargado en la solapa ANALISIS pero sin las modificaciones (col. D):
    -- sin eso no se pueden mandar los drafts. Amarillo el día que se carga el análisis,
    -- rojo desde el día siguiente (el draft del BL suele llegar antes, no sirve de referencia).
    select o.*, 'analisis_modif',
      case when op_habiles(coalesce(o.f_analisis, o.hoy), o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Faltan las modificaciones del análisis de ISB',
      op_mas_habiles(coalesce(o.f_analisis, o.hoy), 1), true, o.url_cv
    from o where not o.terrestre and o.analisis_isb and not o.analisis_modif
      and not o.draft_env and not o.draft_ok and not o.originales
    union all
    -- ISB: llegó el draft del BL y todavía no se lo mandamos a ISB para que haga sus drafts
    select o.*, 'draft_isb',
      case when op_habiles(o.f_draft_bl, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Mandar el draft del BL a ISB (llegó el ' || to_char(o.f_draft_bl, 'DD/MM') || '): faltan '
        || concat_ws(' y ', case when not o.gsi and not o.dr_peso then 'peso y calidad' end, case when not o.dr_fumigacion then 'fumigación' end),
      op_mas_habiles(o.f_draft_bl, 1), true, o.url_cv
    from o where not o.terrestre and not o.control_union and o.f_draft_bl is not null and o.f_bl_isb is null
      and not ((o.gsi or o.dr_peso) and o.dr_fumigacion) and not o.draft_env and not o.draft_ok and not o.originales
    union all
    -- ISB: ya tiene el draft del BL y están todos los demás drafts; solo faltan los de ISB
    select o.*, 'draft_isb',
      case when op_habiles(o.f_bl_isb, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Solo faltan los drafts de ISB (' || concat_ws(' y ', case when not o.gsi and not o.dr_peso then 'peso y calidad' end,
        case when not o.dr_fumigacion then 'fumigación' end) || '): el BL se les mandó el ' || to_char(o.f_bl_isb, 'DD/MM'),
      op_mas_habiles(o.f_bl_isb, 1), true, o.url_cv
    from o where not o.terrestre and not o.control_union and o.f_bl_isb is not null and o.otros_drafts
      and (not o.gsi or o.dr_peso)
      and not ((o.gsi or o.dr_peso) and o.dr_fumigacion) and not o.draft_env and not o.draft_ok and not o.originales
    union all
    -- El cliente pidió cambios en los drafts y todavía no se reenviaron
    select o.*, 'draft_modif',
      case when op_habiles(o.f_draft_modif, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'El cliente pidió cambios en los drafts el ' || to_char(o.f_draft_modif, 'DD/MM') || ': falta reenviarlos',
      op_mas_habiles(o.f_draft_modif, 1), true, coalesce(o.url_draft_modif, o.url_cv)
    from o where not o.terrestre and o.f_draft_modif is not null
      and (o.f_draft_reenv is null or o.f_draft_reenv < o.f_draft_modif
           or (o.f_draft_reenv = o.f_draft_modif and o.n_draft_modif > o.n_draft_reenv))
      and not o.draft_ok and not o.originales
    union all
    -- Consultar aprobación: desde el último envío (o reenvío), y no mientras falte reenviar cambios
    select o.*, 'draft_aprobado', 'vencida',
      'Consultar aprobación de drafts: enviados hace ' || (op_habiles(greatest(o.f_draft_env, o.f_draft_reenv), o.hoy)) || ' días',
      op_mas_habiles(greatest(o.f_draft_env, o.f_draft_reenv), 1), true, case when o.url_cv like '%#search/subject%' then coalesce(o.url_draft_env, o.url_cv) else o.url_cv end
    from o where not o.terrestre and o.draft_env and not o.draft_ok and not o.originales and o.f_draft_env is not null
      and not (o.f_draft_modif is not null and (o.f_draft_reenv is null or o.f_draft_reenv < o.f_draft_modif
                or (o.f_draft_reenv = o.f_draft_modif and o.n_draft_modif > o.n_draft_reenv)))
      and op_habiles(greatest(o.f_draft_env, o.f_draft_reenv), o.hoy) >= 1
    union all
    -- Originales: a las 48 hs de la aprobación de drafts
    select o.*, 'originales',
      case when op_habiles(o.f_draft_ok, o.hoy) >= 2 then 'vencida' else 'proxima' end,
      'Faltan originales: ' || (op_habiles(o.f_draft_ok, o.hoy)) || ' días desde la aprobación de drafts',
      op_mas_habiles(o.f_draft_ok, 2), true, o.url_ag
    from o where o.draft_ok and not o.originales and o.f_draft_ok is not null
      and op_habiles(o.f_draft_ok, o.hoy) >= 1
    union all
    -- Scan de originales al cliente (marítimas): amarilla el día que se completan los originales,
    -- roja desde el día hábil siguiente. Solo para originales completados desde que existe el paso.
    select o.*, 'scan_enviado',
      case when op_habiles(o.f_orig, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Originales completos el ' || to_char(o.f_orig, 'DD/MM') || ': falta mandarle el scan al cliente',
      op_mas_habiles(o.f_orig, 1), true, o.url_cv
    from o where not o.terrestre and o.originales and not o.scan and o.f_orig is not null
      and o.f_orig >= coalesce((select valor::date from op_config where op_config.clave = 'inicio_scan_originales'), o.hoy)
    union all
    -- Factura: con el BL original (fechado) ya se puede facturar. Amarilla el día que llega el
    -- BL, roja desde el día hábil siguiente.
    select o.*, 'factura',
      case when op_habiles(o.f_bl_original, o.hoy) >= 1 then 'vencida' else 'proxima' end,
      'Falta la factura: el BL original llegó el ' || to_char(o.f_bl_original, 'DD/MM'),
      op_mas_habiles(o.f_bl_original, 1), true, o.url_ag
    from o where not o.factura_hecha and o.f_bl_original is not null
    union all
    -- GMO: tarda 6 días hábiles desde que llega el fito original. Aviso amarillo
    -- desde el día 5; rojo cuando pasaron más de 6.
    select o.*, 'gmo',
      case when op_habiles(o.f_fito, o.hoy) > 6 then 'vencida' else 'proxima' end,
      'Falta el GMO original: ' || (op_habiles(o.f_fito, o.hoy)) || ' días desde que llegó el fito original',
      op_mas_habiles(o.f_fito, 6), true, o.url_ag
    from o where o.pide_gmo and not o.gmo and o.f_fito is not null
      and op_habiles(o.f_fito, o.hoy) >= 5
    union all
    -- Flete: 15 / 10 / 5 días antes del ETA según tipo de BL (igual que PAGOS FLETES)
    select * from (
      select o.*, 'flete' as a_paso,
        case when o.hoy > o.eta - d.dias then 'vencida' else 'proxima' end as a_nivel,
        'Pedir pago de flete: ETA ' || to_char(o.eta, 'DD/MM') || ', BL ' || coalesce(nullif(trim(o.tipo_bl), ''), 'sin dato') as a_msg,
        o.eta - d.dias as a_lim, true as a_mail, o.url_ffww as a_url
      from o
      cross join lateral (select case
          when coalesce(o.tipo_bl, '') ~* 'telex' then 5
          when coalesce(o.tipo_bl, '') ~* 'destino' then 10
          when coalesce(o.tipo_bl, '') ~* 'origin' then 15
          else 10 end as dias) d
      where not o.terrestre and not o.flete and o.eta is not null and o.hoy >= o.eta - d.dias - 3
    ) f
    union all
    -- Envío de documentos, CAD (al banco): se mandan unos 10 días antes del ETA. Amarilla desde
    -- 13 días antes, roja desde 10. Si ya se cobró, los documentos salieron.
    select o.*, 'envio_docs',
      case when o.hoy > o.eta - 10 then 'vencida' else 'proxima' end,
      'Enviar documentos al banco: ETA ' || to_char(o.eta, 'DD/MM') ||
        case when not o.originales and o.orig_faltan is not null then '. Faltan originales: ' || o.orig_faltan else '' end,
      o.eta - 10, true, o.url_ag
    from o where not o.terrestre and not o.copy_docs and not o.envio_docs and not o.cobranza
      and o.eta is not null and o.hoy >= o.eta - 13
    union all
    -- Envío de documentos, copy docs (y condiciones mixtas con anticipo / TT): se mandan los
    -- originales cuando el cobro figura COBRADO en COBRANZAS. Amarilla ese día y el siguiente
    -- hábil, roja después.
    select o.*, 'envio_docs',
      case when op_habiles(o.f_cobro, o.hoy) > 1 then 'vencida' else 'proxima' end,
      'Cobrado el ' || to_char(o.f_cobro, 'DD/MM') || ': enviar los documentos originales' ||
        case when not o.originales and o.orig_faltan is not null then '. Faltan: ' || o.orig_faltan else '' end,
      op_mas_habiles(o.f_cobro, 1), true, o.url_ag
    from o where not o.terrestre and o.copy_docs and not o.envio_docs and o.cobranza and o.f_cobro is not null
    union all
    -- Cobranza: 10 días antes del arribo
    select o.*, 'cobranza',
      case when o.hoy > o.eta - 10 then 'vencida' else 'proxima' end,
      'Cobranza pendiente: ETA ' || to_char(o.eta, 'DD/MM'),
      o.eta - 10, true, o.url_cv
    from o where not o.cobranza and o.plazo is null and o.eta is not null and o.hoy >= o.eta - 13
    union all
    -- Cobranza con plazo ("30 dias de la descarga"): se ve desde 10 días antes del ETA (o desde la
    -- descarga) con la cuenta regresiva hasta el vencimiento: N días después de la descarga, o
    -- del ETA mientras el transporte no avise la descarga.
    select o.*, 'cobranza',
      case when o.hoy > c.vence then 'vencida' else 'proxima' end,
      'Plazo de cobro: ' || regexp_replace(trim(o.payment_terms), '\s+', ' ', 'g') || '. ' ||
        case when o.f_descarga is not null then 'Descargó el ' || to_char(o.f_descarga, 'DD/MM')
             else 'Sin aviso de descarga, se cuenta desde el ETA ' || to_char(o.eta, 'DD/MM') end || ': ' ||
        case when c.vence > o.hoy then 'faltan ' || (c.vence - o.hoy) || case when c.vence - o.hoy = 1 then ' día' else ' días' end ||
                                       ' (vence el ' || to_char(c.vence, 'DD/MM') || ')'
             when c.vence = o.hoy then 'vence hoy'
             else 'venció el ' || to_char(c.vence, 'DD/MM') || ', hace ' || (o.hoy - c.vence) ||
                  case when o.hoy - c.vence = 1 then ' día' else ' días' end end,
      c.vence, true, o.url_cv
    from o cross join lateral (select coalesce(o.f_descarga, o.eta) + o.plazo as vence) c
    where not o.cobranza and o.plazo is not null and c.vence is not null
      and (o.f_descarga is not null or o.hoy >= o.eta - 10)
  )
  select a.clave, a.cv, a.lote, a.cliente, a.destino, a.responsable,
         a.a_paso, a.a_nivel, a.a_msg, a.a_lim, a.a_mail, a.a_url
  from a
  order by case a.a_nivel when 'vencida' then 0 else 1 end, a.a_lim nulls first, a.clave;
$$;

select string_agg(h.clave || ' ' || h.paso || ': ' || coalesce(h.detalle, 'a mano'), ' ## ' order by h.clave, h.paso) as gsi_peso_calidad
from public.op_hitos h join public.op_operaciones o on o.clave = h.clave
where op_es_gsi(o.cliente) and o.activa and (h.paso like '%_peso' or h.paso like '%_calidad');
