// Los pasos de una operación, en orden. Las reglas de "aplica" tienen que
// coincidir con las de las alertas en supabase/0001_tracking.sql.

export type Operacion = {
  clave: string;
  cv: string;
  lote: string | null;
  cliente: string | null;
  broker: string | null;
  silver: boolean;
  destino: string | null;
  producto: string | null;
  tn: number | null;
  responsable: "lourdes" | "valentina" | null;
  payment_terms: string | null;
  fecha_contrato: string | null;
  tipo_bl: string | null;
  booking: string | null;
  contenedores: string | null;
  fecha_carga_planta: string | null;
  fecha_consolidado: string | null;
  corte_documental: string | null;
  lugar_carga: string | null;
  deposito: string | null;
  carpeta_url?: string | null;
  etd: string | null;
  eta: string | null;
  activa: boolean;
  cancelada?: boolean;
  pide_anticipo?: boolean | null; // null: según las condiciones de pago
  pide_ip?: boolean | null; // null: según el destino
};

export type Hito = {
  clave: string;
  paso: string;
  fecha: string | null;
  fuente: string;
  detalle: string | null;
  mail_url: string | null;
  updated_by: string | null;
};

export type Alerta = {
  clave: string;
  cv: string;
  lote: string | null;
  cliente: string | null;
  destino: string | null;
  responsable: string | null;
  paso: string;
  nivel: "vencida" | "proxima";
  mensaje: string;
  fecha_limite: string | null;
  en_mail: boolean;
};

export type Paso = { codigo: string; nombre: string; ayuda?: string };

// Plazo de pago largo ("30 dias de la descarga" -> 30). Igual que op_plazo_cobro en Supabase.
export function plazoCobro(o: Operacion): number | null {
  const p = o.payment_terms ?? "";
  if (!/(descarga|arribo|llegada|arrival|discharg|after)/i.test(p)) return null;
  if (/d[ií]a\s+sig/i.test(p)) return 1;
  const m = p.match(/(\d{1,3})\s*(d[ií]as?|days?)/i);
  return m ? Number(m[1]) : null;
}

const pasoCobranza = (o: Operacion): Paso =>
  plazoCobro(o) != null
    ? { codigo: "cobranza", nombre: "Cobranza", ayuda: `Plazo: ${(o.payment_terms ?? "").trim()}` }
    : { codigo: "cobranza", nombre: "Cobranza" };

export const anticipoAuto = (o: Operacion) => /(anticip|advance|adelant|previo)/i.test(o.payment_terms ?? "");
export const conAnticipo = (o: Operacion) => o.pide_anticipo ?? anticipoAuto(o);

export const ipAuto = (o: Operacion) =>
  /(pakist|karachi|filipin|manila|venezuel|cabello|colombia|buenaventura|cartagena)/i.test(o.destino ?? "");
export const pideIp = (o: Operacion) => o.pide_ip ?? ipAuto(o);

// Terrestres a Chile y Uruguay: no llevan booking, contenedores ni BL. Van
// directo a originales (fito, CO, factura, MIC/CRT y PL), cruce y descarga.
// Tiene que coincidir con op_es_terrestre() en supabase/0033_terrestres.sql.
export const RE_TERRESTRE = /(chile|santiago|longav|uruguay|montevideo)/i;
export const esTerrestre = (o: { destino: string | null }) => RE_TERRESTRE.test(o.destino ?? "");

