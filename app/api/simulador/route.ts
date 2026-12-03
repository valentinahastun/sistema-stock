import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { cotizacionesHoy } from "@/lib/cotizaciones";

export const dynamic = "force-dynamic";

// Las funciones que el simulador llamaba en Google Apps Script, ahora en la base.
// Los permisos (editor / usuario) los controla cada función con el mail de quien entra.
const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

export async function POST(req: Request) {
  let body: { fn?: string; args?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
  }
  const args = Array.isArray(body.args) ? body.args : [];
  const sb = createClient();
  const llamar = async (rpc: string, params?: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(rpc, params ?? {});
    if (error) throw new Error(error.message);
    return data;
  };
  try {
    let result: unknown;
    switch (body.fn) {
      case "init":
        result = await llamar("sim_init");
        break;
      case "guardarTarifas":
        result = await llamar("sim_guardar_tarifas", { p: json(args[0]) });
        break;
      case "nuevoNumero":
        result = await llamar("sim_nuevo_numero");
        break;
      case "listarHistorial":
        result = await llamar("sim_listar");
        break;
      case "guardarSim":
        result = await llamar("sim_guardar", { p: json(args[0]) });
        break;
      case "borrarSim":
        result = await llamar("sim_borrar", { p_id: String(args[0] ?? "") });
        break;
      case "leerBorrador":
        result = await llamar("sim_borrador_leer");
        break;
      case "guardarBorrador":
        result = await llamar("sim_borrador_guardar", { p: json(args[0]) });
        break;
      case "ventas":
        result = await llamar("sim_ventas_leer");
        if (!result) throw new Error("Todavía no llegaron los datos de VENTAS (los manda el robot cada 15 minutos).");
        break;
      case "cotizaciones":
        await llamar("sim_init"); // solo con sesión
        result = await cotizacionesHoy();
        break;
      default:
        return NextResponse.json({ error: "Función desconocida" }, { status: 400 });
    }
    return NextResponse.json({ result });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
