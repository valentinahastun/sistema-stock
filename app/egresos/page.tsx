import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import FiltroStock from "@/components/FiltroStock";
import FiltroCp from "@/components/FiltroCp";
import { coincideCp } from "@/lib/buscarCp";
import BotonEliminarMovimiento from "@/components/BotonEliminarMovimiento";
import CeldaCvEgreso from "@/components/CeldaCvEgreso";
import CeldaProductorEgreso from "@/components/CeldaProductorEgreso";

type Rel = { nombre: string }[] | { nombre: string } | null;
function nombreDe(rel: Rel): string {
  if (!rel) return "";
  return Array.isArray(rel) ? rel[0]?.nombre ?? "" : rel.nombre;
}

export default async function EgresosPage({
  searchParams,
}: {
  searchParams: { planta_id?: string; producto_id?: string; cp?: string };
}) {
  const supabase = createClient();
  const perfil = await getPerfilActual();
  const esAdmin = perfil?.rol === "admin";

  const [{ data: plantas }, { data: productos }, { data: movimientos }, { data: productores }] = await Promise.all([
    supabase.from("plantas").select("id, nombre").order("nombre"),
    supabase.from("productos").select("id, nombre").order("nombre"),
    // (si la base todavía no tiene la CP guardada, se lee sin ella; buscando una CP se mira más atrás)
    ((conCp: boolean) => {
      const consulta = (c: boolean) =>
        supabase
          .from("movimientos_stock")
          .select((c ? "cp_url, " : "") + "id, tipo, cantidad, fecha, motivo, observaciones, cv, controlo_carga, bolsas_25, bolsas_50, big_bags, numero_cp, transportista, chofer, patente, destino, planta_id, producto_id, productor_id, plantas(nombre), productos(nombre), productores(nombre), lotes!lote_id(planta_id, producto_id, cv, plantas(nombre), productos(nombre), productores(nombre)), destino_lote:lotes!lote_destino_id(plantas(nombre))")
          .in("tipo", ["egreso", "traslado"])
          .is("proceso_id", null)
          .order("fecha", { ascending: false })
          .limit(searchParams.cp ? 5000 : 300);
      return consulta(conCp).then((r) => (r.error && /cp_url/.test(r.error.message) ? consulta(false) : r));
    })(true),
    supabase.from("productores").select("nombre").order("nombre"),
  ]);
  const nombresProductores = (productores ?? []).map((p) => p.nombre as string);

  type Fila = {
    id: string;
    tipo: string;
    destino_lote: { plantas: Rel } | null;
    cantidad: number;
    fecha: string;
    motivo: string | null;
    observaciones: string | null;
    cv: string | null;
    controlo_carga: string | null;
    bolsas_25: number | null;
    bolsas_50: number | null;
    big_bags: number | null;
    numero_cp: string | null;
    cp_url?: string | null;
    transportista: string | null;
    chofer: string | null;
    patente: string | null;
    destino: string | null;
    planta_id: string | null;
    producto_id: string | null;
    productor_id: string | null;
    plantas: Rel;
    productos: Rel;
    productores: Rel;
    lotes: {
      planta_id: string;
      producto_id: string;
      cv: string | null;
      plantas: Rel;
      productos: Rel;
      productores: Rel;
    } | null;
  };

  // Egresos "generales" (nuevos, sin lote): planta/producto quedan en las
  // columnas propias del movimiento. Egresos viejos (de un lote puntual):
  // planta/producto salen del lote.
  function datosFila(f: Fila) {
    if (f.lotes) {
      return {
        planta: nombreDe(f.lotes.plantas),
        producto: nombreDe(f.lotes.productos),
        productor: f.tipo === "traslado" ? nombreDe(f.lotes.productores) || "—" : "—",
        planta_id: f.lotes.planta_id,
        producto_id: f.lotes.producto_id,
      };
    }
    return {
      planta: nombreDe(f.plantas) || "—",
      producto: nombreDe(f.productos) || "—",
      productor: nombreDe(f.productores) || "—",
      planta_id: f.planta_id,
      producto_id: f.producto_id,
    };
  }

  let filas = (movimientos ?? []) as unknown as Fila[];

  if (searchParams.planta_id) {
    filas = filas.filter((f) => datosFila(f).planta_id === searchParams.planta_id);
  }
  if (searchParams.producto_id) {
    filas = filas.filter((f) => datosFila(f).producto_id === searchParams.producto_id);
  }
  if (searchParams.cp) {
    filas = filas.filter((f) => coincideCp(f.numero_cp, searchParams.cp));
  }

  // Los traslados entre plantas se ven en la lista pero no suman como salidas
  const cantTraslados = filas.filter((f) => f.tipo === "traslado").length;
  const cantSalidas = filas.length - cantTraslados;
  const totalTn = filas.filter((f) => f.tipo !== "traslado").reduce((acc, f) => acc + Number(f.cantidad), 0);

  const textoBolsas = (f: Fila) =>
    [
      f.bolsas_25 ? `${f.bolsas_25.toLocaleString("es-AR")} bls 25 kg` : null,
      f.bolsas_50 ? `${f.bolsas_50.toLocaleString("es-AR")} bls 50 kg` : null,
      f.big_bags ? `${f.big_bags.toLocaleString("es-AR")} big bags` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  // Totales por CV (toneladas y bolsas)
  const mapaCv = new Map<string, { cv: string; camiones: number; tn: number; b25: number; b50: number; bb: number }>();
  filas.forEach((f) => {
    if (!f.cv || f.tipo === "traslado") return;
    const c = mapaCv.get(f.cv) ?? { cv: f.cv, camiones: 0, tn: 0, b25: 0, b50: 0, bb: 0 };
    c.camiones += 1;
    c.tn += Number(f.cantidad);
    c.b25 += f.bolsas_25 ?? 0;
    c.b50 += f.bolsas_50 ?? 0;
    c.bb += f.big_bags ?? 0;
    mapaCv.set(f.cv, c);
  });
  const porCv = Array.from(mapaCv.values()).sort((a, b) => b.cv.localeCompare(a.cv));

  return (
    <div>
      <Link href="/" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Inicio
      </Link>

      <h1 className="text-xl font-semibold text-brand-navy mt-2 mb-4">
        Egresos
      </h1>

      <div className="flex flex-wrap gap-3">
        <FiltroStock
          plantas={plantas ?? []}
          productos={productos ?? []}
          plantaSeleccionada={searchParams.planta_id ?? ""}
          productoSeleccionado={searchParams.producto_id ?? ""}
          basePath="/egresos"
        />
        <FiltroCp valor={searchParams.cp ?? ""} />
      </div>

      <div className="bg-white rounded-lg shadow mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b bg-brand-green-light">
              <th className="px-4 py-2">Fecha</th>
              <th className="px-4 py-2">Planta (origen)</th>
              <th className="px-4 py-2">Producto</th>
              <th className="px-4 py-2">Productor</th>
              <th className="px-4 py-2">CP / Transporte</th>
              <th className="px-4 py-2">Destino</th>
              <th className="px-4 py-2">CV</th>
              <th className="px-4 py-2 text-right">Cantidad (tn)</th>
              <th className="px-4 py-2">Motivo</th>
              <th className="px-4 py-2">Observaciones</th>
              {esAdmin && <th className="px-4 py-2"></th>}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => {
              const d = datosFila(f);
              return (
                <tr key={f.id} className="border-b last:border-0">
                  <td className="px-4 py-2 whitespace-nowrap">{f.fecha}</td>
                  <td className="px-4 py-2">{d.planta}</td>
                  <td className="px-4 py-2">{d.producto}</td>
                  <td className="px-4 py-2">
                    {f.lotes ? (
                      d.productor
                    ) : (
                      <CeldaProductorEgreso
                        movimientoId={f.id}
                        productor={d.productor === "—" ? null : d.productor}
                        productores={nombresProductores}
                        puedeEditar={esAdmin}
                      />
                    )}
                  </td>
                  <td className="px-4 py-2 text-xs text-gray-600">
                    {f.numero_cp && <div>CP {f.numero_cp}</div>}
                    {f.cp_url && (
                      <a href={f.cp_url} target="_blank" rel="noreferrer" className="text-brand-navy underline">
                        Ver CP
                      </a>
                    )}
                    {(f.transportista || f.chofer || f.patente) && (
                      <div className="text-gray-400">
                        {[f.transportista, f.chofer, f.patente].filter(Boolean).join(" · ")}
                      </div>
                    )}
                    {f.controlo_carga && <div className="text-gray-500">Controló: {f.controlo_carga}</div>}
                    {!f.numero_cp && !f.transportista && !f.chofer && !f.patente && !f.controlo_carga && "—"}
                  </td>
                  <td className="px-4 py-2 text-gray-600">
                    {f.tipo === "traslado" ? (
                      <span className="rounded bg-sky-50 text-sky-800 px-1.5 py-0.5 whitespace-nowrap">
                        Traslado a {nombreDe(f.destino_lote?.plantas ?? null) || f.destino || "otra planta"}
                      </span>
                    ) : (
                      f.destino ?? "—"
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {f.tipo === "traslado" ? (
                      f.lotes?.cv ? (
                        <span className="rounded bg-amber-50 text-amber-800 px-1.5 py-0.5 whitespace-nowrap">{f.lotes.cv}</span>
                      ) : (
                        <span className="text-gray-400">libre</span>
                      )
                    ) : (
                      <CeldaCvEgreso movimientoId={f.id} cv={f.cv} puedeEditar={esAdmin} />
                    )}
                  </td>
                  <td className="px-4 py-2 text-right font-medium">
                    {Number(f.cantidad).toFixed(2)}
                    {textoBolsas(f) && <div className="text-[11px] font-normal text-gray-500 whitespace-nowrap">{textoBolsas(f)}</div>}
                  </td>
                  <td className="px-4 py-2">{f.motivo ?? "—"}</td>
                  <td className="px-4 py-2 text-gray-500">{f.observaciones ?? "—"}</td>
                  {esAdmin && (
                    <td className="px-4 py-2">
                      <BotonEliminarMovimiento movimientoId={f.id} />
                    </td>
                  )}
                </tr>
              );
            })}
            {filas.length === 0 && (
              <tr>
                <td colSpan={esAdmin ? 11 : 10} className="px-4 py-6 text-center text-gray-400">
                  No hay egresos cargados todavía para este filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-gray-500 mt-3">
        Total egresado: {totalTn.toFixed(2)} tn ({cantSalidas} movimiento
        {cantSalidas === 1 ? "" : "s"}
        {cantTraslados > 0 && `; además ${cantTraslados} traslado${cantTraslados === 1 ? "" : "s"} entre plantas, que no suman`})
      </p>
      <p className="text-xs text-gray-400 mt-1">
        El destino / motivo y las observaciones son el texto que se escribió al cargar el egreso.
      </p>

      {porCv.length > 0 && (
        <div className="mt-6">
          <h2 className="text-sm font-semibold text-brand-navy mb-2">Bolsas por CV</h2>
          <div className="bg-white rounded-lg shadow overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b bg-brand-green-light">
                  <th className="px-4 py-2">CV</th>
                  <th className="px-4 py-2 text-right">Camiones</th>
                  <th className="px-4 py-2 text-right">Toneladas</th>
                  <th className="px-4 py-2 text-right">Bolsas 25 kg</th>
                  <th className="px-4 py-2 text-right">Bolsas 50 kg</th>
                  <th className="px-4 py-2 text-right">Big bags</th>
                </tr>
              </thead>
              <tbody>
                {porCv.map((c) => (
                  <tr key={c.cv} className="border-b last:border-0">
                    <td className="px-4 py-2">{c.cv}</td>
                    <td className="px-4 py-2 text-right">{c.camiones}</td>
                    <td className="px-4 py-2 text-right">{c.tn.toFixed(2)}</td>
                    <td className="px-4 py-2 text-right">{c.b25 ? c.b25.toLocaleString("es-AR") : "—"}</td>
                    <td className="px-4 py-2 text-right">{c.b50 ? c.b50.toLocaleString("es-AR") : "—"}</td>
                    <td className="px-4 py-2 text-right">{c.bb ? c.bb.toLocaleString("es-AR") : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-400 mt-1">Según los egresos de este filtro que tienen CV.</p>
        </div>
      )}
    </div>
  );
}
