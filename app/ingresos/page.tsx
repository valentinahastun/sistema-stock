import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import FiltroStock from "@/components/FiltroStock";
import BotonEliminarMovimiento from "@/components/BotonEliminarMovimiento";
import CeldaCvEgreso from "@/components/CeldaCvEgreso";
import FiltroCp from "@/components/FiltroCp";
import { coincideCp } from "@/lib/buscarCp";

type Rel = { nombre: string }[] | { nombre: string } | null;
function nombreDe(rel: Rel): string {
  if (!rel) return "";
  return Array.isArray(rel) ? rel[0]?.nombre ?? "" : rel.nombre;
}

export default async function IngresosPage({
  searchParams,
}: {
  searchParams: { planta_id?: string; producto_id?: string; cp?: string };
}) {
  const supabase = createClient();
  const perfil = await getPerfilActual();
  const esAdmin = perfil?.rol === "admin";

  const [{ data: plantas }, { data: productos }, { data: movimientos }, { data: cubiertos }] = await Promise.all([
    supabase.from("plantas").select("id, nombre").order("nombre"),
    supabase.from("productos").select("id, nombre").order("nombre"),
    // (si la base todavía no tiene la CP guardada, se lee sin ella; buscando una CP se mira más atrás)
    ((conCp: boolean) => {
      const consulta = (c: boolean) =>
        supabase
          .from("movimientos_stock")
          .select(
            "id, cantidad, fecha, observaciones, controlo_carga, lote_id, " +
              (c ? "cp_url, " : "") +
              "lotes!lote_id(cv, numero_cp, transportista, chofer, patente, estado, planta_id, producto_id, plantas(nombre), productos(nombre), productores(nombre))"
          )
          .eq("tipo", "ingreso")
          .is("proceso_id", null)
          .order("fecha", { ascending: false })
          .limit(searchParams.cp ? 5000 : 300);
      return consulta(conCp).then((r) => (r.error && /cp_url/.test(r.error.message) ? consulta(false) : r));
    })(true),
    // Compras que ya entraron con su CP (no suman stock dos veces)
    supabase.from("movimientos_stock").select("lote_id, cantidad, observaciones").eq("tipo", "cubierto"),
  ]);
  const cubiertoPorLote = new Map<string, { tn: number; cps: string[] }>();
  (cubiertos ?? []).forEach((c: any) => {
    const x = cubiertoPorLote.get(c.lote_id) ?? { tn: 0, cps: [] };
    x.tn += Number(c.cantidad);
    const cp = String(c.observaciones ?? "").match(/CP (\S+)/)?.[1];
    if (cp && !x.cps.includes(cp)) x.cps.push(cp);
    cubiertoPorLote.set(c.lote_id, x);
  });

  type Fila = {
    id: string;
    lote_id: string;
    cantidad: number;
    fecha: string;
    observaciones: string | null;
    controlo_carga: string | null;
    cp_url?: string | null;
    lotes: {
      cv: string | null;
      numero_cp: string | null;
      transportista: string | null;
      chofer: string | null;
      patente: string | null;
      estado: string;
      planta_id: string;
      producto_id: string;
      plantas: Rel;
      productos: Rel;
      productores: Rel;
    } | null;
  };

  let filas = ((movimientos ?? []) as unknown as Fila[]).filter((f) => f.lotes);

  if (searchParams.planta_id) {
    filas = filas.filter((f) => f.lotes?.planta_id === searchParams.planta_id);
  }
  if (searchParams.producto_id) {
    filas = filas.filter((f) => f.lotes?.producto_id === searchParams.producto_id);
  }
  if (searchParams.cp) {
    filas = filas.filter((f) => coincideCp(f.lotes?.numero_cp, searchParams.cp));
  }

  const totalTn = filas.reduce((acc, f) => acc + Number(f.cantidad), 0);

  return (
    <div>
      <Link href="/" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Inicio
      </Link>

      <h1 className="text-xl font-semibold text-brand-navy mt-2 mb-4">
        Ingresos
      </h1>

      <div className="flex flex-wrap gap-3">
        <FiltroStock
          plantas={plantas ?? []}
          productos={productos ?? []}
          plantaSeleccionada={searchParams.planta_id ?? ""}
          productoSeleccionado={searchParams.producto_id ?? ""}
          basePath="/ingresos"
        />
        <FiltroCp valor={searchParams.cp ?? ""} />
      </div>

      <div className="bg-white rounded-lg shadow mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b bg-brand-green-light">
              <th className="px-4 py-2">Fecha</th>
              <th className="px-4 py-2">Planta</th>
              <th className="px-4 py-2">Producto</th>
              <th className="px-4 py-2">Productor</th>
              <th className="px-4 py-2">Estado</th>
              <th className="px-4 py-2">CV</th>
              <th className="px-4 py-2">CP / Transporte</th>
              <th className="px-4 py-2 text-right">Cantidad (tn)</th>
              <th className="px-4 py-2">Observaciones</th>
              {esAdmin && <th className="px-4 py-2"></th>}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} className="border-b last:border-0">
                <td className="px-4 py-2 whitespace-nowrap">{f.fecha}</td>
                <td className="px-4 py-2">{nombreDe(f.lotes?.plantas ?? null)}</td>
                <td className="px-4 py-2">{nombreDe(f.lotes?.productos ?? null)}</td>
                <td className="px-4 py-2">{nombreDe(f.lotes?.productores ?? null)}</td>
                <td className="px-4 py-2 capitalize">{f.lotes?.estado}</td>
                <td className="px-4 py-2">
                  <CeldaCvEgreso movimientoId={f.id} cv={f.lotes?.cv ?? null} puedeEditar={esAdmin} tipo="ingreso" />
                </td>
                <td className="px-4 py-2 text-xs text-gray-600">
                  {f.lotes?.numero_cp && <div>CP {f.lotes.numero_cp}</div>}
                  {f.cp_url && (
                    <a href={f.cp_url} target="_blank" rel="noreferrer" className="text-brand-navy underline">
                      Ver CP
                    </a>
                  )}
                  {(f.lotes?.transportista || f.lotes?.chofer || f.lotes?.patente) && (
                    <div className="text-gray-400">
                      {[f.lotes?.transportista, f.lotes?.chofer, f.lotes?.patente]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  )}
                  {f.controlo_carga && <div className="text-gray-500">Controló: {f.controlo_carga}</div>}
                  {!f.lotes?.numero_cp &&
                    !f.lotes?.transportista &&
                    !f.lotes?.chofer &&
                    !f.lotes?.patente &&
                    !f.controlo_carga &&
                    "—"}
                </td>
                <td className="px-4 py-2 text-right font-medium">
                  {Number(f.cantidad).toFixed(2)}
                </td>
                <td className="px-4 py-2 text-gray-500">
                  {f.observaciones ?? "—"}
                  {cubiertoPorLote.has(f.lote_id) && (
                    <div className="text-xs text-sky-700">
                      Ya entró con CP {cubiertoPorLote.get(f.lote_id)!.cps.join(", ")} (
                      {cubiertoPorLote.get(f.lote_id)!.tn.toFixed(2)} tn): no suma stock de nuevo
                    </div>
                  )}
                </td>
                {esAdmin && (
                  <td className="px-4 py-2">
                    <BotonEliminarMovimiento movimientoId={f.id} />
                  </td>
                )}
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={esAdmin ? 10 : 9} className="px-4 py-6 text-center text-gray-400">
                  No hay ingresos cargados todavía para este filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-gray-500 mt-3">
        Total ingresado: {totalTn.toFixed(2)} tn ({filas.length} movimiento
        {filas.length === 1 ? "" : "s"})
      </p>
    </div>
  );
}
