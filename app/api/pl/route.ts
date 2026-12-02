import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { reconstruirLineas } from "@/lib/parseCp";
import { netoPl } from "@/lib/parsePl";

export const dynamic = "force-dynamic";

// El robot manda el PDF del packing list de una operación; se lee el peso neto total
// y se guarda en la operación (sirve para dar por resueltas las diferencias de arribo
// cuando se cargó exactamente lo del contrato). Lo autoriza el token del robot.
export async function POST(request: NextRequest): Promise<Response> {
  let body: { token?: string; clave?: string; nombre?: string; base64?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Pedido inválido" }, { status: 400 });
  }
  if (!body.token || !body.clave || !body.base64) return Response.json({ ok: false, error: "Faltan datos" }, { status: 400 });

  let neto: number | null = null;
  try {
    if (typeof (globalThis as { DOMMatrix?: unknown }).DOMMatrix === "undefined") {
      const { default: DOMMatrixPolyfill } = await import("dommatrix");
      (globalThis as { DOMMatrix?: unknown }).DOMMatrix = DOMMatrixPolyfill;
    }
    if (typeof (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker === "undefined") {
      const workerModule = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
      (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = workerModule;
    }
    const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjsLib.getDocument({
      data: new Uint8Array(Buffer.from(body.base64, "base64")),
      useSystemFonts: true,
      isEvalSupported: false,
    }).promise;
    const lineas: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = content.items
        .filter((it): it is typeof it & { str: string; transform: number[] } => "str" in it)
        .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5] }));
      lineas.push(...reconstruirLineas(items));
    }
    await doc.destroy();
    neto = netoPl(lineas);
  } catch (e) {
    return Response.json({ ok: false, error: `No se pudo leer el PDF: ${(e as Error).message}` }, { status: 422 });
  }
  if (neto == null) return Response.json({ ok: false, error: "No encontré el Net Weight en el PL" }, { status: 422 });

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { error } = await sb.rpc("op_pl_guardar", { p_token: body.token, p_clave: body.clave, p_neto_tn: neto, p_nombre: body.nombre ?? null });
  if (error) return Response.json({ ok: false, error: error.message }, { status: 400 });
  return Response.json({ ok: true, neto_tn: neto });
}
