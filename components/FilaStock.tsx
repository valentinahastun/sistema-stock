"use client";

import { createContext, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { confirmarCaidaEstimada, confirmarCaidaGrupo, guardarBolsas, trasladarLote } from "@/app/stock/actions";

// Plantas para elegir el destino de un traslado
const PlantasCtx = createContext<{ id: string; nombre: string }[]>([]);
import { NOMBRE_TIPO_DESCARTE } from "@/lib/procesos";

export type LoteDetalle = {
  lote_id: string;
  productor: string;
  numero_cp: string | null;
  estado: string;
  fecha_ingreso: string;
  stock_actual_tn: number;
  caida_pct_estimada: number | null;
  descarte_real_tn?: number; // descarte ya cargado en el lote
  bolsas_25?: number | null; // bolsas de 25 kg
  bolsa25_tipo?: "lisa" | "argreen" | null; // las de 25 kg: lisas o con marca Argreen
  bolsas_50?: number | null; // bolsas de 50 kg
  big_bags?: number | null;
  cv?: string | null; // CV al que está comprometido el lote
  cv_partes?: { cv: string | null; tn: number }[]; // CP cubierta por compras: reparto por CV (de las compras)
  salidas_tn?: number; // egresos (por planta/producto) que se descuentan de este lote
  salidas?: { cv: string | null; tn: number }[]; // a qué CV salió y cuánto
  bolsas_salidas?: { b25: number; b50: number; bb: number }; // bolsas que salieron en egresos (repartidas por tn)
  de_proceso?: string | null; // número del proceso del que salió este lote
  a_proceso?: { proceso: string; tn: number }[]; // lo que entró de este lote a procesos
  tipo_descarte?: string | null; // segundilla, electrónica, ... (descarte que salió de un proceso)
  calidades?: { id: string; fecha: string; por: "lote" | "cv" | "productor"; apto: boolean | null }[]; // análisis de calidad que aplican a este lote
};

export type FilaBase = {
  planta_id: string;
  planta: string;
  producto_id: string;
  producto: string;
  stockDisponibleTn: number;
  comprometidoTn: number;
  libreTn: number;
};

type Modo = "planta" | "producto";

// Vista agrupada del stock: por defecto agrupa por planta (cada planta
// es un grupo colapsado que muestra su subtotal, y al abrirlo aparecen
// sus productos), pero se puede cambiar a agrupar por producto para
// contestar la pregunta inversa ("cuánto tengo de este producto en
// total, sumando todas las plantas"). Cada fila de producto, a su vez,
// se puede abrir para ver el detalle por lote de siempre.
export default function StockAgrupado({
  filas,
  lotesPorClave,
  puedeEditar,
  plantas = [],
}: {
  filas: FilaBase[];
  lotesPorClave: Map<string, LoteDetalle[]>;
  puedeEditar: boolean;
  plantas?: { id: string; nombre: string }[];
}) {
  const [modo, setModo] = useState<Modo>("planta");

  const grupos = new Map<string, { id: string; nombre: string; filas: FilaBase[] }>();
  filas.forEach((f) => {
    const id = modo === "planta" ? f.planta_id : f.producto_id;
    const nombre = modo === "planta" ? f.planta : f.producto;
    if (!grupos.has(id)) grupos.set(id, { id, nombre, filas: [] });
    grupos.get(id)!.filas.push(f);
  });

  const listaGrupos = Array.from(grupos.values())
    .map((g) => ({
      ...g,
      filas: [...g.filas].sort((a, b) =>
        (modo === "planta" ? a.producto : a.planta).localeCompare(
          modo === "planta" ? b.producto : b.planta
        )
      ),
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));

  return (
    <PlantasCtx.Provider value={plantas}>
    <div>
      <div className="flex items-center justify-end gap-2 mb-2 text-sm">
        <span className="text-gray-500">Agrupar por:</span>
        <button
          type="button"
          onClick={() => setModo("planta")}
          className={`px-2.5 py-1 rounded ${
            modo === "planta" ? "bg-brand-navy text-white" : "bg-gray-100 text-gray-700"
          }`}
        >
          Planta
        </button>
        <button
          type="button"
          onClick={() => setModo("producto")}
          className={`px-2.5 py-1 rounded ${
            modo === "producto" ? "bg-brand-navy text-white" : "bg-gray-100 text-gray-700"
          }`}
        >
          Producto
        </button>
      </div>

      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b bg-brand-green-light">
              <th className="px-4 py-2">{modo === "planta" ? "Planta" : "Producto"}</th>
              <th className="px-4 py-2 text-right">Disponible (tn)</th>
              <th className="px-4 py-2 text-right">Comprometido (tn)</th>
              <th className="px-4 py-2 text-right">Libre (tn)</th>
            </tr>
          </thead>
          <tbody>
            {listaGrupos.map((g) => (
              <GrupoFila
                key={g.id}
                grupo={g}
                modo={modo}
                lotesPorClave={lotesPorClave}
                puedeEditar={puedeEditar}
              />
            ))}
            {listaGrupos.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-gray-400">
                  No hay stock cargado todavía para este filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
    </PlantasCtx.Provider>
  );
}

function GrupoFila({
  grupo,
  modo,
  lotesPorClave,
  puedeEditar,
}: {
  grupo: { id: string; nombre: string; filas: FilaBase[] };
  modo: Modo;
  lotesPorClave: Map<string, LoteDetalle[]>;
  puedeEditar: boolean;
}) {
  const [abierto, setAbierto] = useState(false);

  const disponible = grupo.filas.reduce((acc, f) => acc + f.stockDisponibleTn, 0);
  const comprometido = grupo.filas.reduce((acc, f) => acc + f.comprometidoTn, 0);
  const libre = grupo.filas.reduce((acc, f) => acc + f.libreTn, 0);

  return (
    <>
      <tr className="border-b last:border-0 bg-gray-50">
        <td className="px-4 py-2">
          <button
            type="button"
            onClick={() => setAbierto((v) => !v)}
            className="flex items-center gap-1.5 font-medium text-brand-navy hover:underline"
          >
            <span className="inline-block w-3 text-xs text-gray-400">
              {abierto ? "▾" : "▸"}
            </span>
            {grupo.nombre}
            <span className="text-xs text-gray-400 font-normal">
              ({grupo.filas.length} {modo === "planta" ? "producto" : "planta"}
              {grupo.filas.length === 1 ? "" : "s"})
            </span>
          </button>
        </td>
        <td className="px-4 py-2 text-right font-medium">{disponible.toFixed(2)}</td>
        <td className="px-4 py-2 text-right font-medium">{comprometido.toFixed(2)}</td>
        <td className="px-4 py-2 text-right font-medium">{libre.toFixed(2)}</td>
      </tr>
      {abierto &&
        grupo.filas.map((f) => (
          <FilaProducto
            key={`${f.planta_id}-${f.producto_id}`}
            etiqueta={modo === "planta" ? f.producto : f.planta}
            fila={f}
            lotes={lotesPorClave.get(`${f.planta_id}-${f.producto_id}`) ?? []}
            puedeEditar={puedeEditar}
          />
        ))}
    </>
  );
}

function FilaProducto({
  etiqueta,
  fila,
  lotes,
  puedeEditar,
}: {
  etiqueta: string;
  fila: FilaBase;
  lotes: LoteDetalle[];
  puedeEditar: boolean;
}) {
  const [abierto, setAbierto] = useState(false);

  return (
    <>
      <tr className="border-b last:border-0">
        <td className="px-4 py-2 pl-8">
          <button
            type="button"
            onClick={() => setAbierto((v) => !v)}
            className="flex items-center gap-1.5 text-brand-navy hover:underline"
          >
            <span className="inline-block w-3 text-xs text-gray-400">
              {abierto ? "▾" : "▸"}
            </span>
            {etiqueta}
          </button>
        </td>
        <td className="px-4 py-2 text-right">{fila.stockDisponibleTn.toFixed(2)}</td>
        <td className="px-4 py-2 text-right">{fila.comprometidoTn.toFixed(2)}</td>
        <td className="px-4 py-2 text-right font-medium">{fila.libreTn.toFixed(2)}</td>
      </tr>
      {abierto && (
        <tr className="border-b last:border-0 bg-gray-50">
          <td colSpan={4} className="px-4 py-3">
            <DetalleLotes lotes={lotes} puedeEditar={puedeEditar} esDescarte={/^descarte\b/i.test(fila.producto)} />
          </td>
        </tr>
      )}
    </>
  );
}

function DetalleLotes({
  lotes,
  puedeEditar,
  esDescarte,
}: {
  lotes: LoteDetalle[];
  puedeEditar: boolean;
  esDescarte: boolean; // los productos de descarte no llevan % de caída
}) {
  if (lotes.length === 0) {
    return <p className="text-xs text-gray-400">Sin lotes cargados.</p>;
  }
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-gray-500">
          <th className="px-2 py-1">Fecha</th>
          <th className="px-2 py-1">Productor</th>
          <th className="px-2 py-1">CP</th>
          <th className="px-2 py-1">CV</th>
          <th className="px-2 py-1">Estado</th>
          <th className="px-2 py-1">Bolsas</th>
          <th className="px-2 py-1 text-right">Stock actual (tn)</th>
          {!esDescarte && (
            <>
              <th className="px-2 py-1 text-right">% caída estim.</th>
              <th className="px-2 py-1 text-right">Descarte estim. (tn)</th>
              <th className="px-2 py-1 text-right">Exportable estim. (tn)</th>
              <th className="px-2 py-1"></th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {agruparLotes(lotes).map((g) =>
          g.length === 1 ? (
            <FilaLote key={g[0].lote_id} lote={g[0]} puedeEditar={puedeEditar} esDescarte={esDescarte} />
          ) : (
            <GrupoLotes key={g[0].lote_id} lotes={g} puedeEditar={puedeEditar} esDescarte={esDescarte} />
          )
        )}
      </tbody>
    </table>
  );
}

// Varias CP en natural del mismo productor son un mismo lote (aunque vayan a CV distintos):
// van juntas en una fila, para cargar la caída una sola vez. Si entre una CP
// y la siguiente pasan 15 días o más, es otro lote. Lo demás (procesados,
// descartes de proceso) sigue fila por fila.
const DIAS_CORTE_LOTE = 15;
function agruparLotes(lotes: LoteDetalle[]): LoteDetalle[][] {
  const grupos: LoteDetalle[][] = [];
  const porClave = new Map<string, LoteDetalle[]>();
  lotes.forEach((l) => {
    const juntable = l.estado === "natural" && !l.tipo_descarte && !l.de_proceso;
    if (!juntable) return grupos.push([l]);
    const clave = l.productor ?? "";
    porClave.set(clave, [...(porClave.get(clave) ?? []), l]);
  });
  const dia = (f: string) => Date.parse(f + "T00:00:00Z") / 86400000;
  porClave.forEach((ls) => {
    const orden = [...ls].sort((x, y) => (x.fecha_ingreso < y.fecha_ingreso ? -1 : x.fecha_ingreso > y.fecha_ingreso ? 1 : 0));
    let actual: LoteDetalle[] = [];
    orden.forEach((l, i) => {
      if (i > 0 && dia(l.fecha_ingreso) - dia(orden[i - 1].fecha_ingreso) >= DIAS_CORTE_LOTE) {
        grupos.push(actual);
        actual = [];
      }
      actual.push(l);
    });
    if (actual.length) grupos.push(actual);
  });
  // Del más nuevo al más viejo, como venía la lista; dentro del grupo, también
  const ultima = (g: LoteDetalle[]) => g.reduce((m, l) => (l.fecha_ingreso > m ? l.fecha_ingreso : m), "");
  return grupos
    .map((g) => [...g].sort((x, y) => (x.fecha_ingreso < y.fecha_ingreso ? 1 : x.fecha_ingreso > y.fecha_ingreso ? -1 : 0)))
    .sort((x, y) => (ultima(x) < ultima(y) ? 1 : ultima(x) > ultima(y) ? -1 : 0));
}

const fechaCorta = (f: string) => f.split("-").reverse().slice(0, 2).join("/");

function GrupoLotes({
  lotes,
  puedeEditar,
  esDescarte,
}: {
  lotes: LoteDetalle[];
  puedeEditar: boolean;
  esDescarte: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const fechas = lotes.map((l) => l.fecha_ingreso).sort();
  const vistas = new Set<string>();
  const calidades = lotes
    .flatMap((l) => l.calidades ?? [])
    .filter((c) => (vistas.has(c.id) ? false : (vistas.add(c.id), true)))
    .slice(0, 3);
  const pcts = Array.from(new Set(lotes.map((l) => l.caida_pct_estimada)));
  // Reparto por CV de todo el grupo
  const porCv = new Map<string, number>();
  lotes.forEach((l) =>
    (l.cv_partes ?? [{ cv: l.cv ?? null, tn: l.stock_actual_tn }]).forEach((p) =>
      porCv.set(p.cv ?? "", (porCv.get(p.cv ?? "") ?? 0) + p.tn)
    )
  );
  const partes = Array.from(porCv, ([cv, tn]) => ({ cv: cv || null, tn })).filter((p) => p.tn > 0.0005);
  const junto: LoteDetalle = {
    ...lotes[0],
    numero_cp: null,
    fecha_ingreso: fechas[fechas.length - 1],
    stock_actual_tn: lotes.reduce((acc, l) => acc + l.stock_actual_tn, 0),
    caida_pct_estimada: pcts.length === 1 ? pcts[0] : null,
    cv: partes.length === 1 ? partes[0].cv : null,
    cv_partes: partes.length > 1 ? partes : undefined,
    salidas: lotes.flatMap((l) => l.salidas ?? []),
    a_proceso: lotes.flatMap((l) => l.a_proceso ?? []),
    calidades,
  };
  return (
    <>
      <FilaLote
        lote={junto}
        puedeEditar={puedeEditar}
        esDescarte={esDescarte}
        grupo={{
          ids: lotes.map((l) => l.lote_id),
          desde: fechas[0],
          abierto,
          alternar: () => setAbierto((v) => !v),
        }}
      />
      {abierto &&
        lotes.map((l) => (
          <FilaLote key={l.lote_id} lote={l} puedeEditar={puedeEditar} esDescarte={esDescarte} dentroDeGrupo />
        ))}
    </>
  );
}

// El usuario puede cargar la caída de dos formas, la que le resulte más
// cómoda en cada caso: como % del stock actual del lote, o directamente
// en toneladas de descarte (cuando ya sabe el número real que salió del
// proceso). "modo" indica cuál de las dos se está usando; la otra se
// muestra en gris, calculada a partir de esa, y si el usuario la toca
// pasa a ser ella la fuente.
function FilaLote({
  lote,
  puedeEditar,
  esDescarte,
  grupo,
  dentroDeGrupo,
}: {
  lote: LoteDetalle;
  puedeEditar: boolean;
  esDescarte: boolean;
  // Fila que junta varias CP del mismo productor (ver GrupoLotes)
  grupo?: { ids: string[]; desde: string; abierto: boolean; alternar: () => void };
  dentroDeGrupo?: boolean; // CP suelta mostrada al abrir un grupo
}) {
  const router = useRouter();
  const [modo, setModo] = useState<"pct" | "tn" | null>(
    lote.caida_pct_estimada !== null ? "pct" : null
  );
  const [pctRaw, setPctRaw] = useState(
    lote.caida_pct_estimada !== null ? String(lote.caida_pct_estimada) : ""
  );
  const [tnRaw, setTnRaw] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trasladando, setTrasladando] = useState(false);

  function onChangePct(v: string) {
    setModo(v === "" ? null : "pct");
    setPctRaw(v);
    setTnRaw("");
  }

  function onChangeTn(v: string) {
    setModo(v === "" ? null : "tn");
    setTnRaw(v);
    setPctRaw("");
  }

  const pctNum = modo === "pct" && pctRaw !== "" ? Number(pctRaw) : null;
  const pctValido = pctNum !== null && !Number.isNaN(pctNum) && pctNum > 0 && pctNum <= 100;

  const tnNum = modo === "tn" && tnRaw !== "" ? Number(tnRaw) : null;
  const tnValido =
    tnNum !== null && !Number.isNaN(tnNum) && tnNum > 0 && tnNum <= lote.stock_actual_tn;

  const valido = modo === "pct" ? pctValido : modo === "tn" ? tnValido : false;

  // Lote procesado: el descarte ya está restado del stock actual, así que se
  // muestra el descarte real y lo que queda es lo exportable (no se vuelve a
  // aplicar el % sobre el stock que ya quedó).
  const procesado = lote.estado !== "natural";
  const descarteReal = lote.descarte_real_tn ?? 0;
  const pctReal =
    procesado && descarteReal > 0 ? (descarteReal / (lote.stock_actual_tn + descarteReal)) * 100 : null;

  const descarteEstimado = procesado
    ? descarteReal > 0
      ? descarteReal
      : null
    : modo === "pct" && pctValido
      ? (lote.stock_actual_tn * (pctNum as number)) / 100
      : modo === "tn" && tnValido
      ? (tnNum as number)
      : null;
  const exportableEstimado = procesado
    ? descarteReal > 0
      ? lote.stock_actual_tn
      : null
    : descarteEstimado !== null
    ? lote.stock_actual_tn - descarteEstimado
    : null;

  // Lo que se muestra en cada campo: el valor tipeado si es ese el modo
  // activo, o el equivalente calculado (gris) a partir del otro campo.
  const pctMostrado =
    modo === "tn" && tnValido
      ? (((tnNum as number) / lote.stock_actual_tn) * 100).toFixed(2)
      : pctRaw;
  const tnMostrado =
    modo === "pct" && pctValido ? (descarteEstimado as number).toFixed(2) : tnRaw;

  async function confirmar() {
    if (!valido) {
      setError("Ingresá un % (0 a 100) o las toneladas de descarte.");
      return;
    }
    const enCp = grupo ? ` entre las ${grupo.ids.length} CP (repartido según lo que tiene cada una)` : " en este lote";
    const mensaje =
      modo === "pct"
        ? `Se va a cargar un descarte real de ${descarteEstimado?.toFixed(
            2
          )} tn (${pctRaw}%)${enCp} (queda "procesado") y un ingreso nuevo por la misma cantidad como descarte. ¿Confirmás?`
        : `Se va a cargar un descarte real de ${tnRaw} tn${enCp} (queda "procesado") y un ingreso nuevo por la misma cantidad como descarte. ¿Confirmás?`;
    const confirmado = window.confirm(mensaje);
    if (!confirmado) return;

    setConfirmando(true);
    setError(null);
    const input = modo === "pct" ? { modo: "pct" as const, valor: pctRaw } : { modo: "tn" as const, valor: tnRaw };
    const resultado = grupo
      ? await confirmarCaidaGrupo(grupo.ids, input)
      : await confirmarCaidaEstimada(lote.lote_id, input);
    setConfirmando(false);
    if (resultado.ok) {
      router.refresh();
    } else {
      setError(resultado.error);
    }
  }

  const esNatural = lote.estado === "natural";
  const puedeCargar = esNatural && puedeEditar;

  return (
    <>
    <tr
      className={`align-top ${
        dentroDeGrupo ? "border-t border-gray-100 bg-white text-gray-500" : "border-t border-gray-200"
      } ${grupo ? "font-medium" : ""}`}
    >
      <td className={`px-2 py-1.5 whitespace-nowrap ${dentroDeGrupo ? "pl-6" : ""}`}>
        {grupo && grupo.desde !== lote.fecha_ingreso
          ? `${fechaCorta(grupo.desde)} al ${fechaCorta(lote.fecha_ingreso)}`
          : lote.fecha_ingreso}
      </td>
      <td className="px-2 py-1.5">{lote.productor}</td>
      <td className="px-2 py-1.5">
        {grupo ? (
          <button
            type="button"
            onClick={grupo.alternar}
            className="text-brand-navy hover:underline whitespace-nowrap"
            title="Ver cada CP"
          >
            {grupo.abierto ? "▾" : "▸"} {grupo.ids.length} CP
          </button>
        ) : (
          lote.numero_cp ?? "—"
        )}
        {lote.calidades?.map((c) => (
          <a
            key={c.id}
            href={`/api/calidad/${c.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            title={
              c.por === "lote"
                ? "Análisis vinculado a este lote"
                : c.por === "cv"
                ? "Análisis cargado con el CV de este lote"
                : "Análisis de este productor en esta planta y producto"
            }
            className="block text-[11px] text-brand-navy underline whitespace-nowrap"
          >
            📄 Calidad {(c.fecha ?? "").split("-").reverse().slice(0, 2).join("/")}
            {c.apto === false ? " · no apto" : ""}
          </a>
        ))}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap">
        {lote.cv_partes && lote.cv_partes.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            {lote.cv_partes.map((p) => (
              <span
                key={p.cv ?? "libre"}
                className={p.cv ? "rounded bg-amber-50 text-amber-800 px-1.5 py-0.5" : "text-gray-400"}
                title={p.cv ? "Comprometido a esa operación (según la compra)" : "Sin CV"}
              >
                {p.cv ?? "libre"} · {p.tn.toFixed(2)}
              </span>
            ))}
          </div>
        ) : lote.cv ? (
          <span className="rounded bg-amber-50 text-amber-800 px-1.5 py-0.5">{lote.cv}</span>
        ) : (
          <span className="text-gray-400">libre</span>
        )}
      </td>
      <td className="px-2 py-1.5">
        {lote.tipo_descarte ? (
          <span className="rounded bg-amber-50 text-amber-800 px-1.5 py-0.5 whitespace-nowrap">
            {NOMBRE_TIPO_DESCARTE[lote.tipo_descarte] ?? lote.tipo_descarte}
          </span>
        ) : (
          <span className="capitalize">{lote.estado}</span>
        )}
        {lote.de_proceso && (
          <div className="text-[10px] text-gray-400 whitespace-nowrap">del proceso {lote.de_proceso}</div>
        )}
      </td>
      <td className="px-2 py-1.5">
        {lote.estado === "natural" ? "—" : <CeldaBolsas lote={lote} puedeEditar={puedeEditar} />}
      </td>
      <td className="px-2 py-1.5 text-right">
        {lote.stock_actual_tn.toFixed(2)}
        {lote.salidas?.length ? (
          <div className="text-[10px] text-gray-400 whitespace-nowrap">
            {lote.salidas.map((s, i) => (
              <div key={i}>
                salieron {s.tn.toFixed(2)} {s.cv ? `a ${s.cv}` : "sin CV"}
              </div>
            ))}
          </div>
        ) : null}
        {lote.a_proceso?.length ? (
          <div className="text-[10px] text-sky-600 whitespace-nowrap">
            {lote.a_proceso.map((s, i) => (
              <div key={i}>
                entraron {s.tn.toFixed(2)} al proceso {s.proceso}
              </div>
            ))}
          </div>
        ) : null}
        {puedeEditar && !grupo && lote.stock_actual_tn > 0.0005 && (
          <button
            type="button"
            onClick={() => setTrasladando((v) => !v)}
            className="block ml-auto text-[10px] text-brand-navy hover:underline"
            title="Mover este lote a otra planta (no es una salida a una operación)"
          >
            {trasladando ? "Cancelar traslado" : "Trasladar"}
          </button>
        )}
      </td>
      {!esDescarte && (
        <>
          <td className="px-2 py-1.5 text-right">
            {puedeCargar ? (
              <input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={pctMostrado}
                onChange={(e) => onChangePct(e.target.value)}
                className={`w-16 border border-gray-300 rounded px-1 py-0.5 text-right text-xs ${
                  modo === "tn" && tnValido ? "text-gray-400" : ""
                }`}
                placeholder="—"
              />
            ) : esNatural ? (
              lote.caida_pct_estimada !== null ? `${lote.caida_pct_estimada}%` : "—"
            ) : pctReal !== null ? (
              `${pctReal.toFixed(2)}%`
            ) : (
              "—"
            )}
          </td>
          <td className="px-2 py-1.5 text-right">
            {puedeCargar ? (
              <input
                type="number"
                min="0"
                max={lote.stock_actual_tn}
                step="0.01"
                value={tnMostrado}
                onChange={(e) => onChangeTn(e.target.value)}
                className={`w-16 border border-gray-300 rounded px-1 py-0.5 text-right text-xs ${
                  modo === "pct" && pctValido ? "text-gray-400" : ""
                }`}
                placeholder="—"
              />
            ) : descarteEstimado !== null ? (
              descarteEstimado.toFixed(2)
            ) : (
              "—"
            )}
          </td>
          <td className="px-2 py-1.5 text-right">
            {exportableEstimado !== null ? exportableEstimado.toFixed(2) : "—"}
          </td>
          <td className="px-2 py-1.5 text-right">
            {puedeCargar && (
              <div className="flex flex-col items-end gap-0.5">
                <button
                  type="button"
                  onClick={confirmar}
                  disabled={confirmando || !valido}
                  className="text-white bg-brand-green hover:bg-brand-green-dark rounded px-2 py-0.5 text-[11px] disabled:opacity-40"
                >
                  {confirmando ? "Cargando…" : "Confirmar"}
                </button>
                {error && (
                  <span className="text-[10px] text-red-600 max-w-[110px]">{error}</span>
                )}
              </div>
            )}
          </td>
        </>
      )}
    </tr>
    {trasladando && (
      <FormTraslado lote={lote} cerrar={() => setTrasladando(false)} />
    )}
    </>
  );
}

function FormTraslado({ lote, cerrar }: { lote: LoteDetalle; cerrar: () => void }) {
  const router = useRouter();
  const plantas = useContext(PlantasCtx);
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const [destino, setDestino] = useState("");
  const [tn, setTn] = useState(lote.stock_actual_tn.toFixed(3).replace(/\.?0+$/, ""));
  const [fecha, setFecha] = useState(hoy);
  const [cp, setCp] = useState("");
  const [transporte, setTransporte] = useState({ transportista: "", chofer: "", patente: "" });
  const [leyendo, setLeyendo] = useState<string | null>(null);
  const [leido, setLeido] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Completa el traslado con lo que dice la CP (PDF o foto)
  function aplicarCp(d: {
    numeroCpe: string | null;
    fecha: string | null;
    fechaPartida: string | null;
    fechaDescarga: string | null;
    pesoNetoCargaKg: number | null;
    pesoNetoDescargaKg: number | null;
    transportista: string | null;
    chofer: string | null;
    patente: string | null;
    destinoNombre: string | null;
    destino: string | null;
  }) {
    if (d.numeroCpe) setCp(d.numeroCpe);
    const f = d.fechaDescarga ?? d.fechaPartida ?? d.fecha;
    if (f) setFecha(f);
    const kg = d.pesoNetoDescargaKg ?? d.pesoNetoCargaKg;
    if (kg) setTn(String(Math.round(kg) / 1000));
    setTransporte({ transportista: d.transportista ?? "", chofer: d.chofer ?? "", patente: d.patente ?? "" });
    const texto = `${d.destinoNombre ?? ""} ${d.destino ?? ""}`.toUpperCase();
    const planta = plantas.find((p) => p.nombre.length > 2 && texto.includes(p.nombre.toUpperCase()));
    if (planta) setDestino(planta.id);
    setLeido(
      [d.numeroCpe && `CP ${d.numeroCpe}`, kg && `${(kg / 1000).toFixed(3)} tn`, planta && `a ${planta.nombre}`]
        .filter(Boolean)
        .join(" · ") || "No encontré datos en la CP"
    );
  }

  async function leerPdf(archivo: File) {
    setLeyendo("Leyendo la CP…");
    setError(null);
    try {
      const fd = new FormData();
      fd.append("archivo", archivo);
      const res = await fetch("/api/cp/parse", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.ok) return setError(json.error ?? "No se pudo leer la CP.");
      aplicarCp(json.datos);
    } catch (e) {
      setError(`No se pudo leer el PDF: ${(e as Error).message}`);
    } finally {
      setLeyendo(null);
    }
  }

  async function leerFoto(archivo: File) {
    setLeyendo("Preparando la foto…");
    setError(null);
    try {
      const { leerFotoCp } = await import("@/lib/ocrCpFoto");
      const d = await leerFotoCp(archivo, setLeyendo);
      if (!d.numeroCpe && !d.pesoNetoCargaKg && !d.patente) {
        return setError("No se pudo leer la foto. Probá de nuevo: hoja entera, derecha, de frente y con buena luz.");
      }
      aplicarCp(d);
    } catch (e) {
      setError(`No se pudo leer la foto: ${(e as Error).message}`);
    } finally {
      setLeyendo(null);
    }
  }

  async function trasladar() {
    const nombre = plantas.find((p) => p.id === destino)?.nombre;
    if (!nombre) return setError("Elegí la planta de destino.");
    if (!window.confirm(`Se van a trasladar ${tn} tn de ${lote.productor}${lote.cv ? ` (${lote.cv})` : ""} a ${nombre}. ¿Confirmás?`)) return;
    setEnviando(true);
    setError(null);
    const r = await trasladarLote(lote.lote_id, { plantaDestinoId: destino, cantidad: tn, fecha, numeroCp: cp, ...transporte });
    setEnviando(false);
    if (r.ok) {
      cerrar();
      router.refresh();
    } else setError(r.error);
  }

  return (
    <tr className="bg-sky-50/60 border-t border-sky-100">
      <td colSpan={11} className="px-2 py-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] mb-2">
          <span className="text-gray-600">Carta de Porte (opcional):</span>
          <label className={`px-2 py-1 rounded border bg-white ${leyendo ? "opacity-50" : "cursor-pointer hover:bg-gray-100"}`}>
            Subir PDF
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              disabled={!!leyendo}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) leerPdf(f);
                e.target.value = "";
              }}
            />
          </label>
          <label className={`px-2 py-1 rounded border bg-white ${leyendo ? "opacity-50" : "cursor-pointer hover:bg-gray-100"}`}>
            📷 Foto de la CP
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={!!leyendo}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) leerFoto(f);
                e.target.value = "";
              }}
            />
          </label>
          {leyendo && <span className="text-gray-500">{leyendo}</span>}
          {!leyendo && leido && <span className="text-emerald-700">Leído: {leido}. Revisá los datos y tocá Trasladar.</span>}
          {(transporte.transportista || transporte.chofer || transporte.patente) && (
            <span className="text-gray-500">
              {[transporte.transportista, transporte.chofer, transporte.patente].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2 text-[11px]">
          <span className="text-gray-600 self-center">Trasladar a</span>
          <select value={destino} onChange={(e) => setDestino(e.target.value)} className="input !py-1 !text-[11px] w-44">
            <option value="">Planta de destino…</option>
            {plantas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
          <label className="flex flex-col">
            <span className="text-gray-500">Toneladas</span>
            <input type="number" step="0.001" min="0" value={tn} onChange={(e) => setTn(e.target.value)} className="input !py-1 !text-[11px] w-24" />
          </label>
          <label className="flex flex-col">
            <span className="text-gray-500">Fecha</span>
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="input !py-1 !text-[11px]" />
          </label>
          <label className="flex flex-col">
            <span className="text-gray-500">CP (opcional)</span>
            <input value={cp} onChange={(e) => setCp(e.target.value)} className="input !py-1 !text-[11px] w-36" placeholder="00000-00000000" />
          </label>
          <button
            type="button"
            onClick={trasladar}
            disabled={enviando}
            className="text-white bg-brand-green hover:bg-brand-green-dark rounded px-3 py-1 disabled:opacity-40"
          >
            {enviando ? "Trasladando…" : "Trasladar"}
          </button>
          <span className="text-gray-500 self-center">
            Queda en la otra planta con el mismo productor, estado y CV. No cuenta como salida.
          </span>
          {error && <span className="text-red-600 self-center">{error}</span>}
        </div>
      </td>
    </tr>
  );
}

// Bolsas de un lote procesado: de 25 kg, de 50 kg y big bags.
function CeldaBolsas({ lote, puedeEditar }: { lote: LoteDetalle; puedeEditar: boolean }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [valores, setValores] = useState({
    bolsas_25: lote.bolsas_25 != null ? String(lote.bolsas_25) : "",
    bolsas_50: lote.bolsas_50 != null ? String(lote.bolsas_50) : "",
    big_bags: lote.big_bags != null ? String(lote.big_bags) : "",
    bolsa25_tipo: lote.bolsa25_tipo ?? "",
  });
  const t25 = lote.bolsa25_tipo === "argreen" ? " Argreen" : lote.bolsa25_tipo === "lisa" ? " lisas" : "";
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const partes = [
    lote.bolsas_25 ? `${lote.bolsas_25.toLocaleString("es-AR")} × 25 kg${t25}` : null,
    lote.bolsas_50 ? `${lote.bolsas_50.toLocaleString("es-AR")} × 50 kg` : null,
    lote.big_bags ? `${lote.big_bags.toLocaleString("es-AR")} big bag${lote.big_bags === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  // Bolsas que salieron en egresos y las que quedan
  const sal = lote.bolsas_salidas;
  const r = (n: number) => Math.round(n);
  const salieron = sal
    ? [
        r(sal.b25) ? `${r(sal.b25).toLocaleString("es-AR")} × 25` : null,
        r(sal.b50) ? `${r(sal.b50).toLocaleString("es-AR")} × 50` : null,
        r(sal.bb) ? `${r(sal.bb).toLocaleString("es-AR")} big bags` : null,
      ].filter(Boolean)
    : [];
  const quedan =
    sal && partes.length
      ? [
          lote.bolsas_25 ? `${Math.max(0, lote.bolsas_25 - r(sal.b25)).toLocaleString("es-AR")} × 25 kg${t25}` : null,
          lote.bolsas_50 ? `${Math.max(0, lote.bolsas_50 - r(sal.b50)).toLocaleString("es-AR")} × 50 kg` : null,
          lote.big_bags ? `${Math.max(0, lote.big_bags - r(sal.bb)).toLocaleString("es-AR")} big bags` : null,
        ].filter(Boolean)
      : [];

  async function guardar() {
    const num = (s: string) => (s.trim() === "" ? null : Number(s));
    const datos = {
      bolsas_25: num(valores.bolsas_25),
      bolsas_50: num(valores.bolsas_50),
      big_bags: num(valores.big_bags),
      bolsa25_tipo: (valores.bolsa25_tipo === "argreen" || valores.bolsa25_tipo === "lisa" ? valores.bolsa25_tipo : null) as "lisa" | "argreen" | null,
    };
    setGuardando(true);
    setError(null);
    const r = await guardarBolsas(lote.lote_id, datos);
    setGuardando(false);
    if (r.ok) {
      setEditando(false);
      router.refresh();
    } else setError(r.error);
  }

  if (!editando) {
    return (
      <div className="flex items-center gap-2">
        <span className={partes.length ? "" : "text-gray-400"}>
          {quedan.length ? (
            <>
              <span className="font-medium">quedan {quedan.join(" · ")}</span>
              <span className="block text-[10px] text-gray-400 whitespace-nowrap">
                tenía {partes.join(" · ")}, salieron {salieron.join(" · ")}
              </span>
            </>
          ) : partes.length ? (
            partes.join(" · ")
          ) : salieron.length ? (
            <span className="text-gray-500 whitespace-nowrap">salieron {salieron.join(" · ")} bls</span>
          ) : (
            "Sin cargar"
          )}
        </span>
        {puedeEditar && (
          <button type="button" onClick={() => setEditando(true)} className="text-brand-green hover:underline text-[11px]">
            {partes.length ? "Editar" : "Cargar"}
          </button>
        )}
      </div>
    );
  }

  const campo = (k: keyof typeof valores, etiqueta: string) => (
    <label className="flex items-center gap-1 whitespace-nowrap">
      <input
        type="number"
        min="0"
        step="1"
        value={valores[k]}
        onChange={(e) => setValores((v) => ({ ...v, [k]: e.target.value }))}
        className="w-16 border border-gray-300 rounded px-1 py-0.5 text-right text-xs"
        placeholder="—"
      />
      <span className="text-gray-500">{etiqueta}</span>
    </label>
  );

  return (
    <div className="flex flex-col gap-1">
      {campo("bolsas_25", "× 25 kg")}
      <select
        value={valores.bolsa25_tipo}
        onChange={(e) => setValores((v) => ({ ...v, bolsa25_tipo: e.target.value }))}
        className="border border-gray-300 rounded px-1 py-0.5 text-xs w-fit"
        title="Las de 25 kg: lisas o con marca Argreen"
      >
        <option value="">25 kg: sin dato</option>
        <option value="lisa">25 kg lisas</option>
        <option value="argreen">25 kg Argreen</option>
      </select>
      {campo("bolsas_50", "× 50 kg")}
      {campo("big_bags", "big bags")}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={guardar}
          disabled={guardando}
          className="text-white bg-brand-green hover:bg-brand-green-dark rounded px-2 py-0.5 text-[11px] disabled:opacity-40"
        >
          {guardando ? "Guardando…" : "Guardar"}
        </button>
        <button type="button" onClick={() => setEditando(false)} className="text-gray-500 hover:underline text-[11px]">
          Cancelar
        </button>
      </div>
      {error && <span className="text-[10px] text-red-600">{error}</span>}
    </div>
  );
}
