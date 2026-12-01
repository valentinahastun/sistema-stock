import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getAccesos } from "@/lib/accesos";
import UsuariosSimulador from "@/components/UsuariosSimulador";

export const dynamic = "force-dynamic";

export default async function UsuariosSimuladorPage() {
  const a = await getAccesos();
  if (a?.simulador !== "editor") {
    return <p className="text-sm text-gray-600 py-10 text-center">Solo los editores del simulador pueden ver esta pantalla.</p>;
  }
  const { data } = await createClient().rpc("sim_usuarios_listar");
  const usuarios = (data ?? []) as { email: string; rol: "editor" | "usuario"; nombre: string | null }[];
  return (
    <div className="max-w-3xl space-y-4">
      <Link href="/simulador" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Simulador
      </Link>
      <h1 className="text-xl font-semibold text-brand-navy">Usuarios del simulador</h1>
      <p className="text-sm text-gray-600">
        <b>Editor:</b> usa el simulador, cambia tarifas y ve el historial de todos. <b>Usuario:</b> simula y cotiza, ve las tarifas sin poder cambiarlas
        y solo su propio historial. Cada persona entra con su mail a la plataforma.
      </p>
      <UsuariosSimulador usuarios={usuarios} yo={a.email} />
    </div>
  );
}
