import { createClient } from "@/lib/supabase/server";

// De dónde sale la mercadería de un CV según el stock: planta, producto y productor de los
// lotes con ese CV que todavía tienen stock (los más grandes primero).
export type Origen = {
  planta_id: string;
  planta: string;
  producto_id: string;
  producto: string;
  productor_id: string | null;
  productor: string | null;
  tn: number;
};

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();

// Por la función carga_origenes (SQL 0043): la pueden usar calidad y el rol carga, que no leen
// lotes. Si la base todavía no la tiene, null y se sigue como antes.
async function porFuncion(cvs: string[] | null, productos: string[] | null): Promise<(Origen & { cv: string | null })[] | null> {
  const { data, error } = await createClient().rpc("carga_origenes", { p_cvs: cvs ?? [], p_productos: productos });
  if (error) return null;
  return (data ?? []).map((o: any) => ({ ...o, tn: Number(o.tn) }));
}

export async function origenesPorCv(cvs: string[]): Promise<Map<string, Origen[]>> {
  const res = new Map<string, Origen[]>();
  const lista = Array.from(new Set(cvs.filter(Boolean)));
  if (!lista.length) return res;
  const rpc = await porFuncion(lista, null);
  if (rpc) {
    rpc.forEach(({ cv, ...o }) => {
      if (!cv) return;
      res.set(cv, [...(res.get(cv) ?? []), o]);
    });
    res.forEach((arr) => arr.sort((a, b) => b.tn - a.tn));
    return res;
  }
  const sb = createClient();
  const { data: lotes } = await sb
    .from("lotes")
    .select("id, cv, planta_id, producto_id, productor_id, plantas(nombre), productos(nombre), productores(nombre)")
    .in("cv", lista);
  const ids = (lotes ?? []).map((l: any) => l.id);
  if (!ids.length) return res;
  const { data: stock } = await sb.from("stock_lotes").select("lote_id, stock_actual_tn").in("lote_id", ids).gt("stock_actual_tn", 0.0005);
  const tnDe = new Map((stock ?? []).map((s: any) => [s.lote_id as string, Number(s.stock_actual_tn)]));
  const uno = (x: any) => (Array.isArray(x) ? x[0] : x)?.nombre ?? null;

  (lotes ?? []).forEach((l: any) => {
    const tn = tnDe.get(l.id);
    if (!tn) return;
    const arr = res.get(l.cv) ?? [];
    // Se agrupa por planta + producto + productor
    const k = arr.find((o) => o.planta_id === l.planta_id && o.producto_id === l.producto_id && o.productor_id === l.productor_id);
    if (k) k.tn += tn;
    else
      arr.push({
        planta_id: l.planta_id,
        planta: uno(l.plantas) ?? "",
        producto_id: l.producto_id,
        producto: uno(l.productos) ?? "",
        productor_id: l.productor_id ?? null,
        productor: uno(l.productores),
        tn,
      });
    res.set(l.cv, arr);
  });
  res.forEach((arr) => arr.sort((a, b) => b.tn - a.tn));
  return res;
}

// Para comenzar la carga: si el stock del CV está en varias plantas, se elige la de
// "dónde se carga"; después producto y productor si son únicos en esa planta.
export function elegirOrigen(origenes: Origen[], lugar: string | null | undefined) {
  let candidatos = origenes;
  const plantas = Array.from(new Set(origenes.map((o) => o.planta_id)));
  if (plantas.length > 1 && lugar) {
    const l = sinTildes(lugar);
    const enLugar = origenes.filter((o) => l.includes(sinTildes(o.planta)) || sinTildes(o.planta).includes(l));
    if (enLugar.length) candidatos = enLugar;
  }
  const unico = <K extends "planta_id" | "producto_id" | "productor_id">(k: K) => {
    const vs = Array.from(new Set(candidatos.map((o) => o[k]).filter(Boolean)));
    return vs.length === 1 ? (vs[0] as string) : null;
  };
  return { planta_id: unico("planta_id"), producto_id: unico("producto_id"), productor_id: unico("productor_id") };
}

// Productos del catálogo que corresponden al producto de la operación ("Poroto Dark" ->
// "Dark Red Kidney", "Poroto Negro" -> "Negro"…): se comparan las palabras importantes.
const VACIAS = new Set(["POROTO", "POROTOS", "GRANO", "GRANOS", "DE", "DEL", "LA", "EL", "TIPO"]);
const palabras = (s: string) => sinTildes(s).split(/[^A-Z0-9]+/).filter((w) => w.length > 1 && !VACIAS.has(w));
export function productosParecidos(opProducto: string | null | undefined, productos: { id: string; nombre: string }[]) {
  if (!opProducto) return [];
  const p = palabras(opProducto);
  if (!p.length) return [];
  const exactos = productos.filter((x) => sinTildes(x.nombre) === sinTildes(opProducto));
  if (exactos.length) return exactos.map((x) => x.id);
  const tiene = (x: { nombre: string }, w: string) => palabras(x.nombre).some((v) => v.startsWith(w) || w.startsWith(v));
  const todas = productos.filter((x) => p.every((w) => tiene(x, w)));
  // "Poroto Mung G2" -> si ninguno tiene todas las palabras, alcanza con la principal ("MUNG")
  return (todas.length ? todas : productos.filter((x) => tiene(x, p[0]))).map((x) => x.id);
}

// Si el CV no tiene stock asignado: el stock libre (sin CV) de ese producto, por planta y productor
export async function stockLibreDeProducto(productoIds: string[]): Promise<Origen[]> {
  if (!productoIds.length) return [];
  const rpc = await porFuncion(null, productoIds);
  if (rpc) return rpc.filter((o) => !o.cv).map(({ cv: _cv, ...o }) => o).sort((a, b) => b.tn - a.tn);
  const sb = createClient();
  const { data: lotes } = await sb
    .from("lotes")
    .select("id, planta_id, producto_id, productor_id, plantas(nombre), productos(nombre), productores(nombre)")
    .in("producto_id", productoIds)
    .is("cv", null);
  const ids = (lotes ?? []).map((l: any) => l.id);
  if (!ids.length) return [];
  const { data: stock } = await sb.from("stock_lotes").select("lote_id, stock_actual_tn").in("lote_id", ids).gt("stock_actual_tn", 0.0005);
  const tnDe = new Map((stock ?? []).map((x: any) => [x.lote_id as string, Number(x.stock_actual_tn)]));
  const uno = (x: any) => (Array.isArray(x) ? x[0] : x)?.nombre ?? null;
  const arr: Origen[] = [];
  (lotes ?? []).forEach((l: any) => {
    const tn = tnDe.get(l.id);
    if (!tn) return;
    const k = arr.find((o) => o.planta_id === l.planta_id && o.producto_id === l.producto_id && o.productor_id === l.productor_id);
    if (k) k.tn += tn;
    else
      arr.push({
        planta_id: l.planta_id,
        planta: uno(l.plantas) ?? "",
        producto_id: l.producto_id,
        producto: uno(l.productos) ?? "",
        productor_id: l.productor_id ?? null,
        productor: uno(l.productores),
        tn,
      });
  });
  return arr.sort((a, b) => b.tn - a.tn);
}
