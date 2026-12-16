import { cache } from "react";
import { usuarioActual } from "@/lib/supabase/sesion";
import { getPerfilActual, type Perfil } from "@/lib/supabase/profile";
import { getUsuario, type Usuario } from "@/lib/usuario";
import { createClient } from "@/lib/supabase/server";

export type Accesos = {
  email: string;
  nombre: string;
  perfil: Perfil | null; // stock y calidad
  operaciones: Usuario | null; // operaciones comex
  stock: boolean;
  calidad: boolean;
  controlCarga: boolean; // admin, calidad y el rol carga (externos: solo esto)
  soloCarga: boolean; // rol carga: no ve nada más
  simulador: "editor" | "usuario" | null; // simulador de costos
};

const NOMBRES: Record<string, string> = { lourdes: "Lourdes", valentina: "Valentina" };

// Qué partes de la plataforma ve la persona logueada.
// Perfil de stock y permiso de operaciones se piden a la vez.
export const getAccesos = cache(async (): Promise<Accesos | null> => {
  const user = await usuarioActual();
  if (!user?.email) return null;
  const email = user.email;

  const [perfil, usuario, sim] = await Promise.all([
    getPerfilActual(),
    getUsuario(),
    // Si la base todavía no tiene el simulador, no rompe nada
    Promise.resolve(createClient().rpc("sim_init")).then((r) => r.data as { rol?: string | null } | null, () => null),
  ]);
  const soloCarga = perfil?.rol === "carga";
  // El rol carga (externos) no ve nada más que el Control de carga
  const operaciones = soloCarga ? null : usuario?.acceso ?? null;

  return {
    email,
    nombre: perfil?.nombre ?? (operaciones?.responsable ? NOMBRES[operaciones.responsable] : null) ?? email.split("@")[0],
    perfil,
    operaciones,
    stock: !!perfil && perfil.rol !== "calidad" && perfil.rol !== "carga",
    calidad: !!perfil && perfil.rol !== "carga",
    controlCarga: !!perfil && ["admin", "calidad", "carga"].includes(perfil.rol),
    soloCarga,
    simulador: soloCarga ? null : sim?.rol === "editor" || sim?.rol === "usuario" ? sim.rol : null,
  };
});
