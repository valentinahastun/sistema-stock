import Link from "next/link";
import { getAccesos } from "@/lib/accesos";

export const dynamic = "force-dynamic";

// El simulador de costos (el mismo que estaba en Google), dentro de la plataforma.
export default async function SimuladorPage() {
  const a = await getAccesos();
  if (!a?.simulador) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-2">
        <h1 className="text-xl font-semibold text-brand-navy">Simulador de costos</h1>
        <p className="text-sm text-gray-600">
          Entraste como <b>{a?.email}</b> y todavía no tenés acceso al simulador. Pedile a un editor que te agregue en Simulador → Usuarios.
        </p>
      </div>
    );
  }
  return (
    <div className="-my-6">
      <div className="flex items-center justify-between py-2 text-xs text-gray-500">
        <span>
          Simulador de costos · {a.simulador === "editor" ? "editor (podés cambiar tarifas)" : "usuario"}
        </span>
        <span className="flex gap-4">
          {a.simulador === "editor" && (
            <Link href="/simulador/usuarios" className="hover:text-brand-navy underline">
              Usuarios
            </Link>
          )}
          <a href="/simulador/app.html" target="_blank" className="hover:text-brand-navy underline">
            Abrir en pantalla completa
          </a>
        </span>
      </div>
      <div className="relative left-1/2 -translate-x-1/2 w-screen max-w-[1400px] px-2">
        <iframe
          src="/simulador/app.html"
          title="Simulador de costos"
          className="w-full h-[calc(100vh-8.5rem)] min-h-[560px] rounded-xl ring-1 ring-gray-200 bg-white"
        />
      </div>
    </div>
  );
}
