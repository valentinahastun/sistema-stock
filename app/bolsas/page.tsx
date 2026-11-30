import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import { FormBolsas, BotonEliminarBolsas, CargarBolsasEgreso, InicioBolsas } from "@/components/Bolsas";
import { TIPOS_BOLSA } from "@/lib/tiposBolsa";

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
      <div className="max-w-3xl mx-auto p-6 text-sm text-red-700">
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

  const celda = (n: number, signo = 1) => {
    if (!n) return <span className="text-gray-300">–</span>;
    const v = n * signo;
    return <span className={v < 0 ? "text-red-700" : "text-emerald-700"}>{v > 0 ? "+" : ""}{v.toLocaleString("es-AR")}</span>;
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand-navy">Bolsas</h1>
        <p className="text-sm text-gray-500 mt-1">
          Stock de bolsas vacías en cada planta. Entran por remito, traslado o ajuste. Salen al cerrar un proceso (mercadería natural) o con la CP de
          salida (mercadería que entró procesada).{" "}
          <InicioBolsas inicio={config?.inicio ?? "2026-12-01"} puedeEditar={admin} />
        </p>
      </div>

      <div className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
            <tr>
              <th className="text-left px-3 py-2">Planta</th>
              {TIPOS_BOLSA.map((t) => (
                <th key={t.k} className="text-right px-3 py-2">
                  {t.nombre}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-gray-500">
                  Todavía no hay bolsas cargadas. Empezá con "Stock inicial / ajuste" en cada planta.
                </td>
              </tr>
            )}
            {filas.map((f) => (
              <tr key={f.id} className="border-t border-gray-100">
                <td className="px-3 py-2 font-medium">{f.nombre}</td>
                {TIPOS_BOLSA.map((t) => {
                  const n = (f as any)[t.k] as number;
                  return (
                    <td key={t.k} className={`px-3 py-2 text-right tabular-nums ${n < 0 ? "text-red-700 font-medium" : ""}`}>
                      {fmt(n)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {filas.length > 1 && (
              <tr className="border-t border-gray-200 bg-gray-50 font-medium">
                <td className="px-3 py-2">Total</td>
                {TIPOS_BOLSA.map((t) => (
                  <td key={t.k} className="px-3 py-2 text-right tabular-nums">
                    {fmt((total as any)[t.k])}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {filas.some((f) => TIPOS_BOLSA.some((t) => (f as any)[t.k] < 0)) && (
        <p className="text-xs text-red-700 -mt-4">En rojo: se usaron más bolsas de las que había cargadas. Falta un remito o un ajuste en esa planta.</p>
      )}

      {admin && <FormBolsas plantas={plantas ?? []} />}

      {sinBolsas.length > 0 && (
        <div className="bg-amber-50 ring-1 ring-amber-200 rounded-xl p-4 space-y-2">
          <div className="text-sm font-medium text-amber-900">
            ⚠️ {sinBolsas.length === 1 ? "Hay 1 salida" : `Hay ${sinBolsas.length} salidas`} de mercadería procesada sin el número de bolsas
          </div>
          <p className="text-xs text-amber-800">La CP no traía las bolsas. Cargalas a mano para que se descuenten del stock de la planta.</p>
          <div className="divide-y divide-amber-200">
            {sinBolsas.map((u: any) => (
              <div key={u.ref_id} className="py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className="text-gray-600 w-20">{dm(u.fecha)}</span>
                <span className="w-28">{nombrePlanta.get(u.planta_id)}</span>
                <span className="flex-1 min-w-[10rem]">{u.detalle}</span>
                {admin && <CargarBolsasEgreso id={u.ref_id} tipoSugerido={tipoSugerido(u.detalle.split(" · ")[1] ?? null)} />}
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="text-lg font-semibold text-brand-navy mb-2">Movimientos</h2>
        <div className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
              <tr>
                <th className="text-left px-3 py-2">Fecha</th>
                <th className="text-left px-3 py-2">Planta</th>
                <th className="text-left px-3 py-2">Movimiento</th>
                {TIPOS_BOLSA.map((t) => (
                  <th key={t.k} className="text-right px-3 py-2 whitespace-nowrap">
                    {t.nombre}
                  </th>
                ))}
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {historial.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-gray-500">
                    Sin movimientos.
                  </td>
                </tr>
              )}
              {historial.map((h) => (
                <tr key={h.id} className="border-t border-gray-100 align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{dm(h.fecha)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{h.planta}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{ETIQUETA[h.tipo] ?? h.tipo}</div>
                    {h.detalle && <div className="text-xs text-gray-500">{h.detalle}</div>}
                    {h.archivo && (
                      <a href={h.archivo} target="_blank" rel="noreferrer" className="text-xs text-brand-navy underline">
                        Ver remito
                      </a>
                    )}
                  </td>
                  {TIPOS_BOLSA.map((t) => (
                    <td key={t.k} className="px-3 py-2 text-right tabular-nums">
                      {celda((h.c as any)[t.k], h.signo)}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right">{admin && h.manual && <BotonEliminarBolsas id={h.id} traslado={h.traslado} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-400 mt-1">Los procesos y salidas se corrigen desde su propia pantalla.</p>
      </div>
    </div>
  );
}
