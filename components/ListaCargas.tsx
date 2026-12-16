"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { comenzarCarga } from "@/app/calidad/carga/actions";
import { type Programada, cvDeProgramada, horaAR, fmtTn } from "@/lib/controlCarga";

export type CargaEnCurso = {
  id: string;
  cv: string;
  op_clave: string | null;
  paraRevisar?: boolean;
  planta: string | null;
  tn_objetivo: number | null;
  comenzada_at: string;
  camiones: number;
  tn: number;
};

const fechaCorta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export type StockCv = { planta: string; producto: string; productor: string | null; tn: number };

export default function ListaCargas({
  programadas,
  enCurso,
  hoy,
  stockPorCv = {},
}: {
  programadas: Programada[];
  enCurso: CargaEnCurso[];
  hoy: string;
  stockPorCv?: Record<string, StockCv[]>;
}) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [cvLibre, setCvLibre] = useState("");

  function comenzar(p: { op_clave: string | null; cv: string; lugar?: string | null; producto?: string | null; tn?: number | null }) {
    setError(null);
    start(async () => {
      const r = await comenzarCarga(p);
      if (!r.ok) setError(r.error);
      else router.push(`/calidad/carga/${r.id}`);
    });
  }

  const pendientes = programadas.filter((p) => p.estado !== "en_curso" && p.estado !== "para_revisar" && p.estado !== "terminada");
  const deHoy = pendientes.filter((p) => p.fecha_carga_planta === hoy && !p.camiones_hecho);
  const proximas = pendientes.filter((p) => p.fecha_carga_planta > hoy && !p.camiones_hecho);
  const atrasadas = pendientes.filter((p) => p.fecha_carga_planta < hoy && !p.camiones_hecho);
  const terminadas = programadas.filter((p) => p.estado === "terminada");

  const Tarjeta = ({ p, destacar }: { p: Programada; destacar?: boolean }) => (
    <li className={"rounded-xl border p-3 " + (destacar ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-brand-navy">{cvDeProgramada(p)}</div>
          <div className="text-sm text-slate-600">
            {[p.producto, p.tn ? `${fmtTn(Number(p.tn))} tn` : null, p.lugar_carga].filter(Boolean).join(" · ")}
          </div>
          <div className="text-xs text-slate-500">
            {[p.cliente, `carga ${fechaCorta(p.fecha_carga_planta)}`].filter(Boolean).join(" · ")}
          </div>
          {(stockPorCv[cvDeProgramada(p)] ?? []).length > 0 ? (
            <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
              {stockPorCv[cvDeProgramada(p)].slice(0, 4).map((o, i) => (
                <li key={i}>
                  📦 {o.planta} · {o.producto}
                  {o.productor ? ` · ${o.productor}` : ""} · {fmtTn(o.tn)} tn
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-1 text-xs text-amber-700">Sin stock asignado a este CV todavía</div>
          )}
        </div>
        <button
          type="button"
          disabled={pend}
          onClick={() =>
            comenzar({ op_clave: p.clave, cv: cvDeProgramada(p), lugar: p.lugar_carga, producto: p.producto, tn: p.tn ? Number(p.tn) : null })
          }
          className="shrink-0 rounded-lg bg-brand-green px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          🚛 Comenzar carga
        </button>
      </div>
    </li>
  );

  return (
    <div className="space-y-6">
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {enCurso.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-slate-600">En curso</h2>
          <ul className="space-y-2">
            {enCurso.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/calidad/carga/${c.id}`}
                  className={"block rounded-xl border p-3 " + (c.paraRevisar ? "border-amber-300 bg-amber-50" : "border-sky-300 bg-sky-50")}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-brand-navy">
                        {c.paraRevisar ? "🟡" : "🟢"} {c.cv}
                        {c.paraRevisar && <span className="ml-2 text-xs font-normal text-amber-800">terminó en planta · para revisar</span>}
                      </div>
                      <div className="text-sm text-slate-600">
                        {c.camiones} {c.camiones === 1 ? "camión" : "camiones"} · {fmtTn(c.tn)}
                        {c.tn_objetivo ? ` de ${fmtTn(Number(c.tn_objetivo))}` : ""} tn{c.planta ? ` · ${c.planta}` : ""}
                      </div>
                      <div className="text-xs text-slate-500">Comenzó {horaAR(c.comenzada_at)}</div>
                    </div>
                    <span className="text-sm font-semibold text-sky-700">Seguir →</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-600">Para cargar hoy</h2>
        {deHoy.length ? (
          <ul className="space-y-2">{deHoy.map((p) => <Tarjeta key={p.clave} p={p} destacar />)}</ul>
        ) : (
          <p className="text-sm text-slate-500">No hay cargas programadas para hoy.</p>
        )}
      </section>

      {atrasadas.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-amber-700">Programadas para días anteriores (sin cargar)</h2>
          <ul className="space-y-2">{atrasadas.map((p) => <Tarjeta key={p.clave} p={p} />)}</ul>
        </section>
      )}

      {proximas.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-slate-600">Próximos días</h2>
          <ul className="space-y-2">{proximas.map((p) => <Tarjeta key={p.clave} p={p} />)}</ul>
        </section>
      )}

      <section className="rounded-xl border border-dashed border-slate-300 p-3">
        <h2 className="mb-2 text-sm font-semibold text-slate-600">¿Se carga otro CV que no está en la lista?</h2>
        <div className="flex gap-2">
          <input
            value={cvLibre}
            onChange={(e) => setCvLibre(e.target.value)}
            placeholder="Ej.: 26-140"
            inputMode="text"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2"
          />
          <button
            type="button"
            disabled={pend || !cvLibre.trim()}
            onClick={() => {
              const n = cvLibre.trim().replace(/^cv\s*/i, "").toUpperCase();
              const op = programadas.find((p) => cvDeProgramada(p) === cvDeProgramada({ cv: n, lote: null }));
              comenzar({ op_clave: op?.clave ?? null, cv: n, lugar: op?.lugar_carga, producto: op?.producto, tn: op?.tn ? Number(op.tn) : null });
            }}
            className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Comenzar
          </button>
        </div>
      </section>

      {terminadas.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-slate-600">Terminadas esta semana</h2>
          <ul className="space-y-1">
            {terminadas.map((p) => (
              <li key={p.clave}>
                <Link href={`/calidad/carga/${p.carga_id}`} className="block rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-slate-100">
                  ✅ {cvDeProgramada(p)} · terminó {horaAR(p.terminada_at)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
