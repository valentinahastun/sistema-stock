"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { guardarUsuarioSim, borrarUsuarioSim } from "@/app/simulador/usuarios/actions";

type U = { email: string; rol: "editor" | "usuario"; nombre: string | null };

export default function UsuariosSimulador({ usuarios, yo }: { usuarios: U[]; yo: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [rol, setRol] = useState<"editor" | "usuario">("usuario");
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  async function correr(f: () => Promise<{ ok: boolean; error?: string }>) {
    setCargando(true);
    setError(null);
    const r = await f();
    setCargando(false);
    if (!r.ok) setError(r.error ?? "Error");
    else router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm divide-y divide-gray-100">
        {usuarios.map((u) => (
          <div key={u.email} className="px-4 py-3 flex flex-wrap items-center gap-3 text-sm">
            <div className="flex-1 min-w-[14rem]">
              <div className="font-medium text-gray-800">{u.nombre || u.email.split("@")[0]}</div>
              <div className="text-xs text-gray-500">{u.email}</div>
            </div>
            <select
              className="input !py-1 w-32"
              value={u.rol}
              disabled={cargando || u.email === yo}
              onChange={(e) => correr(() => guardarUsuarioSim(u.email, e.target.value, u.nombre ?? ""))}
            >
              <option value="usuario">Usuario</option>
              <option value="editor">Editor</option>
            </select>
            {u.email !== yo ? (
              <button
                type="button"
                disabled={cargando}
                className="text-xs text-red-600 hover:underline disabled:opacity-40"
                onClick={() => window.confirm(`¿Sacarle el acceso al simulador a ${u.email}?`) && correr(() => borrarUsuarioSim(u.email))}
              >
                Quitar
              </button>
            ) : (
              <span className="text-xs text-gray-400 w-10">vos</span>
            )}
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl ring-1 ring-gray-100 shadow-sm p-4 space-y-3">
        <div className="text-sm font-medium text-gray-700">Agregar persona</div>
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem_8rem_auto]">
          <input className="input" placeholder="mail@argreen.com.ar" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="input" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <select className="input" value={rol} onChange={(e) => setRol(e.target.value as "editor" | "usuario")}>
            <option value="usuario">Usuario</option>
            <option value="editor">Editor</option>
          </select>
          <button
            type="button"
            disabled={cargando || !email.trim()}
            className="bg-brand-green hover:bg-brand-green-dark text-white rounded-lg px-4 py-2 text-sm disabled:opacity-40"
            onClick={() =>
              correr(async () => {
                const r = await guardarUsuarioSim(email, rol, nombre);
                if (r.ok) {
                  setEmail("");
                  setNombre("");
                }
                return r;
              })
            }
          >
            Agregar
          </button>
        </div>
        <p className="text-xs text-gray-500">
          La persona tiene que poder entrar a la plataforma con ese mail. Si todavía no tiene usuario en la plataforma, hay que darle acceso primero.
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
