import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import { FormBolsas, BotonEliminarBolsas, CargarBolsasEgreso, InicioBolsas } from "@/components/Bolsas";
import { TIPOS_BOLSA } from "@/lib/tiposBolsa";
import Link from "next/link";
import PestanasStock from "@/components/PestanasStock";

export const dynamic = "force-dynamic";

type Fila = { lisa_25: number; lisa_50: number; bigbag: number; argreen_25: number };
const fmt = (n: number) => (n ? n.toLocaleString("es-AR") : "–");
const dm = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "");
const nombreDe = (rel: any) => (!rel ? "" : Array.isArray(rel) ? rel[0]?.nombre ?? "" : rel.nombre);
const normCv = (cv: string | null) => (cv ?? "").toUpperCase().replace(/^CV\s*/, "").trim();

const ETIQUETA: Record<string, string> = {
  ingreso: "Ingreso",
  traslado_salida: "Traslado (sale)",
  traslado_entrada: "Traslado (entra)",
  ajuste: "Ajuste",
  proceso: "Proceso",
  egreso: "Salida con CP",
};

export default async function BolsasPage() {
  const supabase = createClient();
  const perfil = await getPerfilActual();
  const admin = perfil?.rol === "admin";

  const [{ data: plantas }, { data: stock, error }, { data: config }, { data: movs }, { data: usos }, { data: ops }] = await Promise.all([
    supabase.from("plantas").select("id, nombre").order("nombre"),
    supabase.from("bolsas_stock").select("*"),
    supabase.from("bolsas_config").select("inicio").eq("id", 1).maybeSingle(),
    supabase
      .from("bolsas_movimientos")
      .select("id, fecha, tipo, planta_id, lisa_25, lisa_50, bigbag, argreen_25, proveedor, remito, archivo_url, observaciones, traslado_id, plantas(nombre)")
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(300),
    supabase.from("bolsas_usos").select("*").order("fecha", { ascending: false }).limit(300),
    supabase.from("op_operaciones").select("cv, tipo_bolsas"),
  ]);

  if (error)
    return (
      <div className="text-sm text-red-700">
        Falta crear las tablas de bolsas en la base (script 0032_bolsas.sql). Detalle: {error.message}
      </div>
    );

  const nombrePlanta = new Map((plantas ?? []).map((p) => [p.id, p.nombre]));
  const porPlanta = new Map<string, Fila>((stock ?? []).map((s: any) => [s.planta_id, s]));
  const filas = (plantas ?? [])
    .map((p) => ({ id: p.id, nombre: p.nombre, ...(porPlanta.get(p.id) ?? { lisa_25: 0, lisa_50: 0, bigbag: 0, argreen_25: 0 }) }))
    .filter((f) => porPlanta.has(f.id));
  const total = filas.reduce<Fila>(
    (t, f) => ({ lisa_25: t.lisa_25 + f.lisa_25, lisa_50: t.lisa_50 + f.lisa_50, bigbag: t.bigbag + f.bigbag, argreen_25: t.argreen_25 + f.argreen_25 }),
    { lisa_25: 0, lisa_50: 0, bigbag: 0, argreen_25: 0 }
  );

  // Tipo de bolsa de cada operación (columna TYPE BAGS de VENTAS)
  const tipoPorCv = new Map<string, "lisa" | "argreen">();
  (ops ?? []).forEach((o: any) => {
    if (!o.cv || !o.tipo_bolsas) return;
    tipoPorCv.set(normCv(o.cv), /argreen|marca|impres|logo/i.test(o.tipo_bolsas) ? "argreen" : "lisa");
  });
  const tipoSugerido = (cv: string | null) => {
    const c = normCv(cv);
    if (!c) return "lisa" as const;
    for (const [k, v] of Array.from(tipoPorCv)) if (c.includes(k) || k.includes(c)) return v;
    return "lisa" as const;
  };

  const sinBolsas = (usos ?? []).filter((u: any) => u.faltan_bolsas);
  const historial = [
    ...(movs ?? []).map((m: any) => ({
      id: m.id,
      manual: true,
      fecha: m.fecha as string,
      tipo: m.tipo as string,
      planta: nombreDe(m.plantas),
      signo: m.tipo === "traslado_salida" ? -1 : 1,
      detalle: [
        m.remito ? `Remito ${m.remito}` : null,
        m.proveedor,
        m.observaciones,
      ]
        .filter(Boolean)
        .join(" · "),
      archivo: m.archivo_url as string | null,
      traslado: !!m.traslado_id,
      c: m as Fila,
    })),
    ...(usos ?? [])
      .filter((u: any) => !u.faltan_bolsas)
      .map((u: any) => ({
        id: `${u.origen}-${u.ref_id}`,
        manual: false,
        fecha: u.fecha as string,
        tipo: u.origen as string,
        planta: nombrePlanta.get(u.planta_id) ?? "",
        signo: -1,
        detalle: u.detalle as string,
        archivo: null,
        traslado: false,
        c: u as Fila,
      })),
  ].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));

  // Lo que se movió, en pocas palabras: "+500 lisas 25 · −20 big bags"
  const CORTO: Record<string, string> = { lisa_25: "lisas 25", lisa_50: "lisas 50", bigbag: "big bags", argreen_25: "Argreen 25" };
  const resumen = (c: Fila, signo: number) =>
    TIPOS_BOLSA.filter((t) => (c as any)[t.k]).map((t) => {
      const v = (c as any)[t.k] * signo;
      return (
        <span key={t.k} className={`inline-block mr-3 whitespace-nowrap ${v < 0 ? "text-red-700" : "text-emerald-700"}`}>
          {v > 0 ? "+" : "−"}
          {Math.abs(v).toLocaleString("es-AR")} <span className="text-gray-500">{CORTO[t.k]}</span>
        </span>
      );
    });

  return (
    <div>
      <Link href="/" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Inicio
      </Link>
      <div className="flex items-center justify-between mb-2 mt-2">
        <h1 className="text-xl font-semibold text-brand-navy">Stock</h1>
      </div>
      <PestanasStock activa="bolsas" />

      <div className="space-y-5">
        {admin && <FormBolsas plantas={plantas ?? []} />}

        {sinBolsas.length > 0 && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
            <div className="text-sm font-semibold text-amber-900">
              {sinBolsas.length === 1 ? "1 salida" : `${sinBolsas.length} salidas`} de mercadería procesada sin el número de bolsas
            </div>
            <p className="text-xs text-amber-800 mb-2">La CP no traía las bolsas. Cargalas para que se descuenten de la planta.</p>
            <div className="divide-y divide-amber-200/70">
              {sinBolsas.map((u: any) => (
                <div key={u.ref_id} className="py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="text-gray-600 w-20 tabular-nums">{dm(u.fecha)}</span>
                  <span className="w-28">{nombrePlanta.get(u.planta_id)}</span>
                  <span className="flex-1 min-w-[10rem] text-gray-700">{u.detalle}</span>
                  {admin && <CargarBolsasEgreso id={u.ref_id} tipoSugerido={tipoSugerido(u.detalle.split(" · ")[1] ?? null)} />}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Stock por planta */}
        {filas.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">
            Todavía no hay bolsas cargadas. Empezá con <b>Stock inicial / ajuste</b> en cada planta.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filas.map((f) => (
              <div key={f.id} className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm p-4">
                <div className="font-semibold text-brand-navy mb-2">{f.nombre}</div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                  {TIPOS_BOLSA.map((t) => {
                    const n = (f as any)[t.k] as number;
                    return (
                      <div key={t.k}>
                        <dt className="text-[11px] uppercase tracking-wide text-gray-500">{t.nombre}</dt>
                        <dd className={`text-lg tabular-nums ${n < 0 ? "text-red-700 font-semibold" : n ? "text-gray-900" : "text-gray-300"}`}>
                          {n ? n.toLocaleString("es-AR") : "0"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            ))}
            {filas.length > 1 && (
              <div className="rounded-xl bg-gray-50 ring-1 ring-gray-100 p-4">
                <div className="font-semibold text-gray-600 mb-2">Total</div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                  {TIPOS_BOLSA.map((t) => (
                    <div key={t.k}>
                      <dt className="text-[11px] uppercase tracking-wide text-gray-500">{t.nombre}</dt>
                      <dd className="text-lg tabular-nums text-gray-700">{((total as any)[t.k] as number).toLocaleString("es-AR")}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
        {filas.some((f) => TIPOS_BOLSA.some((t) => (f as any)[t.k] < 0)) && (
          <p className="text-xs text-red-700 -mt-2">En rojo: se usaron más bolsas de las cargadas. Falta un remito o un ajuste en esa planta.</p>
        )}

        {/* Movimientos */}
        <div>
          <h2 className="text-sm font-semibold text-gray-700 mb-2">Movimientos</h2>
          {historial.length === 0 ? (
            <p className="text-sm text-gray-500">Sin movimientos todavía.</p>
          ) : (
            <div className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm divide-y divide-gray-100">
              {historial.map((h) => (
                <div key={h.id} className="px-4 py-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                  <span className="w-20 text-gray-500 tabular-nums">{dm(h.fecha)}</span>
                  <span className="w-28 text-gray-700">{h.planta}</span>
                  <span className="w-44 min-w-0">
                    <span className="font-medium text-gray-800">{ETIQUETA[h.tipo] ?? h.tipo}</span>
                    {h.detalle && <span className="block text-xs text-gray-500 truncate">{h.detalle}</span>}
                  </span>
                  <span className="flex-1 min-w-[12rem]">{resumen(h.c, h.signo)}</span>
                  <span className="flex items-center gap-3">
                    {h.archivo && (
                      <a href={h.archivo} target="_blank" rel="noreferrer" className="text-xs text-brand-navy underline">
                        Ver remito
                      </a>
                    )}
                    {admin && h.manual && <BotonEliminarBolsas id={h.id} traslado={h.traslado} />}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="text-xs text-gray-400">
          Entran por remito, traslado o ajuste. Salen al cerrar un proceso (mercadería natural) o con la CP de salida (mercadería que entró
          procesada). <InicioBolsas inicio={config?.inicio ?? "2026-12-01"} puedeEditar={admin} />
        </p>
      </div>
    </div>
  );
}
