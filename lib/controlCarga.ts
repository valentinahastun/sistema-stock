// Control de carga: tipos compartidos y utilidades (sin dependencias del servidor).
import { normalizarCv } from "@/lib/cv";

export type Programada = {
  clave: string;
  cv: string;
  lote: string | null;
  cliente: string | null;
  producto: string | null;
  tn: number | null;
  lugar_carga: string | null;
  fecha_carga_planta: string;
  tipo_bolsas: string | null;
  camiones_hecho: boolean;
  carga_id: string | null;
  estado: "en_curso" | "para_revisar" | "terminada" | null;
  comenzada_at: string | null;
  terminada_at: string | null;
};

export type Carga = {
  id: string;
  op_clave: string | null;
  cv: string;
  planta_id: string | null;
  producto_id: string | null;
  productor_id: string | null;
  tn_objetivo: number | null;
  estado: "en_curso" | "para_revisar" | "terminada";
  comenzada_at: string;
  comenzada_por: string | null;
  terminada_at: string | null;
  calidad_id: string | null;
  muestra_testigo: boolean | null;
  observaciones: string | null;
};

export type Camion = {
  id: string;
  carga_id: string;
  patente: string;
  foto_vacio: string;
  plastico: boolean;
  calidad_id: string | null;
  foto_cargado: string | null;
  bolsas: number | null;
  kg_bolsa: number | null;
  tipo_bolsa: string | null;
  observaciones: string | null;
  created_at: string;
};

export const TIPOS_BOLSA_CARGA = [
  { valor: "argreen", texto: "Argreen" },
  { valor: "lisa", texto: "Lisa" },
  { valor: "cliente", texto: "Marca del cliente" },
] as const;

export const tnCamion = (c: Pick<Camion, "bolsas" | "kg_bolsa">) =>
  c.bolsas && c.kg_bolsa ? (c.bolsas * c.kg_bolsa) / 1000 : 0;

// Qué le falta a un camión para estar completo
export function faltantesCamion(c: Camion): string[] {
  const f: string[] = [];
  if (!c.calidad_id) f.push("calada");
  if (!c.foto_cargado) f.push("foto cargado");
  if (!c.bolsas) f.push("bolsas");
  return f;
}

// Igual que cvDeOperacion (lib/calidadOperaciones): "CV 26-121 A"
export const cvDeProgramada = (p: Pick<Programada, "cv" | "lote">) =>
  normalizarCv(`${p.cv}${p.lote ? " " + p.lote : ""}`) ?? p.cv;

export const patenteNormal = (p: string) => p.toUpperCase().replace(/[\s.-]+/g, "");

export const horaAR = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

export const fmtTn = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });

// Hora del aviso "la carga estaba para hoy y no comenzó"
export const HORA_AVISO_NO_COMENZO = 11;
