import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getPerfilActual } from "@/lib/supabase/profile";
import CargaDetalle from "@/components/CargaDetalle";
import type { Camion, Carga } from "@/lib/controlCarga";
import { origenesPorCv, productosParecidos, stockLibreDeProducto } from "@/lib/origenCarga";

export const dynamic = "force-dynamic";

export default async function CargaPage({ params }: { params: { id: string } }) {
  const perfil = await getPerfilActual();
  if (!perfil || (perfil.rol !== "admin" && perfil.rol !== "calidad" && perfil.rol !== "carga")) {
    return <p className="text-gray-600">Tu usuario no tiene permiso para el control de carga.</p>;
  }
  const sb = createClient();
  const { data: carga } = await sb.from("cargas").select("*").eq("id", params.id).maybeSingle();
  if (!carga) notFound();

  const [{ data: camiones }, { data: plantas }, { data: productos }, { data: productores }, { data: quien }] = await Promise.all([
    sb.from("carga_camiones").select("*").eq("carga_id", params.id).order("created_at"),
    sb.from("plantas").select("id, nombre").order("nombre"),
    sb.from("productos").select("id, nombre").order("nombre"),
    sb.from("productores").select("id, nombre").order("nombre"),
    carga.comenzada_por ? sb.from("profiles").select("nombre").eq("id", carga.comenzada_por).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  let op: { cliente: string | null; producto: string | null } | null = null;
  if (carga.op_clave) {
    const { data } = await sb.rpc("cargas_programadas");
    const p = (data ?? []).find((x: any) => x.clave === carga.op_clave);
    if (p) op = { cliente: p.cliente, producto: p.producto };
  }
  // Stock con el CV; si no hay, el stock libre (sin CV) del producto de la operación o el elegido
  let origenes = (await origenesPorCv([carga.cv])).get(carga.cv) ?? [];
  let libre = false;
  if (!origenes.length) {
    const ids = carga.producto_id ? [carga.producto_id] : productosParecidos(op?.producto, (productos ?? []) as any);
    origenes = await stockLibreDeProducto(ids);
    libre = true;
  }

  return (
    <div className="max-w-2xl">
      <Link href="/calidad/carga" className="text-sm text-gray-500 hover:text-brand-navy">
        ← Control de carga
      </Link>
      <CargaDetalle
        carga={carga as Carga}
        camiones={(camiones ?? []) as Camion[]}
        plantas={plantas ?? []}
        productos={productos ?? []}
        productores={productores ?? []}
        comenzadaPor={(quien as any)?.nombre ?? null}
        op={op}
        origenes={origenes}
        origenesLibres={libre}
        esAdmin={perfil.rol === "admin"}
        externo={perfil.rol === "carga"}
      />
    </div>
  );
}
