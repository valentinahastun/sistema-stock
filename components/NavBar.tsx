import Link from "next/link";
import Image from "next/image";
import { getAccesos } from "@/lib/accesos";
import LogoutButton from "@/components/LogoutButton";
import MenuPrincipal, { type Grupo } from "@/components/MenuPrincipal";

export default async function NavBar() {
  const a = await getAccesos();
  if (!a) return null;
  const admin = a.perfil?.rol === "admin";

  const grupos: Grupo[] = [];
  // Externos (rol carga): un solo menú, el Control de carga
  if (a.soloCarga) {
    grupos.push({ nombre: "Control de carga", base: "/calidad/carga", items: [{ href: "/calidad/carga", texto: "Control de carga" }] });
  }
  if (a.operaciones) {
    grupos.push({
      nombre: "Operaciones",
      base: "/operaciones",
      items: [
        { href: "/operaciones", texto: "Inicio" },
        { href: "/operaciones/lista", texto: "Operaciones abiertas" },
      ],
    });
  }
  if (a.stock) {
    grupos.push({
      nombre: "Stock",
      base: "/stock|/ingresos|/egresos|/arribos|/bolsas|/movimientos|/catalogos",
      items: [
        { href: "/stock", texto: "Stock" },
        { href: "/ingresos", texto: "Ingresos" },
        { href: "/egresos", texto: "Egresos" },
        { href: "/arribos", texto: "Arribos a depósito" },
        ...(admin
          ? [
              { href: "/movimientos", texto: "Cargar movimiento" },
              { href: "/catalogos", texto: "Catálogos" },
            ]
          : []),
      ],
    });
    grupos.push({
      nombre: "Procesos",
      base: "/procesos",
      items: [
        { href: "/procesos", texto: "Procesos" },
        ...(admin ? [{ href: "/procesos/nuevo", texto: "Nuevo proceso" }] : []),
      ],
    });
  }
  if (a.calidad) {
    grupos.push({
      nombre: "Calidad",
      base: "/calidad",
      items: [
        { href: "/calidad", texto: "Calidad" },
        ...(admin || a.perfil?.rol === "calidad"
          ? [
              { href: "/calidad/carga", texto: "Control de carga" },
              { href: "/calidad/cargar", texto: "Cargar calidad" },
            ]
          : []),
      ],
    });
  }

  if (a.simulador) {
    grupos.push({
      nombre: "Simulador",
      base: "/simulador",
      items: [
        { href: "/simulador", texto: "Simulador de costos" },
        ...(a.simulador === "editor" ? [{ href: "/simulador/usuarios", texto: "Usuarios del simulador" }] : []),
      ],
    });
  }

  return (
    <header className="border-b bg-brand-navy text-white">
      {/* En el teléfono: logo y usuario arriba, el menú abajo en dos renglones (si no, no entra) */}
      <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <Link href="/" aria-label="Inicio" className="order-1 shrink-0">
          <Image src="/logo.png" alt="ARGREEN" width={100} height={29} />
        </Link>
        <div className="order-3 w-full md:order-2 md:w-auto md:flex-1">
          <MenuPrincipal grupos={grupos} />
        </div>
        <div className="order-2 md:order-3 flex items-center gap-3 text-sm text-gray-200">
          <span>{a.nombre}</span>
          <Link href="/contrasena" className="text-gray-300 hover:text-white underline">
            Contraseña
          </Link>
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
