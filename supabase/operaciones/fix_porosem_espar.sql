-- Porosem: su mercadería está en ESPAR (no en una planta "POROSEM").
-- Muda los 2 lotes (CV 26-146 Colorado Light 48 tn y CV 26-147 Colorado Dark 50 tn, solo tienen el ingreso)
-- y borra la planta POROSEM que había creado sola la sincronización de COMPRAS.
do $$
declare
  v_espar uuid := (select id from plantas where upper(trim(nombre)) = 'ESPAR' limit 1);
  v_porosem uuid := '121ea5a9-d0ec-4f23-818e-33f31e18d91a';
begin
  if v_espar is null then raise exception 'No encuentro la planta ESPAR'; end if;
  update lotes set planta_id = v_espar where planta_id = v_porosem;
  update movimientos_stock set planta_id = v_espar where planta_id = v_porosem;
  update stock_compras set planta = 'ESPAR', updated_at = now()
   where lote_id in (select id from lotes where planta_id = v_espar) and cv in ('CV 26-146', 'CV 26-147');
  begin
    delete from plantas where id = v_porosem;
  exception when foreign_key_violation then
    raise notice 'La planta POROSEM sigue usada en otra tabla: no se borró';
  end;
end $$;

select pl.nombre as planta, l.cv, l.cantidad_ingresada as tn, l.estado
from lotes l join plantas pl on pl.id = l.planta_id
where pl.nombre = 'ESPAR' order by l.cv;