// Argelia: el control de carga lo hace Control Union (reportes por contenedor, sueltos o en la
// carpeta "REPORTES CU") y la fumigación la hace Biofix, no ISB.
// Tiene que coincidir con op_es_control_union() en Supabase y CONFIG.CU en el robot.
export const RE_CONTROL_UNION = /(argel|alger|bejaia|skikda|annaba)/i;
export const esControlUnion = (o: { destino: string | null }) => RE_CONTROL_UNION.test(o.destino ?? "");
const quienPeso = (o: Operacion) => (esControlUnion(o) ? "Reportes Control Union" : "Peso y calidad (ISB)");
// GSI (broker MACA): el certificado de peso y el de calidad van por separado y los hacemos nosotras
// (26-115, 26-138, 26-146). Tiene que coincidir con op_es_gsi() en Supabase y el robot.
export const esGsi = (o: { cliente?: string | null }) => /\bgsi\b/i.test(o.cliente ?? "");
const pesoYCalidad = (o: Operacion, pre: "dr_" | "doc_"): Paso[] =>
  esGsi(o) && !esControlUnion(o)
    ? [
        { codigo: `${pre}peso`, nombre: "Certificado de peso (Argreen)" },
        { codigo: `${pre}calidad`, nombre: "Certificado de calidad (Argreen)" },
      ]
    : [{ codigo: `${pre}peso`, nombre: quienPeso(o) }];
const quienFumiga = (o: Operacion) => (esControlUnion(o) ? "Fumigación (Biofix)" : "Fumigación (ISB)");

// Copy docs, o condición mixta que se cobra antes de mandar los originales (anticipo + saldo
// contra documentos, TT contra documentos por mail, cash against scanned documents).
// Tiene que coincidir con op_es_copy_docs() en Supabase.
export const RE_COPY_DOCS = /(\bcop|anticip|advance|\btt\b|e-?mail|correo|scann|cash against)/i;
export const esCopyDocs = (o: Operacion) => RE_COPY_DOCS.test(o.payment_terms ?? "");

// BL telex o impreso en destino: el BL se libera recién cuando paga el cliente.
export const liberaAlCobrar = (o: Operacion) => /telex|destino/i.test(o.tipo_bl ?? "");

// Drafts (borradores) que hay que juntar para mandarle al cliente.
// Se guardan en la carpeta DOCUS EXPO de la operación.
// GMO: solo en las operaciones que lo llevan (hay borrador u original de GMO, o se marcó)
export const pideGmo = (hechos?: Map<string, Hito>) =>
  !!hechos && ["dr_gmo", "doc_gmo", "gmo_requerido"].some((p) => hechos.has(p));

export function drafts(o: Operacion, hechos?: Map<string, Hito>): Paso[] {
  return [
    ...pesoYCalidad(o, "dr_"),
    { codigo: "dr_fumigacion", nombre: quienFumiga(o) },
    { codigo: "dr_co", nombre: "Certificado de origen (Reymar)" },
    { codigo: "dr_fito", nombre: "Fitosanitario (Reymar)" },
    { codigo: "dr_bl", nombre: "BL (forwarder)" },
    { codigo: "dr_pl", nombre: "Packing list" },
    // La factura Argreen se hace con el BL original (fechado): no la piden las alertas de drafts,
    // pero se tilda acá (y en originales) cuando se guarda en Docus Definitivos
    { codigo: "dr_factura", nombre: "Factura Argreen", ayuda: "Se hace con el BL original. Se tilda sola al guardarla en Docus Definitivos" },
    ...(o.silver ? [{ codigo: "dr_factura_silver", nombre: "Factura Silver" }] : []),
    ...(pideGmo(hechos) ? [{ codigo: "dr_gmo", nombre: "GMO (Reymar)" }] : []),
  ];
}

