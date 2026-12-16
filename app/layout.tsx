import type { Metadata, Viewport } from "next";
import "./globals.css";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import NavBar from "@/components/NavBar";
import { getPerfilActual } from "@/lib/supabase/profile";

export const metadata: Metadata = {
  title: "Plataforma Argreen",
  description: "Stock, calidad y operaciones de Argreen",
  applicationName: "Argreen",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Argreen", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

// El rol carga (personas de afuera) solo puede usar el Control de carga
const RUTAS_CARGA = /^\/(calidad\/carga(\/|$)|contrasena|login|auth\/)/;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ruta = headers().get("x-ruta");
  if (ruta && !RUTAS_CARGA.test(ruta)) {
    const perfil = await getPerfilActual();
    if (perfil?.rol === "carga") redirect("/calidad/carga");
  }
  return (
    <html lang="es">
      <body>
        <NavBar />
        <main className="max-w-6xl mx-auto px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
