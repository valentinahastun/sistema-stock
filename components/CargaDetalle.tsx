"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import CalidadForm, { type OpcionCatalogo } from "@/components/CalidadForm";
import type { Origen } from "@/lib/origenCarga";
import { subirArchivo } from "@/lib/subirArchivo";
import {
  agregarCamion,
  avisarTermine,
  borrarCamion,
  borrarCarga,
  guardarCamion,
  guardarDatosCarga,
  reabrirCarga,
  terminarCarga,
} from "@/app/calidad/carga/actions";
import {
  type Camion,
  type Carga,
  TIPOS_BOLSA_CARGA,
  faltantesCamion,
  fmtTn,
  horaAR,
  tnCamion,
} from "@/lib/controlCarga";

type Props = {
  carga: Carga;
  camiones: Camion[];
  plantas: OpcionCatalogo[];
  productos: OpcionCatalogo[];
  productores: OpcionCatalogo[];
  comenzadaPor: string | null;
  op: { cliente: string | null; producto: string | null } | null;
  origenes: Origen[];
  origenesLibres?: boolean;
  esAdmin?: boolean;
  externo?: boolean; // rol carga: avisa que terminó, no termina ni reabre
};

export default function CargaDetalle({ carga, camiones, plantas, productos, productores, comenzadaPor, op, origenes, origenesLibres, esAdmin, externo }: Props) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(() => camiones.find((c) => faltantesCamion(c).length)?.id ?? null);
  const [nuevo, setNuevo] = useState(false);
  // Abierta (se puede cargar y corregir): en curso o para revisar
  const enCurso = carga.estado !== "terminada";
  const paraRevisar = carga.estado === "para_revisar";
  const nombre = (l: OpcionCatalogo[], id: string | null) => l.find((x) => x.id === id)?.nombre ?? null;

  const tn = camiones.reduce((a, c) => a + tnCamion(c), 0);
  const incompletos = camiones.filter((c) => faltantesCamion(c).length);

  function correr(f: () => Promise<{ ok: boolean; error?: string }>, despues?: () => void) {
    setError(null);
    start(async () => {
      const r = await f();
      if (!r.ok) setError((r as any).error ?? "No se pudo guardar.");
      else {
        despues?.();
        router.refresh();
      }
    });
  }

  function terminar() {
    const avisos: string[] = [];
    if (!carga.calidad_id) avisos.push("falta la calidad general");
    if (!camiones.length) avisos.push("no hay camiones cargados");
    incompletos.forEach((c) => avisos.push(`al camión ${c.patente} le falta: ${faltantesCamion(c).join(", ")}`));
    const txt = avisos.length
      ? `Ojo:\n- ${avisos.join("\n- ")}\n\n¿Terminar la carga igual?`
      : `¿Terminar la carga del ${carga.cv}? (${camiones.length} camiones, ${fmtTn(tn)} tn)`;
    if (!window.confirm(txt)) return;
    correr(() => terminarCarga(carga.id));
  }

  function avisar() {
    const faltas: string[] = [];
    if (!carga.calidad_id) faltas.push("falta la calidad general");
    if (!camiones.length) faltas.push("no hay camiones cargados");
    incompletos.forEach((c) => faltas.push(`al camión ${c.patente} le falta: ${faltantesCamion(c).join(", ")}`));
    const txt = faltas.length
      ? `Ojo:\n- ${faltas.join("\n- ")}\n\n¿Avisar que terminaste igual?`
      : `¿Avisar que terminó la carga del ${carga.cv}? (${camiones.length} camiones, ${fmtTn(tn)} tn)`;
    if (!window.confirm(txt)) return;
    correr(() => avisarTermine(carga.id));
  }

  const inicialCalidad = {
    numero_contrato: carga.cv,
    planta_id: carga.planta_id ?? "",
    producto_id: carga.producto_id ?? "",
    productor_id: carga.productor_id ?? "",
  };

  return (
    <div className="mt-2 space-y-5">
      {/* Encabezado */}
      <div className={"rounded-2xl p-4 text-white " + (paraRevisar ? "bg-amber-600" : enCurso ? "bg-brand-navy" : "bg-slate-600")}>
        <div className="text-xs opacity-80">
          {paraRevisar ? "🟡 Terminó en planta · para revisar" : enCurso ? "🟢 Carga en curso" : "✅ Carga terminada"}
        </div>
        <h1 className="text-2xl font-semibold">{carga.cv}</h1>
        <div className="text-sm opacity-90">
          {[op?.producto ?? nombre(productos, carga.producto_id), nombre(plantas, carga.planta_id), externo ? null : op?.cliente].filter(Boolean).join(" · ")}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>
            <b className="text-lg">{camiones.length}</b> {camiones.length === 1 ? "camión" : "camiones"}
          </span>
          <span>
            <b className="text-lg">{fmtTn(tn)}</b>
            {carga.tn_objetivo ? ` de ${fmtTn(Number(carga.tn_objetivo))}` : ""} tn
          </span>
        </div>
        <div className="mt-2 text-xs opacity-80">
          Comenzó {horaAR(carga.comenzada_at)}
          {comenzadaPor ? ` · ${comenzadaPor}` : ""}
          {carga.terminada_at ? ` · Terminó ${horaAR(carga.terminada_at)}` : ""}
        </div>
      </div>

      {error && <p className="whitespace-pre-line rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <OrigenCarga
        carga={carga}
        plantas={plantas}
        productos={productos}
        productores={productores}
        origenes={origenes}
        libres={!!origenesLibres}
        productoOp={op?.producto ?? null}
        enCurso={enCurso}
        pend={pend}
        guardar={(c) => correr(() => guardarDatosCarga(carga.id, c))}
      />

      {/* 1. Calidad general */}
      <section>
        <h2 className="mb-2 font-semibold text-brand-navy">1. Calidad general de la mercadería</h2>
        {carga.calidad_id ? (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✅ Calidad general cargada.</p>
        ) : enCurso ? (
          <CalidadForm
            key={`${carga.planta_id}-${carga.producto_id}-${carga.productor_id}`}
            plantas={plantas}
            productos={productos}
            productores={productores}
            modo="general"
            titulo="Calidad general"
            inicial={inicialCalidad}
            extra={{ carga_id: carga.id }}
            claveBorrador={`carga-${carga.id}-general`}
            onGuardado={() => router.refresh()}
          />
        ) : (
          <p className="text-sm text-amber-700">No se cargó la calidad general.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">¿Se guardó muestra testigo?</span>
          {[true, false].map((v) => (
            <button
              key={String(v)}
              type="button"
              disabled={pend || !enCurso}
              onClick={() => correr(() => guardarDatosCarga(carga.id, { muestra_testigo: v }))}
              className={
                "rounded-lg border px-4 py-2 font-medium " +
                (carga.muestra_testigo === v ? "border-brand-green bg-brand-green text-white" : "border-slate-300 bg-white text-slate-700")
              }
            >
              {v ? "Sí" : "No"}
            </button>
          ))}
        </div>
      </section>

      {/* 2. Camiones */}
      <section>
        <h2 className="mb-2 font-semibold text-brand-navy">2. Camiones</h2>
        <ul className="space-y-2">
          {camiones.map((c, i) => (
            <li key={c.id} className="rounded-xl bg-white ring-1 ring-slate-200">
              <button
                type="button"
                onClick={() => setAbierto(abierto === c.id ? null : c.id)}
                className="flex w-full items-center justify-between gap-3 p-3 text-left"
              >
                <div>
                  <div className="font-semibold text-slate-800">
                    {i + 1}. {c.patente}
                  </div>
                  <div className="text-xs text-slate-500">
                    {c.plastico ? "Con plástico" : "Sin plástico"}
                    {c.bolsas ? ` · ${c.bolsas} bolsas · ${fmtTn(tnCamion(c))} tn` : ""}
                  </div>
                </div>
                {faltantesCamion(c).length ? (
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-800">Falta {faltantesCamion(c).join(", ")}</span>
                ) : (
                  <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs text-emerald-800">✅ Completo</span>
                )}
              </button>
              {abierto === c.id && (
                <FichaCamion
                  carga={carga}
                  camion={c}
                  enCurso={enCurso}
                  plantas={plantas}
                  productos={productos}
                  productores={productores}
                  inicialCalidad={inicialCalidad}
                  pend={pend}
                  correr={correr}
                />
              )}
            </li>
          ))}
        </ul>
        {enCurso &&
          (nuevo ? (
            <NuevoCamion
              pend={pend}
              onCancelar={() => setNuevo(false)}
              onGuardar={(d) =>
                correr(
                  async () => {
                    const r = await agregarCamion(carga.id, d);
                    if (r.ok) setAbierto(r.id);
                    return r;
                  },
                  () => setNuevo(false)
                )
              }
            />
          ) : (
            <button
              type="button"
              onClick={() => setNuevo(true)}
              className="mt-3 w-full rounded-xl bg-brand-green px-4 py-4 text-base font-semibold text-white"
            >
              + Agregar camión
            </button>
          ))}
      </section>

      {/* 3. Terminar */}
      <section className="border-t border-slate-200 pt-4">
        {externo ? (
          paraRevisar ? (
            <p className="rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900">
              Avisaste que terminó la carga. Argreen la revisa y la cierra. Si te faltó algo, todavía lo podés corregir.
            </p>
          ) : enCurso ? (
            <button
              type="button"
              disabled={pend}
              onClick={avisar}
              className="w-full rounded-xl bg-brand-navy px-4 py-4 text-base font-semibold text-white disabled:opacity-50"
            >
              ✔ Avisar que terminé
            </button>
          ) : null
        ) : enCurso ? (
          <>
            {paraRevisar && (
              <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                La persona en planta avisó que terminó. Revisala y terminala: ahí se tilda «Camiones cargados» en la operación.
              </p>
            )}
            <button
              type="button"
              disabled={pend}
              onClick={terminar}
              className="w-full rounded-xl bg-brand-navy px-4 py-4 text-base font-semibold text-white disabled:opacity-50"
            >
              ✔ Terminar carga
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={pend}
            onClick={() => window.confirm("¿Volver a abrir esta carga para agregar o corregir camiones?") && correr(() => reabrirCarga(carga.id))}
            className="text-sm text-slate-500 underline"
          >
            Volver a abrir la carga
          </button>
        )}
        {esAdmin && !externo && (
          <button
            type="button"
            disabled={pend}
            onClick={() => {
              if (!window.confirm(`¿Borrar la carga del ${carga.cv} con sus ${camiones.length} camiones y sus calidades? No se puede deshacer.`)) return;
              setError(null);
              start(async () => {
                const r = await borrarCarga(carga.id);
                if (!r.ok) setError(r.error);
                else router.push("/calidad/carga");
              });
            }}
            className="mt-4 block text-xs text-red-600 underline"
          >
            Borrar esta carga
          </button>
        )}
      </section>
    </div>
  );
}

// De dónde sale la mercadería: planta, producto y productor (los completa el stock del CV;
// se pueden cambiar). Lo usan la calidad general y las caladas.
function OrigenCarga({
  carga,
  plantas,
  productos,
  productores,
  origenes,
  libres,
  productoOp,
  enCurso,
  pend,
  guardar,
}: {
  carga: Carga;
  plantas: OpcionCatalogo[];
  productos: OpcionCatalogo[];
  productores: OpcionCatalogo[];
  origenes: Origen[];
  libres: boolean;
  productoOp: string | null;
  enCurso: boolean;
  pend: boolean;
  guardar: (c: { planta_id?: string | null; producto_id?: string | null; productor_id?: string | null }) => void;
}) {
  const falta = !carga.planta_id || !carga.producto_id;
  const [editar, setEditar] = useState(false);
  const nombre = (l: OpcionCatalogo[], id: string | null) => l.find((x) => x.id === id)?.nombre ?? null;
  const Sel = ({ campo, lista, label }: { campo: "planta_id" | "producto_id" | "productor_id"; lista: OpcionCatalogo[]; label: string }) => (
    <label className="block text-xs text-slate-600">
      {label}
      <select
        value={carga[campo] ?? ""}
        disabled={pend}
        onChange={(e) => guardar({ [campo]: e.target.value || null })}
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
      >
        <option value="">—</option>
        {lista.map((x) => (
          <option key={x.id} value={x.id}>
            {x.nombre}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className={"rounded-xl p-3 ring-1 " + (falta ? "bg-amber-50 ring-amber-200" : "bg-white ring-slate-200")}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Mercadería que se carga</div>
          <div className="mt-1">
            <b>{nombre(plantas, carga.planta_id) ?? "Planta ?"}</b> · {nombre(productos, carga.producto_id) ?? "Producto ?"} ·{" "}
            {nombre(productores, carga.productor_id) ?? (origenes.length > 1 ? "varios productores" : "productor —")}
          </div>
          {falta && <div className="mt-1 text-xs text-amber-800">Completá planta y producto para poder cargar la calidad.</div>}
        </div>
        {enCurso && !falta && (
          <button type="button" onClick={() => setEditar(!editar)} className="shrink-0 text-xs text-sky-700 underline">
            {editar ? "Listo" : "Cambiar"}
          </button>
        )}
      </div>
      {enCurso && (falta || editar) && (
        <div className="mt-3 space-y-3">
          {origenes.length === 0 && (
            <p className="text-xs text-slate-600">
              No encontré stock de este CV{productoOp ? ` ni stock libre de ${productoOp}` : ""}. Elegí planta, producto y productor a mano.
            </p>
          )}
          {origenes.length > 0 && (
            <div>
              <div className="mb-1 text-xs text-slate-600">
                {libres
                  ? `Este CV no tiene stock asignado. Stock libre de ${productoOp ?? "este producto"} (tocá el que se carga):`
                  : "Stock de este CV (tocá el que se carga):"}
              </div>
              <div className="flex flex-col gap-1">
                {origenes.map((o, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={pend}
                    onClick={() => guardar({ planta_id: o.planta_id, producto_id: o.producto_id, productor_id: o.productor_id })}
                    className={
                      "rounded-lg border px-3 py-2 text-left text-sm " +
                      (o.planta_id === carga.planta_id && o.producto_id === carga.producto_id && o.productor_id === carga.productor_id
                        ? "border-brand-green bg-emerald-50"
                        : "border-slate-300 bg-white")
                    }
                  >
                    📦 {o.planta} · {o.producto}
                    {o.productor ? ` · ${o.productor}` : ""} · {fmtTn(o.tn)} tn
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Sel campo="planta_id" lista={plantas} label="Planta" />
            <Sel campo="producto_id" lista={productos} label="Producto" />
            <Sel campo="productor_id" lista={productores} label="Productor" />
          </div>
        </div>
      )}
    </section>
  );
}

// Botón de foto: abre la cámara del celular, sube la foto y muestra la miniatura
function Foto({
  label,
  url,
  onSubida,
  deshabilitado,
}: {
  label: string;
  url: string | null;
  onSubida: (url: string) => void;
  deshabilitado?: boolean;
}) {
  const [subiendo, setSubiendo] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">{label}</div>
      <div className="flex items-center gap-3">
        {url && (
          <a href={url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label} className="h-20 w-20 rounded-lg object-cover ring-1 ring-slate-200" />
          </a>
        )}
        {!deshabilitado && (
          <label className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700">
            {subiendo ? "Subiendo…" : url ? "📷 Cambiar foto" : "📷 Sacar foto"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={subiendo}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setErr(null);
                setSubiendo(true);
                try {
                  onSubida(await subirArchivo(f, "cargas"));
                } catch (x) {
                  setErr("No se pudo subir la foto: " + (x as Error).message);
                }
                setSubiendo(false);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

function SiNo({ valor, onCambio, deshabilitado }: { valor: boolean | null; onCambio: (v: boolean) => void; deshabilitado?: boolean }) {
  return (
    <div className="flex gap-2">
      {[true, false].map((v) => (
        <button
          key={String(v)}
          type="button"
          disabled={deshabilitado}
          onClick={() => onCambio(v)}
          className={
            "flex-1 rounded-lg border px-4 py-3 font-medium " +
            (valor === v ? "border-brand-green bg-brand-green text-white" : "border-slate-300 bg-white text-slate-700")
          }
        >
          {v ? "Sí" : "No"}
        </button>
      ))}
    </div>
  );
}

function NuevoCamion({
  pend,
  onGuardar,
  onCancelar,
}: {
  pend: boolean;
  onGuardar: (d: { patente: string; foto_vacio: string; plastico: boolean }) => void;
  onCancelar: () => void;
}) {
  const [patente, setPatente] = useState("");
  const [foto, setFoto] = useState<string | null>(null);
  const [plastico, setPlastico] = useState<boolean | null>(null);
  const listo = patente.trim().length >= 5 && !!foto && plastico !== null;
  return (
    <div className="mt-3 space-y-4 rounded-xl bg-white p-4 ring-2 ring-brand-green">
      <h3 className="font-semibold text-brand-navy">Camión nuevo</h3>
      <div>
        <label className="mb-1 block text-sm font-medium text-slate-700">Patente</label>
        <input
          value={patente}
          onChange={(e) => setPatente(e.target.value.toUpperCase())}
          placeholder="AB123CD"
          autoCapitalize="characters"
          className="w-full rounded-lg border border-slate-300 px-3 py-3 text-lg uppercase tracking-wider"
        />
      </div>
      <Foto label="Foto del camión vacío, antes de cargar (obligatoria)" url={foto} onSubida={setFoto} />
      <div>
        <div className="mb-1 text-sm font-medium text-slate-700">¿Lleva plástico en el piso?</div>
        <SiNo valor={plastico} onCambio={setPlastico} />
      </div>
      {!listo && <p className="text-xs text-slate-500">Para seguir: patente, foto del camión vacío y si lleva plástico.</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!listo || pend}
          onClick={() => onGuardar({ patente, foto_vacio: foto!, plastico: plastico! })}
          className="flex-1 rounded-lg bg-brand-green px-4 py-3 font-semibold text-white disabled:opacity-40"
        >
          Guardar y seguir con la calada
        </button>
        <button type="button" onClick={onCancelar} className="rounded-lg border border-slate-300 px-4 py-3 text-slate-600">
          Cancelar
        </button>
      </div>
    </div>
  );
}

function FichaCamion({
  carga,
  camion: c,
  enCurso,
  plantas,
  productos,
  productores,
  inicialCalidad,
  pend,
  correr,
}: {
  carga: Carga;
  camion: Camion;
  enCurso: boolean;
  plantas: OpcionCatalogo[];
  productos: OpcionCatalogo[];
  productores: OpcionCatalogo[];
  inicialCalidad: Record<string, string>;
  pend: boolean;
  correr: (f: () => Promise<{ ok: boolean; error?: string }>, despues?: () => void) => void;
}) {
  const router = useRouter();
  const [bolsas, setBolsas] = useState(c.bolsas?.toString() ?? "");
  const [kg, setKg] = useState((c.kg_bolsa ?? 25).toString());
  const [tipo, setTipo] = useState(c.tipo_bolsa ?? "");
  const [obs, setObs] = useState(c.observaciones ?? "");
  const guardar = (cambios: Parameters<typeof guardarCamion>[2]) => correr(() => guardarCamion(carga.id, c.id, cambios));

  return (
    <div className="space-y-5 border-t border-slate-100 p-3">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Foto label="Camión vacío" url={c.foto_vacio} onSubida={(u) => guardar({ foto_vacio: u })} deshabilitado={!enCurso} />
        <div>
          <div className="mb-1 text-sm font-medium text-slate-700">¿Plástico en el piso?</div>
          <SiNo valor={c.plastico} onCambio={(v) => guardar({ plastico: v })} deshabilitado={!enCurso || pend} />
        </div>
      </div>

      <div>
        <div className="mb-2 text-sm font-semibold text-slate-700">Calada del camión</div>
        {c.calidad_id ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✅ Calada cargada.</p>
        ) : enCurso ? (
          <CalidadForm
            key={`${carga.planta_id}-${carga.producto_id}-${carga.productor_id}`}
            plantas={plantas}
            productos={productos}
            productores={productores}
            modo="calada"
            titulo={`Calada · ${c.patente}`}
            inicial={{ ...inicialCalidad, es_calada: "si", patente: c.patente }}
            extra={{ carga_camion_id: c.id }}
            claveBorrador={`carga-camion-${c.id}`}
            onGuardado={() => router.refresh()}
          />
        ) : (
          <p className="text-sm text-amber-700">Sin calada.</p>
        )}
      </div>

      <Foto
        label="Foto del camión cargado"
        url={c.foto_cargado}
        onSubida={(u) => guardar({ foto_cargado: u })}
        deshabilitado={!enCurso}
      />

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="mb-1 block text-xs text-slate-600">Bolsas</label>
          <input
            value={bolsas}
            onChange={(e) => setBolsas(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            disabled={!enCurso}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-600">Kg por bolsa</label>
          <input
            value={kg}
            onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ""))}
            inputMode="decimal"
            disabled={!enCurso}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-600">Tipo de bolsa</label>
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
            disabled={!enCurso}
            className="w-full rounded-lg border border-slate-300 px-2 py-2"
          >
            <option value="">—</option>
            {TIPOS_BOLSA_CARGA.map((t) => (
              <option key={t.valor} value={t.valor}>
                {t.texto}
              </option>
            ))}
          </select>
        </div>
      </div>
      {bolsas && Number(kg.replace(",", ".")) > 0 && (
        <p className="-mt-3 text-xs text-slate-500">= {fmtTn((Number(bolsas) * Number(kg.replace(",", "."))) / 1000)} tn</p>
      )}
      <div>
        <label className="mb-1 block text-xs text-slate-600">Observaciones</label>
        <textarea
          value={obs}
          onChange={(e) => setObs(e.target.value)}
          rows={2}
          disabled={!enCurso}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      {enCurso && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pend}
            onClick={() =>
              guardar({
                bolsas: bolsas ? Number(bolsas) : null,
                kg_bolsa: Number(kg.replace(",", ".")) || null,
                tipo_bolsa: tipo || null,
                observaciones: obs.trim() || null,
              })
            }
            className="flex-1 rounded-lg bg-brand-green px-4 py-3 font-semibold text-white disabled:opacity-50"
          >
            Guardar camión
          </button>
          <button
            type="button"
            disabled={pend}
            onClick={() => window.confirm(`¿Borrar el camión ${c.patente}?`) && correr(() => borrarCamion(carga.id, c.id))}
            className="rounded-lg border border-red-200 px-4 py-3 text-sm text-red-600"
          >
            Borrar
          </button>
        </div>
      )}
    </div>
  );
}
