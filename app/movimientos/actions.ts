"use server";

import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import { registrarEliminacion } from "@/lib/eliminaciones";
import { revalidatePath } from "next/cache";

type Resultado = { ok: true } | { ok: false; error: string };

async function verificarAdmin() {
  const perfil = await getPerfilActual();
  if (!perfil || perfil.rol !== "admin") {
    throw new Error("Solo el usuario administrador puede cargar movimientos.");
  }
  return perfil;
}

// Alta de un lote nuevo + su movimiento de ingreso.
// Bolsas del formulario (vacío = null)
function bolsasDe(formData: FormData) {
  const n = (k: string) => {
    const v = Number(formData.get(k));
    return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  };
  return { bolsas_25: n("bolsas_25"), bolsas_50: n("bolsas_50"), big_bags: n("big_bags") };
}
// La CP (PDF o foto) que se subió al cargar el movimiento
function cpDe(formData: FormData) {
  const u = String(formData.get("cp_url") || "").trim();
  return u ? { cp_url: u } : {};
}

// Las de 25 kg de una salida: lisas o con marca Argreen (para el stock de bolsas)
function tipo25De(formData: FormData) {
  const t = String(formData.get("bolsa25_tipo") || "");
  return {
    ...(t === "argreen" || t === "lisa" ? { bolsa25_tipo: t } : {}),
    // la bolsa la puso el productor (vino con la compra): no sale de nuestro stock de bolsas
    ...(formData.get("bolsas_productor") ? { bolsas_productor: true } : {}),
  };
}

