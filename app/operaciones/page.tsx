import { createClient } from "@/lib/supabase/server";
import { getUsuario } from "@/lib/usuario";
import SinAcceso from "@/components/SinAcceso";
import FiltroResponsable from "@/components/FiltroResponsable";
import { type Alerta, type Operacion, fecha } from "@/lib/pasos";
import VistaInicio, { type Evento } from "@/components/VistaInicio";
import { HORA_AVISO_NO_COMENZO } from "@/lib/controlCarga";

export const dynamic = "force-dynamic";

// Inicio: lo que hay que hacer hoy y lo que viene en los próximos días.
export default async function Inicio({ searchParams }: { searchParams: { resp?: string } }) {
  const u = await getUsuario();
  if (!u) return null;
  if (!u.acceso) return <SinAcceso email={u.email} />;

  const resp = searchParams.resp ?? u.acceso.responsable ?? "todas";
  const supabase = createClient();
  const hoy = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const en7 = new Date(Date.now() - 3 * 3600 * 1000 + 7 * 864e5).toISOString().slice(0, 10);

  const [{ data: alertasData, error }, { data: cargasData }] = await Promise.all([
    supabase.rpc("op_alertas"),
    supabase
      .from("op_operaciones")
      .select("*")
      .eq("activa", true)
      .or(
        `and(fecha_carga_planta.gte.${hoy},fecha_carga_planta.lte.${en7}),and(fecha_consolidado.gte.${hoy},fecha_consolidado.lte.${en7}),and(corte_documental.gte.${hoy},corte_documental.lte.${en7})`
      ),
  ]);

  const filtrar = <T extends { responsable: string | null }>(l: T[]) =>
    resp === "todas" ? l : l.filter((x) => x.responsable === resp);

  const alertas = filtrar((alertasData ?? []) as Alerta[]);

  // Estado del control de carga de cada operación (si la tabla todavía no existe, no se muestra)
  const ops = filtrar((cargasData ?? []) as Operacion[]);
  const { data: controles } = await supabase
    .from("cargas")
    .select("op_clave, estado, comenzada_at, terminada_at, tn_objetivo, carga_camiones(bolsas, kg_bolsa)")
    .in("op_clave", ops.map((o) => o.clave).length ? ops.map((o) => o.clave) : ["-"])
    .order("comenzada_at", { ascending: false });
  const control = new Map<string, NonNullable<Evento["control"]>>();
  (controles ?? []).forEach((c: any) => {
    if (control.has(c.op_clave)) return;
    const cam = c.carga_camiones ?? [];
    control.set(c.op_clave, {
      estado: c.estado,
      camiones: cam.length,
      tn: cam.reduce((a: number, x: any) => a + ((x.bolsas ?? 0) * (x.kg_bolsa ?? 0)) / 1000, 0),
    });
  });
  const horaAR = new Date(Date.now() - 3 * 3600 * 1000).getUTCHours();

  const eventos: Evento[] = [];
  ops.forEach((op) => {
    const dentro = (d: string | null) => d && d >= hoy && d <= en7;
    if (dentro(op.fecha_carga_planta))
      eventos.push({
        dia: op.fecha_carga_planta!,
        tipo: "carga",
        op,
        control: control.get(op.clave) ?? null,
        noComenzo: op.fecha_carga_planta === hoy && horaAR >= HORA_AVISO_NO_COMENZO && !control.has(op.clave),
      });
    if (dentro(op.fecha_consolidado)) eventos.push({ dia: op.fecha_consolidado!, tipo: "consolidado", op });
    if (dentro(op.corte_documental)) eventos.push({ dia: op.corte_documental!, tipo: "corte", op });
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Inicio</h1>
          <p className="text-sm text-slate-500">Hoy {fecha(hoy, true)}</p>
        </div>
        <FiltroResponsable base="/operaciones" actual={resp} />
      </div>
      {error && <p className="text-sm text-red-600">No se pudieron calcular las alertas: {error.message}</p>}
      <VistaInicio alertas={alertas} eventos={eventos} hoy={hoy} />
    </div>
  );
}
