"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { registrarBolsas, trasladarBolsas, eliminarBolsas, cargarBolsasEgreso, cambiarInicioBolsas, marcarBolsasProductor } from "@/app/bolsas/actions";

export type Planta = { id: string; nombre: string };
import { TIPOS_BOLSA } from "@/lib/tiposBolsa";

const hoyBA = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

function Cantidades({ valores, cambiar, conSigno }: { valores: Record<string, string>; cambiar: (k: string, v: string) => void; conSigno?: boolean }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
      {TIPOS_BOLSA.map((t) => (
        <label key={t.k} className="flex flex-col text-xs text-gray-600">
          {t.nombre}
          <input
            className="input text-right"
            inputMode={conSigno ? "text" : "numeric"}
            placeholder="0"
            value={valores[t.k] ?? ""}
            onChange={(e) => cambiar(t.k, e.target.value.replace(conSigno ? /[^\d.-]/g : /[^\d.]/g, ""))}
          />
        </label>
      ))}
    </div>
  );
}

// Ingreso por remito, traslado entre plantas y ajuste (stock inicial / recuento)
export function FormBolsas({ plantas }: { plantas: Planta[] }) {
  const router = useRouter();
  const [modo, setModo] = useState<"ingreso" | "traslado" | "ajuste" | null>(null);
  const [planta, setPlanta] = useState("");
  const [destino, setDestino] = useState("");
  const [fecha, setFecha] = useState(hoyBA());
  const [remito, setRemito] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [cv, setCv] = useState("");
  const [obs, setObs] = useState("");
  const [cant, setCant] = useState<Record<string, string>>({});
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState<string | null>(null);
  const [leido, setLeido] = useState<string[] | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  function limpiar() {
    setCant({});
    setRemito("");
    setProveedor("");
    setCv("");
    setObs("");
    setArchivo(null);
    setVista(null);
    setLeido(null);
    setError(null);
  }

  function elegir(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) leerArchivo(f);
  }

  async function leerArchivo(f: File) {
    setArchivo(f);
    setVista(f.type.startsWith("image/") ? URL.createObjectURL(f) : null);
    setError(null);
    setLeido(null);
    try {
      let d;
      if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        setLeyendo("Leyendo el remito…");
        const fd = new FormData();
        fd.append("archivo", f);
        const r = await fetch("/api/remito/parse", { method: "POST", body: fd });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error);
        d = j.datos;
      } else {
        const { leerFotoRemito } = await import("@/lib/ocrTexto");
        d = await leerFotoRemito(f, setLeyendo);
      }
      if (d.fecha) setFecha(d.fecha);
      if (d.remito) setRemito(d.remito);
      const nuevas: Record<string, string> = {};
      TIPOS_BOLSA.forEach((t) => {
        if (d[t.k]) nuevas[t.k] = String(d[t.k]);
      });
      setCant(nuevas);
      setLeido(d.renglones.length ? d.renglones : ["No encontré cantidades de bolsas. Cargalas a mano (el remito se guarda igual)."]);
    } catch (e) {
      setError(`No se pudo leer el remito: ${(e as Error).message}. Cargá las cantidades a mano.`);
    } finally {
      setLeyendo(null);
    }
  }

  async function guardar() {
    setEnviando(true);
    setError(null);
    setOk(null);
    const fd = new FormData();
    Object.entries(cant).forEach(([k, v]) => fd.append(k, v));
    fd.append("fecha", fecha);
    fd.append("observaciones", obs);
    let r;
    if (modo === "traslado") {
      fd.append("origen", planta);
      fd.append("destino", destino);
      r = await trasladarBolsas(fd);
    } else {
      fd.append("tipo", modo ?? "ingreso");
      fd.append("planta_id", planta);
      fd.append("remito", remito);
      fd.append("proveedor", proveedor);
      fd.append("cv", cv);
      if (archivo) {
        const nombre = `remitos/${fecha}/${Date.now()}-${archivo.name.replace(/[^\w.-]+/g, "_")}`;
        const sb = createClient();
        const { error: e } = await sb.storage.from("calidad-fotos").upload(nombre, archivo);
        if (e) {
          setEnviando(false);
          return setError(`No se pudo guardar el archivo del remito: ${e.message}`);
        }
        fd.append("archivo_url", sb.storage.from("calidad-fotos").getPublicUrl(nombre).data.publicUrl);
      }
      r = await registrarBolsas(fd);
    }
    setEnviando(false);
    if (!r.ok) return setError(r.error);
    setOk(modo === "traslado" ? "Traslado guardado." : modo === "ajuste" ? "Ajuste guardado." : "Ingreso guardado.");
    limpiar();
    router.refresh();
  }

  const boton = (m: typeof modo, texto: string) => (
    <button
      type="button"
      onClick={() => {
        setModo(modo === m ? null : m);
        limpiar();
        setOk(null);
      }}
      className={`px-3 py-1.5 rounded-lg text-sm border ${modo === m ? "bg-brand-green text-white border-brand-green" : "bg-white border-gray-300 hover:bg-gray-50"}`}
    >
      {texto}
    </button>
  );

  return (
    <div className={modo ? "bg-white rounded-xl ring-1 ring-gray-100 shadow-sm p-4 space-y-3" : "space-y-3"}>
      <div className="flex flex-wrap items-center gap-2">
        {boton("ingreso", "+ Ingreso por remito")}
        {boton("traslado", "Traslado entre plantas")}
        {boton("ajuste", "Stock inicial / ajuste")}
        {ok && <span className="text-sm text-emerald-700">✓ {ok}</span>}
      </div>

      {modo && (
        <div className="space-y-3 border-t border-gray-100 pt-3">
          {modo === "ingreso" && (
            <div className="rounded-lg border-2 border-dashed border-gray-200 p-3 flex flex-wrap items-center gap-3">
              {vista && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={vista} alt="Remito" className="h-20 w-16 object-cover rounded border border-gray-200" />
              )}
              <div className="flex flex-wrap gap-2 text-sm">
                <label className={`px-3 py-2 rounded-lg bg-brand-green text-white ${leyendo ? "opacity-50" : "cursor-pointer hover:bg-brand-green-dark"}`}>
                  📷 Sacar foto al remito
                  <input type="file" accept="image/*" capture="environment" className="hidden" disabled={!!leyendo} onChange={elegir} />
                </label>
                <label className={`px-3 py-2 rounded-lg border border-gray-300 bg-white ${leyendo ? "opacity-50" : "cursor-pointer hover:bg-gray-50"}`}>
                  📎 Subir PDF o imagen
                  <input type="file" accept="application/pdf,image/*" className="hidden" disabled={!!leyendo} onChange={elegir} />
                </label>
              </div>
              <div className="text-xs text-gray-500 min-w-0">
                {leyendo ?? (archivo ? archivo.name : "Leo las cantidades del remito y lo dejo guardado con el ingreso.")}
              </div>
            </div>
          )}
          {leido && (
            <div className="text-xs bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2">
              <div className="font-medium mb-0.5">Leí del remito (revisá antes de guardar):</div>
              {leido.map((l, i) => (
                <div key={i}>· {l}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="flex flex-col text-xs text-gray-600">
              {modo === "traslado" ? "Sale de" : "Planta"}
              <select className="input" value={planta} onChange={(e) => setPlanta(e.target.value)}>
                <option value="">Elegí…</option>
                {plantas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </label>
            {modo === "traslado" && (
              <label className="flex flex-col text-xs text-gray-600">
                Va a
                <select className="input" value={destino} onChange={(e) => setDestino(e.target.value)}>
                  <option value="">Elegí…</option>
                  {plantas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col text-xs text-gray-600">
              Fecha
              <input type="date" className="input" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </label>
            {modo === "ingreso" && (
              <>
                <label className="flex flex-col text-xs text-gray-600">
                  N° de remito
                  <input className="input" value={remito} onChange={(e) => setRemito(e.target.value)} />
                </label>
                <label className="flex flex-col text-xs text-gray-600">
                  Proveedor (opcional)
                  <input className="input" value={proveedor} onChange={(e) => setProveedor(e.target.value)} />
                </label>
              </>
            )}
            {modo !== "traslado" && (
              <label className="flex flex-col text-xs text-gray-600">
                Para el CV (opcional)
                <input className="input" placeholder="ej. 26-123" value={cv} onChange={(e) => setCv(e.target.value)} />
              </label>
            )}
          </div>

          <Cantidades valores={cant} cambiar={(k, v) => setCant((c) => ({ ...c, [k]: v }))} conSigno={modo === "ajuste"} />
          {modo === "ajuste" && (
            <p className="text-xs text-gray-500">
              Para el stock inicial poné lo que hay en la planta. Para corregir después de un recuento, poné la diferencia (con "-" si sobran en el sistema).
            </p>
          )}
          {modo !== "traslado" && cv.trim() && (
            <p className="text-xs text-gray-500">
              Quedan reservadas para ese CV: lo que se use en sus procesos y salidas con CP se descuenta primero de estas.
            </p>
          )}
          <label className="flex flex-col text-xs text-gray-600">
            Observaciones (opcional)
            <input className="input" value={obs} onChange={(e) => setObs(e.target.value)} />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={guardar}
              disabled={enviando || !!leyendo}
              className="bg-brand-green hover:bg-brand-green-dark text-white rounded-lg px-4 py-2 text-sm disabled:opacity-40"
            >
              {enviando ? "Guardando…" : "Guardar"}
            </button>
            {error && <span className="text-sm text-red-600">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function BotonEliminarBolsas({ id, traslado }: { id: string; traslado: boolean }) {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);
  return (
    <button
      type="button"
      disabled={cargando}
      className="text-xs text-red-600 hover:underline disabled:opacity-40"
      onClick={async () => {
        if (!window.confirm(traslado ? "Se borra el traslado entero (la salida y la entrada). ¿Confirmás?" : "¿Borrar este movimiento de bolsas?")) return;
        setCargando(true);
        const r = await eliminarBolsas(id);
        setCargando(false);
        if (!r.ok) window.alert(r.error);
        else router.refresh();
      }}
    >
      Eliminar
    </button>
  );
}

// Una CP de mercadería procesada que vino sin el número de bolsas
export function CargarBolsasEgreso({ id, tipoSugerido }: { id: string; tipoSugerido: "lisa" | "argreen" }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [b25, setB25] = useState("");
  const [b50, setB50] = useState("");
  const [bb, setBb] = useState("");
  const [tipo, setTipo] = useState<"lisa" | "argreen">(tipoSugerido);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  if (!abierto)
    return (
      <button type="button" onClick={() => setAbierto(true)} className="text-xs text-brand-navy hover:underline">
        Cargar bolsas
      </button>
    );
  return (
    <div className="flex flex-wrap items-end gap-1.5 text-xs">
      <input className="input !py-1 w-20 text-right" placeholder="25 kg" value={b25} onChange={(e) => setB25(e.target.value)} />
      <select className="input !py-1" value={tipo} onChange={(e) => setTipo(e.target.value as "lisa" | "argreen")}>
        <option value="lisa">lisas</option>
        <option value="argreen">Argreen</option>
      </select>
      <input className="input !py-1 w-20 text-right" placeholder="50 kg" value={b50} onChange={(e) => setB50(e.target.value)} />
      <input className="input !py-1 w-20 text-right" placeholder="big bag" value={bb} onChange={(e) => setBb(e.target.value)} />
      <button
        type="button"
        disabled={enviando}
        className="bg-brand-green text-white rounded px-2 py-1 disabled:opacity-40"
        onClick={async () => {
          setEnviando(true);
          const r = await cargarBolsasEgreso(id, { b25, b50, bb, tipo25: tipo });
          setEnviando(false);
          if (!r.ok) setError(r.error);
          else router.refresh();
        }}
      >
        Guardar
      </button>
      {error && <span className="text-red-600">{error}</span>}
    </div>
  );
}

export function InicioBolsas({ inicio, puedeEditar }: { inicio: string; puedeEditar: boolean }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [f, setF] = useState(inicio);
  const dm = (s: string) => s.split("-").reverse().join("/");
  if (!editando)
    return (
      <span>
        Los procesos y salidas se descuentan desde el <b>{dm(inicio)}</b>.{" "}
        {puedeEditar && (
          <button type="button" onClick={() => setEditando(true)} className="underline">
            Cambiar
          </button>
        )}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1">
      Descontar desde <input type="date" className="input !py-0.5" value={f} onChange={(e) => setF(e.target.value)} />
      <button
        type="button"
        className="underline"
        onClick={async () => {
          const r = await cambiarInicioBolsas(f);
          if (!r.ok) return window.alert(r.error);
          setEditando(false);
          router.refresh();
        }}
      >
        Guardar
      </button>
    </span>
  );
}

// La bolsa la puso el productor: esa salida o proceso no descuenta (o vuelve a descontar)
export function BotonBolsasProductor({ origen, id, valor, texto }: { origen: string; id: string; valor: boolean; texto: string }) {
  const router = useRouter();
  const [cargando, setCargando] = useState(false);
  return (
    <button
      type="button"
      disabled={cargando}
      className="text-xs text-gray-600 hover:text-brand-navy underline disabled:opacity-40 whitespace-nowrap"
      onClick={async () => {
        setCargando(true);
        const r = await marcarBolsasProductor(origen, id, valor);
        setCargando(false);
        if (!r.ok) window.alert(r.error);
        else router.refresh();
      }}
    >
      {cargando ? "…" : texto}
    </button>
  );
}
