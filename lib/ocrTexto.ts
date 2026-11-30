"use client";

// Texto de una foto (remito) con tesseract.js en el navegador, renglón por renglón.
import { leerRemito, type Remito } from "./parseRemito";

export async function leerFotoRemito(archivo: File, onProgreso?: (t: string) => void): Promise<Remito> {
  const { createWorker } = await import("tesseract.js");
  onProgreso?.("Preparando el lector (la primera vez tarda un poco más)…");
  const worker = await createWorker("spa", 1, {
    logger: (m: { status: string; progress: number }) => {
      if (/recognizing/i.test(m.status)) onProgreso?.(`Leyendo la foto… ${Math.round(m.progress * 100)}%`);
    },
  });
  try {
    const bitmap = await createImageBitmap(archivo, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const escala = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * escala);
    canvas.height = Math.round(bitmap.height * escala);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    await worker.setParameters({ tessedit_pageseg_mode: "6" as never, preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(canvas);
    return leerRemito(data.text.split("\n").filter((l) => l.trim()));
  } finally {
    await worker.terminate();
  }
}
