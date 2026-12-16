"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import { normalizarCv } from "@/lib/cv";
import { patenteNormal } from "@/lib/controlCarga";
import { elegirOrigen, origenesPorCv, productosParecidos, stockLibreDeProducto } from "@/lib/origenCarga";

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function habilitado() {
  const p = await getPerfilActual();
  if (!p || (p.rol !== "admin" && p.rol !== "calidad" && p.rol !== "carga")) throw new Error("Tu usuario no puede cargar el control de carga.");
  return p;
}

// Terminar, volver a abrir: solo la gente de Argreen (el rol carga avisa que terminó)
async function deArgreen() {
  const p = await habilitado();
  if (p.rol === "carga") throw new Error("La carga la cierra alguien de Argreen. Tocá «Avisar que terminé».");
  return p;
}

function refrescar(id?: string) {
  revalidatePath("/calidad/carga");
  if (id) revalidatePath(`/calidad/carga/${id}`);
  revalidatePath("/operaciones");
}

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

// Comienza la carga de un CV. Planta, producto y productor salen del stock del CV (si son
// únicos), o de "dónde se carga" y el producto de la operación.
export async function comenzarCarga(datos: {
  op_clave: string | null;
  cv: string;
  lugar?: string | null;
  producto?: string | null;
  tn?: number | null;
}): Promise<Resultado<{ id: string }>> {
  try {
    await habilitado();
    const cv = normalizarCv(datos.cv);
    if (!cv) return { ok: false, error: "Poné el CV." };
    const sb = createClient();

    const { data: ya } = await sb.from("cargas").select("id").eq("cv", cv).in("estado", ["en_curso", "para_revisar"]).maybeSingle();
    if (ya) return { ok: true, id: ya.id };

    const [origenes, { data: plantas }, { data: productos }] = await Promise.all([
      origenesPorCv([cv]),
      sb.from("plantas").select("id, nombre"),
      sb.from("productos").select("id, nombre"),
    ]);
    // Primero el stock del CV (planta, mercadería y productor); si no hay, "dónde se carga"
    // y el producto de la operación
    const parecidos = productosParecidos(datos.producto, (productos ?? []) as { id: string; nombre: string }[]);
    let delCv = origenes.get(cv) ?? [];
    // Sin stock con el CV: el stock libre de ese producto (si está en una sola planta, o en la de "dónde se carga")
    if (!delCv.length) delCv = await stockLibreDeProducto(parecidos);
    const elegido = elegirOrigen(delCv, datos.lugar);
    let planta_id = elegido.planta_id;
    if (!planta_id && datos.lugar) {
      const l = sinTildes(datos.lugar);
      planta_id = (plantas ?? []).find((p: any) => l.includes(sinTildes(p.nombre)) || sinTildes(p.nombre).includes(l))?.id ?? null;
    }
    let producto_id = elegido.producto_id;
    if (!producto_id && parecidos.length === 1) producto_id = parecidos[0];

    const { data, error } = await sb
      .from("cargas")
      .insert({
        op_clave: datos.op_clave,
        cv,
        planta_id,
        producto_id,
        productor_id: elegido.productor_id,
        tn_objetivo: datos.tn ?? null,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    refrescar(data.id);
    return { ok: true, id: data.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function guardarDatosCarga(
  id: string,
  cambios: {
    muestra_testigo?: boolean | null;
    observaciones?: string | null;
    planta_id?: string | null;
    producto_id?: string | null;
    productor_id?: string | null;
  }
): Promise<Resultado> {
  try {
    await habilitado();
    const { error } = await createClient().from("cargas").update(cambios).eq("id", id);
    if (error) return { ok: false, error: error.message };
    refrescar(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Camión nuevo: patente, foto vacío (ya subida desde el celular) y si lleva plástico
export async function agregarCamion(
  cargaId: string,
  datos: { patente: string; foto_vacio: string; plastico: boolean }
): Promise<Resultado<{ id: string }>> {
  try {
    await habilitado();
    const patente = patenteNormal(datos.patente);
    if (!patente) return { ok: false, error: "Falta la patente." };
    if (!datos.foto_vacio) return { ok: false, error: "Falta la foto del camión vacío." };
    const sb = createClient();
    const { data: c } = await sb.from("cargas").select("estado").eq("id", cargaId).single();
    if (!c || c.estado === "terminada") return { ok: false, error: "Esta carga ya está terminada." };
    const { data, error } = await sb
      .from("carga_camiones")
      .insert({ carga_id: cargaId, patente, foto_vacio: datos.foto_vacio, plastico: datos.plastico })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    refrescar(cargaId);
    return { ok: true, id: data.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function guardarCamion(
  cargaId: string,
  camionId: string,
  cambios: {
    patente?: string;
    plastico?: boolean;
    foto_vacio?: string;
    foto_cargado?: string | null;
    bolsas?: number | null;
    kg_bolsa?: number | null;
    tipo_bolsa?: string | null;
    observaciones?: string | null;
  }
): Promise<Resultado> {
  try {
    await habilitado();
    const c = { ...cambios };
    if (c.patente !== undefined) c.patente = patenteNormal(c.patente);
    if (c.bolsas != null && (!Number.isInteger(c.bolsas) || c.bolsas < 0)) return { ok: false, error: "La cantidad de bolsas tiene que ser un número entero." };
    const { error } = await createClient().from("carga_camiones").update(c).eq("id", camionId).eq("carga_id", cargaId);
    if (error) return { ok: false, error: error.message };
    refrescar(cargaId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function borrarCamion(cargaId: string, camionId: string): Promise<Resultado> {
  try {
    await habilitado();
    const { error } = await createClient().from("carga_camiones").delete().eq("id", camionId).eq("carga_id", cargaId);
    if (error) return { ok: false, error: error.message };
    refrescar(cargaId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Rol carga: avisa que terminó. Queda "para revisar" hasta que alguien de Argreen la termina.
export async function avisarTermine(id: string): Promise<Resultado> {
  try {
    await habilitado();
    const { data, error } = await createClient()
      .from("cargas")
      .update({ estado: "para_revisar" })
      .eq("id", id)
      .eq("estado", "en_curso")
      .select("id");
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: "Esta carga ya no está en curso." };
    refrescar(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function terminarCarga(id: string): Promise<Resultado> {
  try {
    await deArgreen();
    const { error } = await createClient().rpc("carga_terminar", { p_id: id });
    if (error) return { ok: false, error: error.message };
    refrescar(id);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Borrar una carga entera (por ejemplo, una de prueba). Solo administrador. Se borran
// también sus camiones y las calidades cargadas desde esa carga.
export async function borrarCarga(id: string): Promise<Resultado> {
  try {
    const p = await habilitado();
    if (p.rol !== "admin") return { ok: false, error: "Solo el administrador puede borrar una carga." };
    const sb = createClient();
    const [{ data: c }, { data: cams }] = await Promise.all([
      sb.from("cargas").select("calidad_id").eq("id", id).single(),
      sb.from("carga_camiones").select("calidad_id").eq("carga_id", id),
    ]);
    const calidades = [c?.calidad_id, ...(cams ?? []).map((x: any) => x.calidad_id)].filter(Boolean) as string[];
    const { error } = await sb.from("cargas").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    if (calidades.length) await sb.from("registros_calidad").delete().in("id", calidades);
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Por si se terminó sin querer: vuelve a "en curso" (no destilda el paso de la operación)
export async function reabrirCarga(id: string): Promise<Resultado> {
  try {
    await deArgreen();
    const { error } = await createClient().from("cargas").update({ estado: "en_curso", terminada_at: null, terminada_por: null }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    refrescar(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
