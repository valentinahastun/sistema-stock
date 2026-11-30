import { NextRequest } from "next/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import { reconstruirLineas } from "@/lib/parseCp";
import { leerRemito } from "@/lib/parseRemito";

// Lee un remito en PDF (de bolsas) y devuelve las cantidades que encontró.
// Mismo truco que /api/cp/parse para que pdfjs funcione en Vercel.
export async function POST(request: NextRequest): Promise<Response> {
  const perfil = await getPerfilActual();
  if (!perfil || perfil.rol !== "admin") {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }
  let archivo: File | null = null;
  try {
    const f = (await request.formData()).get("archivo");
    if (f instanceof File) archivo = f;
  } catch (e) {
    return Response.json({ ok: false, error: `No se pudo leer el archivo: ${(e as Error).message}` }, { status: 400 });
  }
  if (!archivo) return Response.json({ ok: false, error: "Falta el archivo." }, { status: 400 });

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
      data: new Uint8Array(await archivo.arrayBuffer()),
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
    return Response.json({ ok: true, datos: leerRemito(lineas), texto: lineas.length });
  } catch (e) {
    return Response.json({ ok: false, error: `No se pudo leer el PDF: ${(e as Error).message}` }, { status: 422 });
  }
}
