"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

// Buscar por número de CP (alcanza con una parte: "2091" encuentra la 00000-00002091)
export default function FiltroCp({ valor }: { valor: string }) {
  const router = useRouter();
  const ruta = usePathname();
  const params = useSearchParams();
  const [texto, setTexto] = useState(valor);

  useEffect(() => {
    if (texto === valor) return;
    const t = setTimeout(() => {
      const p = new URLSearchParams(params.toString());
      if (texto.trim()) p.set("cp", texto.trim());
      else p.delete("cp");
      router.replace(`${ruta}?${p.toString()}`);
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texto]);

  return (
    <div className="relative">
      <input
        type="search"
        inputMode="numeric"
        placeholder="Buscar N° de CP"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        className="border rounded px-3 py-1.5 text-sm bg-white w-44"
      />
    </div>
  );
}
