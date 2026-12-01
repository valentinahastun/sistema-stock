import { redirect } from "next/navigation";
import { getAccesos } from "@/lib/accesos";

export const dynamic = "force-dynamic";

// El simulador de costos se abre a pantalla completa (tiene su propio menú y un
// link "← Plataforma" para volver).
export default async function SimuladorPage() {
  const a = await getAccesos();
  if (a?.simulador) redirect("/simulador/app.html");
  return (
    <div className="max-w-xl mx-auto py-16 text-center space-y-2">
      <h1 className="text-xl font-semibold text-brand-navy">Simulador de costos</h1>
      <p className="text-sm text-gray-600">
        Entraste como <b>{a?.email}</b> y todavía no tenés acceso al simulador. Pedile a un editor que te agregue en Simulador → Usuarios.
      </p>
    </div>
  );
}