// Documentos originales. Se guardan en DOCUS EXPO > Docus Definitivos.
export function documentos(o: Operacion, hechos?: Map<string, Hito>): Paso[] {
  if (esTerrestre(o)) {
    // El azúcar a veces lleva fito y a veces no: solo se pide si ya hay uno (o se marcó a mano)
    const esAzucar = /az[uú]car/i.test(o.producto ?? "");
    const conFito = !esAzucar || (!!hechos && hechos.has("doc_fito"));
    return [
      ...(conFito ? [{ codigo: "doc_fito", nombre: "Fitosanitario (All Bridges)" }] : []),
      { codigo: "doc_co", nombre: "Certificado de origen / COD (All Bridges)" },
      { codigo: "doc_factura", nombre: "Factura Argreen" },
      { codigo: "doc_crt", nombre: "CRT definitivo (Crt / \"Argreen 3843Z\")" },
      { codigo: "doc_pl", nombre: "Packing list" },
    ];
  }
  const lista: Paso[] = [
    ...pesoYCalidad(o, "doc_"),
    { codigo: "doc_fumigacion", nombre: quienFumiga(o) },
    { codigo: "doc_co", nombre: "Certificado de origen (Reymar)" },
    { codigo: "doc_fito", nombre: "Fitosanitario (Reymar)" },
    { codigo: "doc_bl", nombre: "BL fechado (forwarder)" },
    { codigo: "doc_pl", nombre: "Packing list" },
    { codigo: "doc_factura", nombre: "Factura Argreen" },
  ];
  if (o.silver) lista.push({ codigo: "doc_factura_silver", nombre: "Factura Silver" });
  if (pideGmo(hechos)) lista.push({ codigo: "doc_gmo", nombre: "GMO (Reymar)" });
  return lista;
}

// Los dos pasos que son una lista de documentos
export function listaDe(o: Operacion, codigo: string, hechos?: Map<string, Hito>): Paso[] | null {
  return codigo === "drafts" && !esTerrestre(o) ? drafts(o, hechos) : codigo === "originales" ? documentos(o, hechos) : null;
}

// Terrestre (Chile / Uruguay): la operatoria es más corta, sin drafts.
function pasosTerrestre(o: Operacion): Paso[] {
  const lista: Paso[] = [
    { codigo: "firma", nombre: "Contrato firmado" },
    { codigo: "etiqueta", nombre: "Etiqueta aprobada", ayuda: "Al menos 2 días antes de la carga en planta" },
  ];
  if (conAnticipo(o)) lista.push({ codigo: "anticipo", nombre: "Anticipo cobrado" });
  if (pideIp(o)) lista.push({ codigo: "ip", nombre: "IP emitido" });
  lista.push(
    { codigo: "proforma", nombre: "Proforma y apertura de embarque enviadas", ayuda: "Alerta el día antes de la carga en planta" },
    { codigo: "pe", nombre: "PE oficializado", ayuda: "Fecha de oficialización en SEGUIMIENTO (col. AB)" },
    { codigo: "camiones", nombre: "Camiones cargados" },
    { codigo: "originales", nombre: "Originales completos", ayuda: "Fito, CO, factura, MIC/CRT y PL" },
    { codigo: "cruce", nombre: "Cruce OK", ayuda: "Se marca cuando le mandamos al transporte el OK de cruce" },
    { codigo: "descarga", nombre: "Descarga en destino", ayuda: "Lo avisa el transporte por mail (conformes)" },
    pasoCobranza(o),
  );
  return lista;
}

