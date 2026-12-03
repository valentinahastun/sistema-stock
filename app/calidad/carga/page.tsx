import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import ListaCargas, { type CargaEnCurso } from "@/components/ListaCargas";
import type { Programada } from "@/lib/controlCarga";

export const dynamic = "force-dynamic";

// Control de carga: lo que se carga hoy y los próximos días (según la fecha de carga en
// planta de las operaciones) y las cargas en curso.
export default async function ControlCargaPage() {
  const perfil = await getPerfilActual();
  if (!perfil || (perfil.rol !== "admin" && perfil.rol !== "calidad")) {
    return <p className="text-gray-600">Tu usuario no tiene permiso para el control de carga.</p>;
  }
  const sb = createClient();
  const hoy = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

  const [{ data: prog, error }, { data: enCurso }, { data: plantas }] = await Promise.all([
    sb.rpc("cargas_programadas"),
    sb
      .from("cargas")
      .select("id, cv, op_clave, planta_id, tn_objetivo, comenzada_at, carga_camiones(bolsas, kg_bolsa)")
      .eq("estado", "en_curso")
      .order("comenzada_at", { ascending: false }),
    sb.from("plantas").select("id, nombre"),
  ]);

  if (error) {
    return (
      <p className="text-sm text-red-600">
        Falta activar el control de carga en la base (SQL 0041): {error.message}
      </p>
    );
  }

  const nombrePlanta = new Map((plantas ?? []).map((p: any) => [p.id, p.nombre as string]));
  const curso: CargaEnCurso[] = (enCurso ?? []).map((c: any) => ({
    id: c.id,
    cv: c.cv,
    op_clave: c.op_clave,
    planta: c.planta_id ? nombrePlanta.get(c.planta_id) ?? null : null,
    tn_objetivo: c.tn_objetivo,
    comenzada_at: c.comenzada_at,
    camiones: (c.carga_camiones ?? []).length,
    tn: (c.carga_camiones ?? []).reduce((a: number, x: any) => a + ((x.bolsas ?? 0) * (x.kg_bolsa ?? 0)) / 1000, 0),
  }));

  return (
    <div className="max-w-2xl">
      <Link href="/calidad" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Calidad
      </Link>
      <h1 className="text-xl font-semibold mt-2 mb-1 text-brand-navy">Control de carga</h1>
      <p className="text-sm text-gray-500 mb-4">
        Tocá <b>Comenzar carga</b> cuando arranca la carga de un CV. Después: calidad general y, por cada camión, foto vacío,
        plástico, calada y foto cargado.
      </p>
      <ListaCargas programadas={(prog ?? []) as Programada[]} enCurso={curso} hoy={hoy} />
    </div>
  );
}