// CPE ya confirmada al cargar el egreso / directo: se guarda también el arribo
function arriboDe(formData: FormData) {
  const kg = (k: string) => {
    const v = Number(formData.get(k));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const descargado = kg("arribo_descargado_kg");
  if (!descargado) return null;
  const cargado = kg("arribo_cargado_kg");
  const fecha = ((formData.get("arribo_fecha") as string) || "").trim() || null;
  return {
    cantidad_descargada: Math.round(descargado) / 1000,
    cantidad_cargada_cp: cargado ? Math.round(cargado) / 1000 : null,
    arribo_fecha: fecha,
  };
}

export async function crearIngreso(formData: FormData): Promise<Resultado> {
  try {
    await verificarAdmin();
    const supabase = createClient();

    const planta_id = formData.get("planta_id") as string;
    const producto_id = formData.get("producto_id") as string;
    const productor_id = formData.get("productor_id") as string;
    const estado = formData.get("estado") as string;
    const numero_cp = (formData.get("numero_cp") as string) || null;
    const transportista = (formData.get("transportista") as string) || null;
    const chofer = (formData.get("chofer") as string) || null;
    const patente = (formData.get("patente") as string) || null;
    const controlo_carga = ((formData.get("controlo_carga") as string) || "").trim() || null;
    const fecha_ingreso = formData.get("fecha") as string;
    const cantidad = Number(formData.get("cantidad"));
    const observaciones = (formData.get("observaciones") as string) || null;
    const cvTexto = ((formData.get("cv") as string) || "").trim();
    const cv = cvTexto ? normalizarCv(cvTexto) : null;

    if (!planta_id || !producto_id || !productor_id || !cantidad) {
      return { ok: false, error: "Faltan datos obligatorios." };
    }
    if (cvTexto && !cv) {
      return { ok: false, error: `No entendí el CV "${cvTexto}". Escribilo como 26-124 o 26-115 A.` };
    }

    const { data: lote, error: errorLote } = await supabase
      .from("lotes")
      .insert({
        planta_id,
        producto_id,
        productor_id,
        estado,
        numero_cp,
        transportista,
        chofer,
        patente,
        fecha_ingreso,
        cantidad_ingresada: cantidad,
        cv,
        ...bolsasDe(formData),
      })
      .select("id")
      .single();

    if (errorLote || !lote) {
      return { ok: false, error: errorLote?.message ?? "No se pudo crear el lote." };
    }

    const filaIngreso: Record<string, unknown> = {
      lote_id: lote.id,
      tipo: "ingreso",
      cantidad,
      fecha: fecha_ingreso,
      observaciones,
      ...(controlo_carga ? { controlo_carga } : {}),
      ...cpDe(formData),
    };
    let { error: errorMov } = await supabase.from("movimientos_stock").insert(filaIngreso);
    // Si la base todavía no tiene la columna de la CP guardada, se guarda sin ella
    if (errorMov && /cp_url/.test(errorMov.message)) {
      const { cp_url: _c, ...sinCp } = filaIngreso;
      ({ error: errorMov } = await supabase.from("movimientos_stock").insert(sinCp));
    }

    if (errorMov) {
      return { ok: false, error: errorMov.message };
    }

    // Si esta CP es una compra de la solapa COMPRAS que ya estaba en stock,
    // la compra queda cubierta y no se cuenta dos veces.
    await supabase.rpc("conciliar_compras_cp", { p_productor: productor_id, p_producto: producto_id });

    revalidatePath("/");
    revalidatePath("/movimientos");
    revalidatePath("/stock");
    revalidatePath("/ingresos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Movimiento "directo": compra y venta que nunca pasa por el depósito
// propio. No toca ninguna planta ni resta/suma stock: solo queda
// registrado (producto, cantidad, CP, transporte) junto con
// titular/productor/destino tal como figuran en la CP, a modo de
// trazabilidad de por dónde pasó la mercadería.
export async function crearMovimientoDirecto(formData: FormData): Promise<Resultado> {
  try {
    await verificarAdmin();
    const supabase = createClient();

    const producto_id = formData.get("producto_id") as string;
    const numero_cp = (formData.get("numero_cp") as string) || null;
    const transportista = (formData.get("transportista") as string) || null;
    const chofer = (formData.get("chofer") as string) || null;
    const patente = (formData.get("patente") as string) || null;
    const controlo_carga = ((formData.get("controlo_carga") as string) || "").trim() || null;
    const titular = (formData.get("titular") as string) || null;
    const productor_texto = (formData.get("productor_texto") as string) || null;
    const destino = (formData.get("destino") as string) || null;
    const cantidad = Number(formData.get("cantidad"));
    const cantidadDescargadaRaw = formData.get("cantidad_descargada") as string;
    const cantidad_descargada = cantidadDescargadaRaw ? Number(cantidadDescargadaRaw) : null;
    const fecha = formData.get("fecha") as string;
    const observaciones = (formData.get("observaciones") as string) || null;

    if (!producto_id || !cantidad) {
      return { ok: false, error: "Faltan datos obligatorios." };
    }

    const { error } = await supabase.from("movimientos_stock").insert({
      tipo: "directo",
      producto_id,
      numero_cp,
      transportista,
      chofer,
      patente,
      titular,
      productor_texto,
      destino,
      cantidad,
      ...bolsasDe(formData),
      ...(() => {
        const a = arriboDe(formData);
        return a
          ? { ...a, cantidad_descargada: cantidad_descargada ?? a.cantidad_descargada }
          : { cantidad_descargada };
      })(),
      fecha,
      observaciones,
      ...(controlo_carga ? { controlo_carga } : {}),
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath("/");
    revalidatePath("/movimientos");
    revalidatePath("/directos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Egreso "general": no se elige un lote puntual, se elige planta +
// producto (y opcionalmente productor, solo a modo de registro) y se
// resta directo del stock general de esa planta/producto, sin tocar el
// stock de ningún lote en particular.
export async function crearEgreso(formData: FormData): Promise<Resultado> {
  try {
    await verificarAdmin();
    const supabase = createClient();

    const planta_id = formData.get("planta_id") as string;
    const producto_id = formData.get("producto_id") as string;
    const productor_id = (formData.get("productor_id") as string) || null;
    const numero_cp = (formData.get("numero_cp") as string) || null;
    const transportista = (formData.get("transportista") as string) || null;
    const chofer = (formData.get("chofer") as string) || null;
    const patente = (formData.get("patente") as string) || null;
    const controlo_carga = ((formData.get("controlo_carga") as string) || "").trim() || null;
    const destino = (formData.get("destino") as string) || null;
    const cantidad = Number(formData.get("cantidad"));
    const fecha = formData.get("fecha") as string;
    const observaciones = (formData.get("observaciones") as string) || null;
    const cvTexto = ((formData.get("cv") as string) || "").trim();
    const cv = cvTexto ? normalizarCv(cvTexto) : null;

    if (!planta_id || !producto_id || !cantidad) {
      return { ok: false, error: "Faltan datos obligatorios." };
    }
    if (cvTexto && !cv) {
      return { ok: false, error: `No entendí el CV "${cvTexto}". Escribilo como 26-124 o 26-115 A.` };
    }

    const { data: stockFila } = await supabase
      .from("stock_consolidado")
      .select("stock_disponible_tn")
      .eq("planta_id", planta_id)
      .eq("producto_id", producto_id)
      .maybeSingle();

    const disponible = Number(stockFila?.stock_disponible_tn ?? 0);
    // Diferencia de balanza: si la CP supera el stock por hasta 200 kg, se
    // carga igual descontando todo el stock (queda en 0) y se anota lo que
    // dice la CP. Si lo supera por más, no se deja cargar.
    let cantidadFinal = cantidad;
    let obsFinal = observaciones;
    const excesoKg = Math.round((cantidad - disponible) * 1000);
    if (excesoKg > 200) {
      return {
        ok: false,
        error: `No hay suficiente stock en esa planta/producto: hay ${disponible.toFixed(3)} tn y la CP supera el stock por ${excesoKg} kg (se aceptan hasta 200 kg de diferencia de balanza).`,
      };
    }
    // Para menos: si sin CV la salida deja hasta 200 kg en la planta, sale todo
    const restoKg = Math.round((disponible - cantidad) * 1000);
    if (!cv && restoKg > 0 && restoKg <= 200) {
      cantidadFinal = Math.round(disponible * 1000) / 1000;
      const nota = `Según la CP salieron ${cantidad.toFixed(3)} tn: quedaban ${restoKg} kg de diferencia de balanza, se descontó todo el stock (${cantidadFinal.toFixed(3)} tn).`;
      obsFinal = observaciones ? `${observaciones} · ${nota}` : nota;
    }
    if (excesoKg > 0) {
      cantidadFinal = Math.round(disponible * 1000) / 1000;
      if (cantidadFinal <= 0) {
        return { ok: false, error: "No hay stock de ese producto en esa planta." };
      }
      const nota = `Según la CP salieron ${cantidad.toFixed(3)} tn: ${excesoKg} kg de diferencia de balanza, se descontó todo el stock (${cantidadFinal.toFixed(3)} tn).`;
      obsFinal = observaciones ? `${observaciones} · ${nota}` : nota;
    }

    const filaEgreso: Record<string, unknown> = {
      tipo: "egreso",
      planta_id,
      producto_id,
      productor_id,
      numero_cp,
      transportista,
      chofer,
      patente,
      destino,
      cantidad: cantidadFinal,
      fecha,
      observaciones: obsFinal,
      cv,
      ...bolsasDe(formData),
      ...tipo25De(formData),
      ...cpDe(formData),
      ...(arriboDe(formData) ?? {}),
      ...(controlo_carga ? { controlo_carga } : {}),
    };
    let { error } = await supabase.from("movimientos_stock").insert(filaEgreso);
    // Si la base todavía no tiene la columna del tipo de bolsa, se guarda sin ella
    if (error && /bolsa25_tipo|bolsas_productor|cp_url/.test(error.message)) {
      const { bolsa25_tipo: _t, bolsas_productor: _p, cp_url: _c, ...sinTipo } = filaEgreso;
      ({ error } = await supabase.from("movimientos_stock").insert(sinTipo));
    }

    if (error) {
      return { ok: false, error: error.message };
    }

    // Con CV: si a ese CV le quedan hasta 200 kg en la planta, se suman a esta salida
    if (cv) {
      await supabase.rpc("ajustar_resto_cv", { p_planta: planta_id, p_producto: producto_id, p_cv: cv });
    }

    revalidatePath("/");
    revalidatePath("/movimientos");
    revalidatePath("/egresos");
    revalidatePath("/stock");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// Borra un movimiento cargado por error. Si es el ingreso original de un
// lote (el que lo dio de alta), borra también el lote, pero solo si no
// tiene nada más cargado encima (otros movimientos o calidad vinculada).
export async function eliminarMovimiento(movimientoId: string): Promise<Resultado> {
  try {
    const perfil = await verificarAdmin();
    const supabase = createClient();

    const { data: movimiento, error: errorMov } = await supabase
      .from("movimientos_stock")
      .select("*")
      .eq("id", movimientoId)
      .single();

    if (errorMov || !movimiento) {
      return { ok: false, error: "No se encontró el movimiento." };
    }

    // Lo que movió un proceso se deshace desde la pantalla de Procesos
    if (movimiento.proceso_id) {
      return { ok: false, error: "Este movimiento es de un proceso. Borralo o corregilo desde Procesos." };
    }

    // Traslado entre plantas: se borra el ingreso en la planta de destino
    // (eso borra el lote de destino y el traslado, y el lote vuelve al origen)
    if (movimiento.tipo === "traslado" && movimiento.lote_destino_id) {
      const { data: ingresoDestino } = await supabase
        .from("movimientos_stock")
        .select("id")
        .eq("lote_id", movimiento.lote_destino_id)
        .eq("tipo", "ingreso")
        .maybeSingle();
      if (ingresoDestino) return eliminarMovimiento(ingresoDestino.id);
    }

    if (movimiento.tipo === "ingreso") {
      // Ingreso de un lote de descarte generado por la caída de otro lote
      // (ej: Descarte Alubia): se deshace desde el descarte que lo generó,
      // que borra las dos cosas y deja el lote original otra vez "natural".
      const { data: origen } = await supabase
        .from("movimientos_stock")
        .select("id")
        .eq("descarte_generado_lote_id", movimiento.lote_id)
        .maybeSingle();
      if (origen) return eliminarMovimiento(origen.id);

      // Si arriba del ingreso solo hay descartes (la caída que se cargó),
      // se borran primero esos descartes (y el stock de descarte que generaron).
      const { data: encima } = await supabase
        .from("movimientos_stock")
        .select("id, tipo")
        .eq("lote_id", movimiento.lote_id)
        .neq("id", movimiento.id);
      // (también lo que quedó cubierto por una CP, si es una compra)
      if ((encima ?? []).length && (encima ?? []).every((m: { tipo: string }) => m.tipo === "descarte" || m.tipo === "cubierto")) {
        for (const m of encima ?? []) {
          const r = await eliminarMovimiento(m.id);
          if (!r.ok) return r;
        }
      }

      const { count: otrosMovimientos } = await supabase
        .from("movimientos_stock")
        .select("id", { count: "exact", head: true })
        .eq("lote_id", movimiento.lote_id)
        .neq("id", movimiento.id);

      if ((otrosMovimientos ?? 0) > 0) {
        return {
          ok: false,
          error:
            "Es el ingreso original del lote y ya tiene otros movimientos (descartes o egresos) cargados encima. Borrá esos primero.",
        };
      }

      const { count: calidadVinculada } = await supabase
        .from("registros_calidad")
        .select("id", { count: "exact", head: true })
        .eq("lote_id", movimiento.lote_id);

      if ((calidadVinculada ?? 0) > 0) {
        return {
          ok: false,
          error:
            "Este lote tiene un registro de calidad vinculado. Desvinculalo antes de borrar el ingreso.",
        };
      }

      const { data: loteRow } = await supabase
        .from("lotes")
        .select("*")
        .eq("id", movimiento.lote_id)
        .single();

      const logMov = await registrarEliminacion(
        supabase,
        perfil,
        "movimientos_stock",
        movimiento.id,
        movimiento
      );
      if (!logMov.ok) return logMov;

      if (loteRow) {
        const logLote = await registrarEliminacion(
          supabase,
          perfil,
          "lotes",
          loteRow.id,
          loteRow
        );
        if (!logLote.ok) return logLote;
      }

      const { error: errorDelMov } = await supabase
        .from("movimientos_stock")
        .delete()
        .eq("id", movimiento.id);
      if (errorDelMov) return { ok: false, error: errorDelMov.message };

      const { error: errorDelLote } = await supabase
        .from("lotes")
        .delete()
        .eq("id", movimiento.lote_id);
      if (errorDelLote) return { ok: false, error: errorDelLote.message };
    } else {
      // Si este descarte fue generado por "% de caída estimada", también
      // dio de alta un lote de descarte propio (ej: Descarte Negro) con
      // su ingreso. Si a ese lote ya se le cargó algo más (un egreso, una
      // calidad), no se puede deshacer solo: hay que borrar eso primero,
      // para no dejar un stock de descarte que en realidad no respalda nada.
      const loteDescarteId: string | null = movimiento.descarte_generado_lote_id ?? null;

      if (loteDescarteId) {
        const { count: movimientosDelDescarte } = await supabase
          .from("movimientos_stock")
          .select("id", { count: "exact", head: true })
          .eq("lote_id", loteDescarteId);

        if ((movimientosDelDescarte ?? 0) > 1) {
          return {
            ok: false,
            error:
              "El lote de descarte que generó este % de caída ya tiene otros movimientos cargados encima (por ejemplo un egreso). Borrá esos primero.",
          };
        }

        const { count: calidadDelDescarte } = await supabase
          .from("registros_calidad")
          .select("id", { count: "exact", head: true })
          .eq("lote_id", loteDescarteId);

        if ((calidadDelDescarte ?? 0) > 0) {
          return {
            ok: false,
            error:
              "El lote de descarte que generó este % de caída tiene un registro de calidad vinculado. Desvinculalo antes de borrar.",
          };
        }
      }

      const logMov = await registrarEliminacion(
        supabase,
        perfil,
        "movimientos_stock",
        movimiento.id,
        movimiento
      );
      if (!logMov.ok) return logMov;

      // Este movimiento (el descarte por "% de caída estimada") es el que
      // tiene descarte_generado_lote_id apuntando al lote de descarte. Hay
      // que borrarlo primero: si se intenta borrar el lote antes, la base
      // rechaza el borrado porque esta fila todavía lo referencia.
      const { error: errorDel } = await supabase
        .from("movimientos_stock")
        .delete()
        .eq("id", movimiento.id);
      if (errorDel) return { ok: false, error: errorDel.message };

      if (loteDescarteId) {
        const { data: movIngresoDescarte } = await supabase
          .from("movimientos_stock")
          .select("*")
          .eq("lote_id", loteDescarteId)
          .maybeSingle();

        const { data: loteDescarteRow } = await supabase
          .from("lotes")
          .select("*")
          .eq("id", loteDescarteId)
          .maybeSingle();

        if (movIngresoDescarte) {
          const logIngresoDescarte = await registrarEliminacion(
            supabase,
            perfil,
            "movimientos_stock",
            movIngresoDescarte.id,
            movIngresoDescarte
          );
          if (!logIngresoDescarte.ok) return logIngresoDescarte;

          const { error: errorDelIngresoDescarte } = await supabase
            .from("movimientos_stock")
            .delete()
            .eq("id", movIngresoDescarte.id);
          if (errorDelIngresoDescarte) {
            return { ok: false, error: errorDelIngresoDescarte.message };
          }
        }

        if (loteDescarteRow) {
          const logLoteDescarte = await registrarEliminacion(
            supabase,
            perfil,
            "lotes",
            loteDescarteRow.id,
            loteDescarteRow
          );
          if (!logLoteDescarte.ok) return logLoteDescarte;

          const { error: errorDelLoteDescarte } = await supabase
            .from("lotes")
            .delete()
            .eq("id", loteDescarteId);
          if (errorDelLoteDescarte) {
            return { ok: false, error: errorDelLoteDescarte.message };
          }
        }
      }

      // Si era el descarte que había marcado el lote como "procesado" y no
      // queda ningún otro descarte de procesamiento, el lote vuelve a "natural".
      if (movimiento.tipo === "descarte" && movimiento.motivo === "procesamiento") {
        const { count: quedanProcesamiento } = await supabase
          .from("movimientos_stock")
          .select("id", { count: "exact", head: true })
          .eq("lote_id", movimiento.lote_id)
          .eq("tipo", "descarte")
          .eq("motivo", "procesamiento");

        if ((quedanProcesamiento ?? 0) === 0) {
          await supabase.from("lotes").update({ estado: "natural" }).eq("id", movimiento.lote_id);
        }
      }
    }

    revalidatePath("/");
    revalidatePath("/movimientos");
    revalidatePath("/stock");
    revalidatePath("/ingresos");
    revalidatePath("/egresos");
    revalidatePath("/calidad");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// "124", "26-124", "CV 26-115 A", "26-115a" -> "CV 26-124" / "CV 26-115 A"
function normalizarCv(texto: string): string | null {
  const s = texto.toUpperCase().replace(/^\s*CV\s*/, "").trim();
  const m = s.match(/^(?:(\d{2})\s*-\s*)?(\d{1,3})\s*([A-Z])?$/);
  if (!m) return null;
  const anio = m[1] ?? "26";
  return `CV ${anio}-${m[2].padStart(3, "0")}${m[3] ? " " + m[3] : ""}`;
}

// Cambia (o saca) el CV de una salida ya cargada.
// Productor de una salida (si se olvidó al cargarla). Si no existe, se crea.
export async function cambiarProductorEgreso(movimientoId: string, nombre: string): Promise<Resultado> {
  try {
    await verificarAdmin();
    const supabase = createClient();
    const texto = nombre.trim().replace(/\s+/g, " ");
    let productorId: string | null = null;
    if (texto) {
      const { data: existentes, error: e1 } = await supabase.from("productores").select("id, nombre");
      if (e1) return { ok: false, error: e1.message };
      const igual = (existentes ?? []).find((p) => p.nombre.trim().toLowerCase() === texto.toLowerCase());
      if (igual) productorId = igual.id;
      else {
        const { data: creado, error: e2 } = await supabase.from("productores").insert({ nombre: texto }).select("id").single();
        if (e2 || !creado) return { ok: false, error: e2?.message ?? "No se pudo agregar el productor." };
        productorId = creado.id;
      }
    }
    const { error } = await supabase
      .from("movimientos_stock")
      .update({ productor_id: productorId })
      .eq("id", movimientoId)
      .eq("tipo", "egreso");
    if (error) return { ok: false, error: error.message };
    revalidatePath("/egresos");
    revalidatePath("/catalogos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function cambiarCvEgreso(movimientoId: string, cvTexto: string): Promise<Resultado> {
  try {
    await verificarAdmin();
    const texto = cvTexto.trim();
    const cv = texto ? normalizarCv(texto) : null;
    if (texto && !cv) return { ok: false, error: `No entendí el CV "${texto}". Escribilo como 26-124 o 26-115 A.` };
    const supabase = createClient();
    const { error } = await supabase.from("movimientos_stock").update({ cv }).eq("id", movimientoId).eq("tipo", "egreso");
    if (error) return { ok: false, error: error.message };
    revalidatePath("/egresos");
    revalidatePath("/stock");
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// CV de un ingreso: se guarda en el lote (queda comprometido a ese CV en Stock).
export async function cambiarCvIngreso(movimientoId: string, cvTexto: string): Promise<Resultado> {
  try {
    await verificarAdmin();
    const texto = cvTexto.trim();
    const cv = texto ? normalizarCv(texto) : null;
    if (texto && !cv) return { ok: false, error: `No entendí el CV "${texto}". Escribilo como 26-124 o 26-115 A.` };
    const supabase = createClient();
    const { data: mov, error: e1 } = await supabase
      .from("movimientos_stock")
      .select("lote_id")
      .eq("id", movimientoId)
      .eq("tipo", "ingreso")
      .single();
    if (e1 || !mov?.lote_id) return { ok: false, error: "No se encontró el ingreso." };
    const { error } = await supabase.from("lotes").update({ cv }).eq("id", mov.lote_id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/ingresos");
    revalidatePath("/stock");
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ¿Esta CP ya está cargada? Se compara solo con movimientos del mismo tipo:
// la misma CP puede ser el egreso de una planta y el ingreso en otra.
export type CpCargada = { fecha: string | null; planta_id: string | null; producto_id: string | null; tn: number | null };

export async function buscarCpCargada(numero: string, tipo: "ingreso" | "egreso" | "directo"): Promise<CpCargada[]> {
  const digitos = (numero ?? "").replace(/\D/g, "");
  if (digitos.length < 6) return [];
  const supabase = createClient();
  const cola = `%${digitos.slice(-6)}%`;
  const igual = (n: string | null) => (n ?? "").replace(/\D/g, "") === digitos;

  if (tipo === "ingreso") {
    const { data } = await supabase
      .from("lotes")
      .select("numero_cp, fecha_ingreso, planta_id, producto_id, cantidad_ingresada")
      .ilike("numero_cp", cola)
      .limit(20);
    return (data ?? [])
      .filter((l: any) => igual(l.numero_cp))
      .map((l: any) => ({ fecha: l.fecha_ingreso, planta_id: l.planta_id, producto_id: l.producto_id, tn: Number(l.cantidad_ingresada) }));
  }
  const { data } = await supabase
    .from("movimientos_stock")
    .select("numero_cp, fecha, planta_id, producto_id, cantidad")
    .eq("tipo", tipo)
    .ilike("numero_cp", cola)
    .limit(20);
  return (data ?? [])
    .filter((m: any) => igual(m.numero_cp))
    .map((m: any) => ({ fecha: m.fecha, planta_id: m.planta_id, producto_id: m.producto_id, tn: Number(m.cantidad) }));
}