export function pasos(o: Operacion): Paso[] {
  if (esTerrestre(o)) return pasosTerrestre(o);
  const lista: Paso[] = [
    { codigo: "firma", nombre: "Contrato firmado" },
    { codigo: "etiqueta", nombre: "Etiqueta aprobada", ayuda: "Al menos 2 días antes de la carga en planta" },
  ];
  if (conAnticipo(o)) lista.push({ codigo: "anticipo", nombre: "Anticipo cobrado" });
  if (pideIp(o)) lista.push({ codigo: "ip", nombre: "IP emitido" });
  lista.push(
    { codigo: "booking", nombre: "Booking confirmado" },
    { codigo: "proforma", nombre: "Proforma enviada", ayuda: "Alerta el día antes del consolidado" },
    { codigo: "pe", nombre: "PE oficializado", ayuda: "Fecha de oficialización en SEGUIMIENTO (col. AB)" },
    { codigo: "camiones", nombre: "Camiones cargados" },
    { codigo: "retiro", nombre: "Contenedores retirados" },
    { codigo: "consolidado", nombre: "Consolidado" },
    { codigo: "ddee_recibida", nombre: "DDEE recibida de Reymar" },
    { codigo: "ddee_enviada", nombre: "DDEE enviada al cliente" },
    { codigo: "ddee_aprobada", nombre: "DDEE aprobada", ayuda: "Antes del corte documental" },
    { codigo: "drafts", nombre: "Drafts completos", ayuda: "Se guardan en DOCUS EXPO" },
    { codigo: "draft_enviado", nombre: "Drafts enviados al cliente" },
    { codigo: "draft_aprobado", nombre: "Drafts aprobados por el cliente", ayuda: "Alerta a los 2 días sin respuesta" },
    { codigo: "originales", nombre: "Originales completos", ayuda: "Se guardan en Docus Definitivos" },
    { codigo: "scan_enviado", nombre: "Scan de originales enviado al cliente", ayuda: "Mail con el adjunto \"scan cv 26-...\"" },
    { codigo: "flete", nombre: "Pago de flete" },
  );
  const liberacion = { codigo: "liberacion_bl", nombre: "Liberación del BL" };
  const envio = { codigo: "envio_docs", nombre: "Envío de documentos" };
  const cobro = pasoCobranza(o);
  if (!liberaAlCobrar(o)) lista.push(liberacion);
  // CAD: se mandan los documentos y después se cobra. Copy docs: al revés.
  if (esCopyDocs(o)) lista.push(cobro, envio);
  else lista.push(envio, cobro);
  // Telex o impreso en destino: se libera el BL cuando el cliente pagó.
  if (liberaAlCobrar(o)) lista.push({ ...liberacion, ayuda: "Con BL telex o impreso en destino se libera cuando paga el cliente" });
  return lista;
}

// "Drafts completos" y "Originales completos" están hechos si se marcaron a mano
// (o por el scan de originales) o si están todos los documentos de la lista.
export function estaHecho(o: Operacion, codigo: string, hechos: Map<string, Hito>) {
  if (hechos.has(codigo)) return true;
  if (codigo === "scan_enviado") return scanEnviado(o, hechos);
  const lista = listaDe(o, codigo, hechos);
  return lista ? lista.every((d) => hechos.has(d.codigo)) : false;
}

// Scan de originales al cliente: el mail "scan cv 26-..." lo registra el robot como "originales"
// con fuente mail. Con originales completos antes de que existiera este paso (21/12/2026), se da
// por hecho para no reabrir operaciones viejas.
const INICIO_SCAN = "2026-12-21";
function scanEnviado(o: Operacion, hechos: Map<string, Hito>) {
  const orig = hechos.get("originales");
  if (orig?.fuente === "mail") return true;
  if (!estaHecho(o, "originales", hechos)) return false;
  const fechas = orig?.fecha
    ? [orig.fecha]
    : Array.from(hechos.values()).filter((h) => h.paso.startsWith("doc_") && h.fecha).map((h) => h.fecha as string);
  const fOrig = fechas.sort().pop();
  return !!fOrig && fOrig.slice(0, 10) < INICIO_SCAN;
}

// El paso en el que está la operación: el primero sin hacer después del último hecho.
export function pasoActual(o: Operacion, hechos: Map<string, Hito>): Paso | null {
  const lista = pasos(o);
  let ultimo = -1;
  lista.forEach((p, i) => {
    if (estaHecho(o, p.codigo, hechos)) ultimo = i;
  });
  return lista.slice(ultimo + 1).find((p) => !estaHecho(o, p.codigo, hechos)) ?? null;
}

// ============================================================
// Etapas: los pasos agrupados en 6 partes fáciles de entender
// ============================================================
export type Etapa = { codigo: string; nombre: string; icono: string; pasos: string[] };

