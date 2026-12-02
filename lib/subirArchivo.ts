"use client";

import { createClient } from "@/lib/supabase/client";

// Sube un archivo (CP, remito, foto) al almacenamiento y devuelve el link público.
// Lo sube el navegador directo, así las fotos grandes no pasan por el servidor.
export async function subirArchivo(archivo: File, carpeta: string): Promise<string> {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const nombre = `${carpeta}/${hoy}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${archivo.name.replace(/[^\w.-]+/g, "_")}`;
  const sb = createClient();
  const { error } = await sb.storage.from("calidad-fotos").upload(nombre, archivo, { contentType: archivo.type || undefined });
  if (error) throw new Error(error.message);
  return sb.storage.from("calidad-fotos").getPublicUrl(nombre).data.publicUrl;
}
