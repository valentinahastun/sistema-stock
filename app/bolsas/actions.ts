"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";

type Resultado = { ok: true } | { ok: false; error: string };
const TIPOS = ["lisa_25", "lisa_50", "bigbag", "bigbag_1000", "argreen_25"] as const;
type Cantidades = Record<(typeof TIPOS)[number], number>;

async function admin() {
  const perfil = await getPerfilActual();
  if (!perfil || perfil.rol !== "admin") throw new Error("Solo el usuario administrador puede cargar bolsas.");
}

function refrescar() {
  ["/bolsas", "/stock", "/egresos"].forEach((p) => revalidatePath(p));
}

function cantidades(fd: FormData, conSigno = false): Cantidades {
  const c = {} as Cantidades;
  TIPOS.forEach((t) => {
    const n = Math.round(Number(String(fd.get(t) ?? "").replace(/\./g, "").replace(",", ".")) || 0);
    c[t] = conSigno ? n : Math.max(n, 0);
  });
  return c;
}
// "cv 26-123" / "26-123" -> "26-123"
function normalizarCv(t: string): string | null {
  const s = t.toUpperCase().replace(/^\s*C\.?\s*V\.?\s*/, "").replace(/\s+/g, "").trim();
  return s || null;
}
const vacio = (c: Cantidades) => TIPOS.every((t) => !c[t]);

// Ingreso por remito o ajuste (stock inicial / recuento). El archivo del remito
// (foto o PDF) se guarda junto con el movimiento.
export async function registrarBolsas(fd: FormData): Promise<Resultado> {
  try {
    await admin();
    const supabase = createClient();
    const tipo = String(fd.get("tipo")) === "ajuste" ? "ajuste" : "ingreso";
    const planta_id = String(fd.get("planta_id") || "");
    const fecha = String(fd.get("fecha") || "");
    if (!planta_id) return { ok: false, error: "Elegí la planta." };
    if (!fecha) return { ok: false, error: "Falta la fecha." };
    const c = cantidades(fd, tipo === "ajuste");
    if (vacio(c)) return { ok: false, error: "Cargá al menos una cantidad." };

    // El archivo del remito lo sube el navegador directo al almacenamiento (fotos grandes)
    const archivo_url = String(fd.get("archivo_url") || "") || null;

    const { error } = await supabase.from("bolsas_movimientos").insert({
      tipo,
      planta_id,
      fecha,
      ...c,
      proveedor: String(fd.get("proveedor") || "").trim() || null,
      cv: normalizarCv(String(fd.get("cv") || "")),
      remito: String(fd.get("remito") || "").trim() || null,
      observaciones: String(fd.get("observaciones") || "").trim() || null,
      archivo_url,
    });
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Traslado de bolsas entre plantas: sale de una y entra en la otra
export async function trasladarBolsas(fd: FormData): Promise<Resultado> {
  try {
    await admin();
    const supabase = createClient();
    const origen = String(fd.get("origen") || "");
    const destino = String(fd.get("destino") || "");
    const fecha = String(fd.get("fecha") || "");
    if (!origen || !destino) return { ok: false, error: "Elegí las dos plantas." };
    if (origen === destino) return { ok: false, error: "La planta de destino es la misma." };
    if (!fecha) return { ok: false, error: "Falta la fecha." };
    const c = cantidades(fd);
    if (vacio(c)) return { ok: false, error: "Cargá al menos una cantidad." };

    const { data: stock } = await supabase.from("bolsas_stock").select("*").eq("planta_id", origen).maybeSingle();
    const faltan = TIPOS.filter((t) => c[t] > Number(stock?.[t] ?? 0));
    if (faltan.length) {
      const nombres: Record<string, string> = { lisa_25: "lisas de 25", lisa_50: "lisas de 50", bigbag: "big bags de 1250", bigbag_1000: "big bags de 1000", argreen_25: "Argreen de 25" };
      return {
        ok: false,
        error: `En la planta de origen no alcanzan las ${faltan.map((t) => `${nombres[t]} (hay ${stock?.[t] ?? 0})`).join(", ")}. Si el stock está mal, cargá primero un ajuste.`,
      };
    }
    const traslado_id = crypto.randomUUID();
    const obs = String(fd.get("observaciones") || "").trim() || null;
    const { error } = await supabase.from("bolsas_movimientos").insert([
      { tipo: "traslado_salida", planta_id: origen, fecha, ...c, traslado_id, observaciones: obs },
      { tipo: "traslado_entrada", planta_id: destino, fecha, ...c, traslado_id, observaciones: obs },
    ]);
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Borra un movimiento de bolsas (un traslado se borra entero)
export async function eliminarBolsas(id: string): Promise<Resultado> {
  try {
    await admin();
    const supabase = createClient();
    const { data: m } = await supabase.from("bolsas_movimientos").select("traslado_id").eq("id", id).maybeSingle();
    const q = supabase.from("bolsas_movimientos").delete();
    const { error } = m?.traslado_id ? await q.eq("traslado_id", m.traslado_id) : await q.eq("id", id);
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Bolsas de una salida (CP) que vino sin el número de bolsas
export async function cargarBolsasEgreso(
  movimientoId: string,
  datos: { b25: string; b50: string; bb: string; tipo25: "lisa" | "argreen" }
): Promise<Resultado> {
  try {
    await admin();
    const n = (s: string) => (s.trim() === "" ? null : Math.max(Math.round(Number(s.replace(/\./g, "").replace(",", "."))), 0));
    const upd = { bolsas_25: n(datos.b25), bolsas_50: n(datos.b50), big_bags: n(datos.bb), bolsa25_tipo: datos.tipo25 };
    if (!upd.bolsas_25 && !upd.bolsas_50 && !upd.big_bags) return { ok: false, error: "Cargá al menos una cantidad." };
    const { error } = await createClient().from("movimientos_stock").update(upd).eq("id", movimientoId).eq("tipo", "egreso");
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Desde qué fecha se cuentan los usos (cuando se cargó el stock inicial)
export async function cambiarInicioBolsas(fecha: string): Promise<Resultado> {
  try {
    await admin();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, error: "Fecha inválida." };
    const { error } = await createClient().from("bolsas_config").update({ inicio: fecha }).eq("id", 1);
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Tipo de bolsa de 25 kg de una operación (columna TYPE BAGS de VENTAS), para
// proponerlo al cargar la salida. Devuelve null si no se sabe.
export async function tipoBolsaDeCv(cv: string | null): Promise<"lisa" | "argreen" | null> {
  const m = (cv ?? "").toUpperCase().match(/(\d{2})-(\d{3})/);
  if (!m) return null;
  const { data } = await createClient()
    .from("op_operaciones")
    .select("tipo_bolsas")
    .ilike("cv", `%${m[1]}-${m[2]}%`)
    .not("tipo_bolsas", "is", null)
    .limit(1);
  const t = data?.[0]?.tipo_bolsas as string | undefined;
  if (!t) return null;
  return /argreen|marca|impres|logo/i.test(t) ? "argreen" : "lisa";
}

// La bolsa la puso el productor (vino con la compra): esa salida o proceso no
// descuenta de nuestro stock de bolsas. Con valor=false vuelve a descontar.
export async function marcarBolsasProductor(origen: string, id: string, valor: boolean): Promise<Resultado> {
  try {
    await admin();
    const tabla = origen === "proceso" ? "procesos" : "movimientos_stock";
    const { error } = await createClient().from(tabla).update({ bolsas_productor: valor }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    refrescar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
