"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Resultado = { ok: true } | { ok: false; error: string };

export async function guardarUsuarioSim(email: string, rol: string, nombre: string): Promise<Resultado> {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, error: "Ese mail no es válido." };
  const { error } = await createClient().rpc("sim_usuario_guardar", { p_email: e, p_rol: rol, p_nombre: nombre });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/simulador/usuarios");
  return { ok: true };
}

export async function borrarUsuarioSim(email: string): Promise<Resultado> {
  const { error } = await createClient().rpc("sim_usuario_borrar", { p_email: email });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/simulador/usuarios");
  return { ok: true };
}
