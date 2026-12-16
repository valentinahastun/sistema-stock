import { createClient } from "@/lib/supabase/server";
import { type Camion, faltantesCamion, fmtTn, horaAR, tnCamion } from "@/lib/controlCarga";

// En la ficha de la operación: el control de carga hecho en planta (calidad general,
// camiones con sus fotos y si llevaron plástico).
export default async function ResumenControlCarga({ clave }: { clave: string }) {
  const sb = createClient();
  const { data: cargas, error } = await sb
    .from("cargas")
    .select("id, cv, estado, comenzada_at, terminada_at, calidad_id, muestra_testigo, tn_objetivo, carga_camiones(*)")
    .eq("op_clave", clave)
    .order("comenzada_at", { ascending: false });
  if (error || !cargas?.length) return null;

  return (
    <div className="mt-4 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">🚛 Control de carga</h3>
      {cargas.map((c: any) => {
        const cam = ((c.carga_camiones ?? []) as Camion[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
        const tn = cam.reduce((a, x) => a + tnCamion(x), 0);
        return (
          <div key={c.id} className="mb-3 last:mb-0">
            <p className="text-xs text-slate-600">
              {c.estado === "en_curso" ? "🟢 En curso" : c.estado === "para_revisar" ? "🟡 Para revisar" : "✅ Terminada"} · comenzó {horaAR(c.comenzada_at)}
              {c.terminada_at ? ` · terminó ${horaAR(c.terminada_at)}` : ""} · {cam.length} {cam.length === 1 ? "camión" : "camiones"} ·{" "}
              {fmtTn(tn)}
              {c.tn_objetivo ? ` de ${fmtTn(Number(c.tn_objetivo))}` : ""} tn · calidad general {c.calidad_id ? "✅" : "falta"} · muestra testigo{" "}
              {c.muestra_testigo == null ? "—" : c.muestra_testigo ? "sí" : "no"}
            </p>
            <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {cam.map((x) => (
                <li key={x.id} className="flex gap-2 rounded-lg bg-white p-2 ring-1 ring-slate-100">
                  {[x.foto_vacio, x.foto_cargado].filter(Boolean).map((u, i) => (
                    <a key={i} href={u!} target="_blank" rel="noreferrer" title={i ? "Cargado" : "Vacío"}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u!} alt={i ? "Camión cargado" : "Camión vacío"} className="h-14 w-14 rounded object-cover" />
                    </a>
                  ))}
                  <div className="min-w-0 text-xs">
                    <div className="font-semibold text-slate-800">{x.patente}</div>
                    <div className="text-slate-500">
                      {x.plastico ? "Con plástico" : "Sin plástico"}
                      {x.bolsas ? ` · ${x.bolsas} bolsas · ${fmtTn(tnCamion(x))} tn` : ""}
                    </div>
                    {faltantesCamion(x).length > 0 && <div className="text-amber-700">Falta {faltantesCamion(x).join(", ")}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
