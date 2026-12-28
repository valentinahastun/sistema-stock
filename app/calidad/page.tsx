import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import FiltroStock from "@/components/FiltroStock";
import BotonEliminarCalidad from "@/components/BotonEliminarCalidad";
import CompletarCoccion from "@/components/CompletarCoccion";

type Rel = { nombre: string }[] | { nombre: string } | null;
function nombreDe(rel: Rel): string {
  if (!rel) return "";
  return Array.isArray(rel) ? rel[0]?.nombre ?? "" : rel.nombre;
}

// El campo "fotos" puede tener videos mezclados (el input de carga
// acepta ambos). Se distingue por la extensión del archivo para no
// mostrar un ícono de imagen rota cuando en realidad es un video.
function esVideo(url: string): boolean {
  return /\.(mp4|mov|webm|avi|mkv|m4v)(\?|$)/i.test(url);
}

export default async function CalidadPage({
  searchParams,
}: {
  searchParams: { planta_id?: string; producto_id?: string; productor_id?: string; apto?: string };
}) {
  const perfil = await getPerfilActual();
  const supabase = createClient();
  const esAdmin = perfil?.rol === "admin";
  const puedeCargar = perfil?.rol === "admin" || perfil?.rol === "calidad";

  const [{ data: plantas }, { data: productos }, { data: productores }, { data: registros }] =
    await Promise.all([
      supabase.from("plantas").select("id, nombre").order("nombre"),
      supabase.from("productos").select("id, nombre").order("nombre"),
      supabase.from("productores").select("id, nombre").order("nombre"),
      supabase
        .from("registros_calidad")
        .select(
          "id, fecha, pct_partidos, pct_tegumento_danado, pct_levemente_manchados, pct_manchados, pct_arrugados, pct_otros_defectos_graves, pct_otros_defectos_leves, pct_danos_totales, pct_materia_extrana, pct_contrastante, pct_humedad, pct_bajo_zaranda, coccion_minutos, coccion_resultado, hidratacion_peso_seco, hidratacion_peso_hidratado, hidratacion_pct, apto, observaciones, fotos, lote_id, numero_contrato, planta_id, producto_id, productor_id, lotes(numero_cp, planta_id, producto_id, productor_id, plantas(nombre), productos(nombre), productores(nombre)), plantas(nombre), productos(nombre), productores(nombre)"
        )
        .order("fecha", { ascending: false })
        .limit(300),
    ]);

  type FilaRegistro = {
    id: string;
    fecha: string;
    pct_partidos: number | null;
    pct_tegumento_danado: number | null;
    pct_levemente_manchados: number | null;
    pct_manchados: number | null;
    pct_arrugados: number | null;
    pct_otros_defectos_graves: number | null;
    pct_otros_defectos_leves: number | null;
    pct_danos_totales: number | null;
    pct_materia_extrana: number | null;
    pct_contrastante: number | null;
    pct_humedad: number | null;
    pct_bajo_zaranda: number | null;
    coccion_minutos: number | null;
    coccion_resultado: string | null;
    hidratacion_peso_seco: number | null;
    hidratacion_peso_hidratado: number | null;
    hidratacion_pct: number | null;
    apto: boolean | null;
    observaciones: string | null;
    fotos: string[] | null;
    lote_id: string | null;
    numero_contrato: string | null;
    planta_id: string | null;
    producto_id: string | null;
    productor_id: string | null;
    lotes: {
      numero_cp: string | null;
      planta_id: string;
      producto_id: string;
      productor_id: string | null;
      plantas: Rel;
      productos: Rel;
      productores: Rel;
    } | null;
    plantas: Rel;
    productos: Rel;
    productores: Rel;
  };

  const todasLasFilas = (registros ?? []) as unknown as FilaRegistro[];

  // Para cada fila, la planta/producto/productor salen del lote si ya
  // está vinculada, o de las columnas propias si todavía es un registro
  // suelto (analizado antes de que se cargara el ingreso al sistema).
  function datosFila(f: FilaRegistro) {
    if (f.lotes) {
      return {
        planta: nombreDe(f.lotes.plantas),
        producto: nombreDe(f.lotes.productos),
        productor: nombreDe(f.lotes.productores),
        cp: f.lotes.numero_cp ?? "—",
        planta_id: f.lotes.planta_id,
        producto_id: f.lotes.producto_id,
        productor_id: f.lotes.productor_id,
        vinculado: true,
      };
    }
    return {
      planta: nombreDe(f.plantas) || "—",
      producto: nombreDe(f.productos) || "—",
      productor: nombreDe(f.productores) || "—",
      cp: "—",
      planta_id: f.planta_id,
      producto_id: f.producto_id,
      productor_id: f.productor_id,
      vinculado: false,
    };
  }

  let filas = todasLasFilas;
  if (searchParams.planta_id) {
    filas = filas.filter((f) => datosFila(f).planta_id === searchParams.planta_id);
  }
  if (searchParams.producto_id) {
    filas = filas.filter((f) => datosFila(f).producto_id === searchParams.producto_id);
  }
  if (searchParams.productor_id) {
    filas = filas.filter((f) => datosFila(f).productor_id === searchParams.productor_id);
  }
  const pendientes = filas.filter((f) => f.apto === null).length;
  if (searchParams.apto === "pendiente") {
    filas = filas.filter((f) => f.apto === null);
  }

  const pct = (n: number | null) => (n === null ? "—" : `${Number(n).toFixed(2)}%`);

  return (
    <div>
      <Link href="/" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Inicio
      </Link>

      <div className="flex items-center justify-between mt-2 mb-4">
        <h1 className="text-xl font-semibold text-brand-navy">Calidad</h1>
        {puedeCargar && (
          <Link
            href="/calidad/cargar"
            className="text-sm bg-brand-green hover:bg-brand-green-dark text-white rounded px-3 py-1.5"
          >
            Cargar calidad
          </Link>
        )}
      </div>

      <FiltroStock
        plantas={plantas ?? []}
        productos={productos ?? []}
        productores={productores ?? []}
        plantaSeleccionada={searchParams.planta_id ?? ""}
        productoSeleccionado={searchParams.producto_id ?? ""}
        productorSeleccionado={searchParams.productor_id ?? ""}
        basePath="/calidad"
      />

      {(pendientes > 0 || searchParams.apto === "pendiente") && (
        <div className="mt-4 flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 text-amber-900 rounded px-4 py-2 text-sm">
          <span>
            {pendientes === 0
              ? "No quedan análisis pendientes de decidir si son aptos."
              : `${pendientes} análisis ${pendientes === 1 ? "sigue" : "siguen"} sin decisión de apto / no apto.`}
          </span>
          {searchParams.apto === "pendiente" ? (
            <Link
              href={`/calidad?${new URLSearchParams(
                Object.entries({ ...searchParams, apto: "" }).filter(([, v]) => v) as [string, string][]
              ).toString()}`}
              className="underline whitespace-nowrap"
            >
              Ver todos
            </Link>
          ) : (
            <Link
              href={`/calidad?${new URLSearchParams(
                Object.entries({ ...searchParams, apto: "pendiente" }).filter(([, v]) => v) as [string, string][]
              ).toString()}`}
              className="underline whitespace-nowrap"
            >
              Ver solo pendientes
            </Link>
          )}
        </div>
      )}

      <div className="bg-white rounded-lg shadow mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b bg-brand-green-light">
              <th className="px-4 py-2"></th>
              <th className="px-4 py-2">Fecha</th>
              <th className="px-4 py-2">Planta</th>
              <th className="px-4 py-2">Producto</th>
              <th className="px-4 py-2">Productor</th>
              <th className="px-4 py-2">CP / contrato</th>
              <th className="px-4 py-2">Apto</th>
              <th className="px-4 py-2 text-right">Cocción</th>
              <th className="px-4 py-2 text-right">Hidratación</th>
              <th className="px-4 py-2 text-right">Partidos y quebrados</th>
              <th className="px-4 py-2 text-right">Tegumento dañado</th>
              <th className="px-4 py-2 text-right">Levemente manchados</th>
              <th className="px-4 py-2 text-right">Manchados</th>
              <th className="px-4 py-2 text-right">Arrugados</th>
              <th className="px-4 py-2 text-right">Otros defectos graves</th>
              <th className="px-4 py-2 text-right">Otros defectos leves</th>
              <th className="px-4 py-2 text-right font-semibold">Daños totales</th>
              <th className="px-4 py-2 text-right">Materia extraña</th>
              <th className="px-4 py-2 text-right">Contrastante</th>
              <th className="px-4 py-2 text-right">Humedad</th>
              <th className="px-4 py-2 text-right">Bajo zaranda</th>
              <th className="px-4 py-2">Observaciones</th>
              <th className="px-4 py-2">Fotos / Videos</th>
              {esAdmin && <th className="px-4 py-2"></th>}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => {
              const d = datosFila(f);
              return (
                <tr key={f.id} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <a
                      href={`/api/calidad/${f.id}/pdf`}
                      className="text-xs bg-brand-navy hover:bg-brand-navy-dark text-white rounded px-2 py-1 whitespace-nowrap"
                    >
                      Descargar PDF
                    </a>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{f.fecha}</td>
                  <td className="px-4 py-2">{d.planta}</td>
                  <td className="px-4 py-2">{d.producto}</td>
                  <td className="px-4 py-2">{d.productor}</td>
                  <td className="px-4 py-2">
                    {d.vinculado ? d.cp : (
                      <span className="text-amber-700">
                        {f.numero_contrato ? `contrato ${f.numero_contrato}` : "sin vincular"}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-col items-start gap-1">
                      {f.apto === true ? (
                        <span className="text-xs font-medium rounded px-2 py-0.5 bg-green-100 text-green-800">Apto</span>
                      ) : f.apto === false ? (
                        <span className="text-xs font-medium rounded px-2 py-0.5 bg-red-100 text-red-800">No apto</span>
                      ) : (
                        <span className="text-xs font-medium rounded px-2 py-0.5 bg-amber-100 text-amber-800">Pendiente</span>
                      )}
                      {puedeCargar && (
                        <CompletarCoccion
                          registroId={f.id}
                          contratoInicial={f.numero_contrato ?? ""}
                          titulo={`${f.fecha} · ${d.planta} · ${d.producto}${d.productor && d.productor !== "—" ? " · " + d.productor : ""}`}
                          iniciales={{
                            coccion_minutos: f.coccion_minutos === null ? "" : String(f.coccion_minutos),
                            coccion_resultado: f.coccion_resultado ?? "",
                            hidratacion_peso_seco: f.hidratacion_peso_seco === null ? "" : String(f.hidratacion_peso_seco),
                            hidratacion_peso_hidratado:
                              f.hidratacion_peso_hidratado === null ? "" : String(f.hidratacion_peso_hidratado),
                            apto: f.apto === true ? "si" : f.apto === false ? "no" : "",
                          }}
                        />
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {f.coccion_minutos === null && !f.coccion_resultado ? (
                      "—"
                    ) : (
                      <>
                        {f.coccion_minutos !== null ? `${Number(f.coccion_minutos)} min` : ""}
                        {f.coccion_resultado && (
                          <span className={f.coccion_resultado === "bien" ? "text-green-700" : "text-red-700"}>
                            {f.coccion_minutos !== null ? " · " : ""}
                            {f.coccion_resultado === "bien" ? "bien" : "mal"}
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">{pct(f.hidratacion_pct)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_partidos)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_tegumento_danado)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_levemente_manchados)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_manchados)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_arrugados)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_otros_defectos_graves)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_otros_defectos_leves)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{pct(f.pct_danos_totales)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_materia_extrana)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_contrastante)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_humedad)}</td>
                  <td className="px-4 py-2 text-right">{pct(f.pct_bajo_zaranda)}</td>
                  <td className="px-4 py-2 max-w-[200px] whitespace-pre-wrap text-gray-600">
                    {f.observaciones ?? "—"}
                  </td>
                  <td className="px-4 py-2">
                    {f.fotos && f.fotos.length > 0 ? (
                      <div className="flex gap-1">
                        {f.fotos.slice(0, 3).map((url) =>
                          esVideo(url) ? (
                            <a
                              key={url}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              title="Ver video"
                              className="w-8 h-8 flex items-center justify-center rounded border bg-gray-100 text-sm"
                            >
                              🎥
                            </a>
                          ) : (
                            <a key={url} href={url} target="_blank" rel="noreferrer">
                              <img
                                src={url}
                                alt="foto de calidad"
                                className="w-8 h-8 object-cover rounded border"
                              />
                            </a>
                          )
                        )}
                        {f.fotos.length > 3 && (
                          <span className="text-xs text-gray-400">
                            +{f.fotos.length - 3}
                          </span>
                        )}
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                  {esAdmin && (
                    <td className="px-4 py-2">
                      <BotonEliminarCalidad registroId={f.id} />
                    </td>
                  )}
                </tr>
              );
            })}
            {filas.length === 0 && (
              <tr>
                <td colSpan={esAdmin ? 23 : 22} className="px-4 py-6 text-center text-gray-400">
                  No hay registros de calidad todavía para este filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