export const ETAPAS: Etapa[] = [
  { codigo: "contrato", nombre: "Contrato", icono: "📝", pasos: ["firma", "etiqueta", "anticipo", "ip"] },
  { codigo: "reserva", nombre: "Reserva del booking", icono: "📅", pasos: ["booking"] },
  { codigo: "carga", nombre: "Carga", icono: "🚛", pasos: ["proforma", "pe", "camiones", "retiro", "consolidado", "ddee_recibida", "ddee_enviada", "ddee_aprobada"] },
  { codigo: "documentos", nombre: "Drafts", icono: "📄", pasos: ["drafts", "draft_enviado", "draft_aprobado"] },
  { codigo: "originales", nombre: "Originales, flete y BL", icono: "🚢", pasos: ["originales", "scan_enviado", "flete", "liberacion_bl", "cruce", "descarga"] },
  { codigo: "cobro", nombre: "Envío y cobro", icono: "💰", pasos: ["envio_docs", "cobranza"] },
];

// Qué se está esperando, en palabras simples (para el paso actual).
export const EN_CURSO: Record<string, string> = {
  firma: "Esperando el contrato firmado",
  etiqueta: "Falta aprobar la etiqueta",
  anticipo: "Esperando el anticipo del cliente",
  ip: "Esperando el permiso de importación (IP)",
  booking: "Falta confirmar el barco (booking)",
  camiones: "Falta cargar los camiones en planta",
  retiro: "Falta retirar los contenedores",
  consolidado: "Falta consolidar en el depósito",
  proforma: "Falta enviar la proforma",
  pe: "Falta que oficialicen el PE",
  ddee_recibida: "Esperando la DDEE de Reymar",
  ddee_enviada: "Falta reenviar la DDEE al cliente",
  ddee_aprobada: "Falta aprobar la DDEE",
  drafts: "Faltan drafts para mandarle al cliente",
  draft_enviado: "Falta mandar los drafts al cliente",
  draft_aprobado: "Esperando que el cliente apruebe los drafts",
  originales: "Faltan documentos originales",
  scan_enviado: "Falta mandarle el scan de originales al cliente",
  flete: "Falta pagar el flete",
  liberacion_bl: "Falta que liberen el BL",
  cruce: "Esperando que el camión cruce la frontera",
  descarga: "Esperando la descarga en destino",
  envio_docs: "Falta enviar los documentos",
  cobranza: "Esperando el cobro",
};

export type EstadoEtapa = "hecha" | "actual" | "pendiente";

export function etapas(o: Operacion, hechos: Map<string, Hito>) {
  const aplican = new Set(pasos(o).map((p) => p.codigo));
  const actual = pasoActual(o, hechos);
  const alCobrar = liberaAlCobrar(o);
  const terrestre = esTerrestre(o);
  const lista = ETAPAS.map((e) => {
    // Con telex o impreso en destino la liberación del BL pasa a la última etapa
    const propios =
      e.codigo === "originales" && alCobrar ? e.pasos.filter((p) => p !== "liberacion_bl")
      : e.codigo === "cobro" && alCobrar ? [...e.pasos, "liberacion_bl"]
      : e.pasos;
    const ps = propios.filter((p) => aplican.has(p));
    const listos = ps.filter((p) => estaHecho(o, p, hechos)).length;
    const nombre = terrestre && e.codigo === "originales" ? "Originales, cruce y descarga" : e.nombre;
    return { ...e, nombre, ps, total: ps.length, listos };
  });
  const iActual = actual ? lista.findIndex((e) => e.ps.includes(actual.codigo)) : lista.length;
  return lista.map(({ ps: _ps, ...e }, i) => ({
    ...e,
    estado: (i < iActual ? "hecha" : i === iActual ? "actual" : "pendiente") as EstadoEtapa,
  }));
}

export function enPalabras(o: Operacion, hechos: Map<string, Hito>) {
  const a = pasoActual(o, hechos);
  return a ? EN_CURSO[a.codigo] ?? a.nombre : "Operación terminada";
}

