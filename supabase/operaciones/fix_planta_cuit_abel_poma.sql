-- Compra Abel Poma 15/12 (48 tn Poroto Alubia): el robot leyó el CUIT como planta y creó la
-- planta "20279105061". La mercadería está en BIURRUM: se muda el lote y se borra esa planta.
do $$
declare
  v_mala uuid := 'ab6bd744-7632-403b-b4af-5088a6957080';
  v_biurrum uuid := (select id from plantas where upper(trim(nombre)) = 'BIURRUM' limit 1);
begin
  if v_biurrum is null then raise exception 'No encuentro la planta BIURRUM'; end if;
  update stock_compras set planta = 'BIURRUM', updated_at = now()
   where lote_id in (select id from lotes where planta_id = v_mala);
  update lotes set planta_id = v_biurrum where planta_id = v_mala;
  update movimientos_stock set planta_id = v_biurrum where planta_id = v_mala;
  delete from plantas where id = v_mala;
end $$;

select pl.nombre as planta, po.nombre as productor, l.cantidad_ingresada as tn, l.fecha_ingreso
from lotes l join plantas pl on pl.id = l.planta_id left join productores po on po.id = l.productor_id
where po.nombre ilike '%poma%';
