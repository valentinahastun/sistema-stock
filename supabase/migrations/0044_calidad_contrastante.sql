-- 0044: granos de color contrastante (porotos de otro color), aparte de los daños.
-- No suma a "Daños totales".
alter table public.registros_calidad add column if not exists pct_contrastante numeric;
select 'listo' as resultado;