// Todos los pasos que se pueden marcar (para elegir en "Por confirmar").
export const PASOS_MARCABLES: Paso[] = [
  { codigo: "firma", nombre: "Contrato firmado" },
  { codigo: "etiqueta", nombre: "Etiqueta aprobada" },
  { codigo: "anticipo", nombre: "Anticipo cobrado" },
  { codigo: "ip", nombre: "IP emitido" },
  { codigo: "booking", nombre: "Booking confirmado" },
  { codigo: "camiones", nombre: "Camiones cargados" },
  { codigo: "retiro", nombre: "Contenedores retirados" },
  { codigo: "proforma", nombre: "Proforma enviada" },
  { codigo: "pe", nombre: "PE oficializado" },
  { codigo: "consolidado", nombre: "Consolidado" },
  { codigo: "ddee_recibida", nombre: "DDEE recibida de Reymar" },
  { codigo: "ddee_enviada", nombre: "DDEE enviada al cliente" },
  { codigo: "ddee_aprobada", nombre: "DDEE aprobada" },
  { codigo: "draft_enviado", nombre: "Drafts enviados al cliente" },
  { codigo: "draft_aprobado", nombre: "Drafts aprobados por el cliente" },
  { codigo: "doc_peso", nombre: "Original: peso y calidad (ISB)" },
  { codigo: "doc_calidad", nombre: "Original: certificado de calidad (Argreen)" },
  { codigo: "doc_fumigacion", nombre: "Original: fumigación (ISB)" },
  { codigo: "doc_co", nombre: "Certificado de origen (Reymar)" },
  { codigo: "doc_fito", nombre: "Fitosanitario (Reymar)" },
  { codigo: "doc_bl", nombre: "BL fechado (forwarder)" },
  { codigo: "doc_pl", nombre: "Packing list" },
  { codigo: "doc_factura", nombre: "Factura Argreen" },
  { codigo: "doc_factura_silver", nombre: "Factura Silver" },
  { codigo: "originales", nombre: "Originales completos" },
  { codigo: "flete", nombre: "Pago de flete" },
  { codigo: "liberacion_bl", nombre: "Liberación del BL" },
  { codigo: "doc_crt", nombre: "MIC/DTA y CRT (terrestre)" },
  { codigo: "bl_a_isb", nombre: "Draft del BL enviado a ISB" },
  { codigo: "analisis_modif", nombre: "Modificaciones del análisis de ISB" },
  { codigo: "draft_modif", nombre: "Cambios pedidos por el cliente en los drafts" },
  { codigo: "draft_reenviado", nombre: "Drafts reenviados con los cambios" },
  { codigo: "cruce", nombre: "Cruce OK (terrestre)" },
  { codigo: "descarga", nombre: "Descarga en destino (terrestre)" },
  { codigo: "envio_docs", nombre: "Envío de documentos" },
  { codigo: "cobranza", nombre: "Cobranza" },
];

export const NOMBRE_RESPONSABLE: Record<string, string> = {
  lourdes: "Lourdes",
  valentina: "Valentina",
};

export const NOMBRE_FUENTE: Record<string, string> = {
  manual: "a mano",
  mail: "mail",
  drive: "carpeta de Drive",
  ventas: "VENTAS",
  seguimiento: "Seguimiento",
  proyeccion: "PROYECCION CARGAS",
  pagos_fletes: "PAGOS FLETES",
  cobranzas: "COBRANZAS",
};

export function fecha(d: string | null | undefined, conAnio = false): string {
  if (!d) return "—";
  const [y, m, dd] = d.slice(0, 10).split("-");
  return conAnio ? `${dd}/${m}/${y}` : `${dd}/${m}`;
}

export function nombreOperacion(o: { cv: string; lote: string | null }) {
  return `CV ${o.cv}${o.lote ? " " + o.lote : ""}`;
}
