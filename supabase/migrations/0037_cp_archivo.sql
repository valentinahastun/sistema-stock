-- 0037: la carta de porte (PDF o foto) queda guardada con cada ingreso y egreso.
alter table public.movimientos_stock add column if not exists cp_url text;
select 'CP guardadas listas' as resultado;
