// Lee las cantidades de bolsas de un remito (texto sacado del PDF o de la foto).
// Es una lectura aproximada: busca renglones que hablen de bolsas y toma la
// cantidad del renglón. Siempre se revisa antes de guardar.

export type Remito = {
  fecha: string | null; // yyyy-mm-dd
  remito: string | null;
  lisa_25: number;
  lisa_50: number;
  bigbag: number; // 1250 kg (si el remito no dice el tamaño)
  bigbag_1000: number;
  argreen_25: number;
  renglones: string[]; // los renglones de donde salieron las cantidades (para mostrar)
};

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

// "5.000" -> 5000, "1,250" -> 1250, "960" -> 960
function entero(t: string): number {
  const limpio = t.replace(/[.,](?=\d{3}(\D|$))/g, "");
  const n = Number(limpio.replace(",", "."));
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

function tipoDeRenglon(r: string): "argreen_25" | "bigbag" | "bigbag_1000" | "lisa_50" | "lisa_25" | null {
  const hablaBolsa = /\b(bolsas?|bls|big\s*-?\s*bags?|bigbags?|maxi\s*bolsas?|bb|sacos?|envases?)\b/.test(r);
  if (!hablaBolsa) return null;
  const esBigBag = /big\s*-?\s*bags?|bigbags?|maxi\s*bolsa|\bbb\b|1[.,]?250\s*(kg|kilo)/.test(r);
  if (esBigBag && /\b1[.,]?000\s*(kg|kgs|kilo)|\b1\s*(tn|ton)\b/.test(r)) return "bigbag_1000";
  if (esBigBag) return "bigbag";
  if (/argreen|marca|impres|logo/.test(r)) return "argreen_25";
  if (/\b50\s*(kg|kgs|kilo)/.test(r)) return "lisa_50";
  return "lisa_25";
}

// La cantidad del renglón: el número que no es el tamaño de la bolsa (25/50/1250 kg),
// ni una medida (cm), ni un código largo. Si hay varios, el más grande.
function cantidadDeRenglon(r0: string): number | null {
  // medidas tipo 50x80 o 90x90x120 no son cantidades
  const r = r0.replace(/\d+([.,]\d+)?\s*x\s*\d+([.,]\d+)?(\s*x\s*\d+([.,]\d+)?)?/g, " ");
  // si termina con la unidad y un número ("UN 28"), es ese: el del principio suele ser el código
  const fin = r.trim().match(/\b(?:un|u|uni|unid|unidades|bls|bolsas)\.?\s+(\d{1,3}(?:[.,]\d{3})+|\d+)\s*$/);
  if (fin) {
    const n = entero(fin[1]);
    if (n > 0) return n;
  }
  // si el renglón empieza con un número (columna "Cantidad"), es ese
  const inicio = r.trim().match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\s*(kg|kgs|kilo|cm|mm|%))\b/);
  if (inicio) {
    const n = entero(inicio[1]);
    if (n > 0) return n;
  }
  const candidatos: number[] = [];
  const re = /(\d{1,3}(?:[.,]\d{3})+|\d+)(\s*(kg|kgs|kilo|cm|mm|x|gr|%|lts?))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(r))) {
    if (m[3]) continue; // 25 kg, 90 cm, ...
    const crudo = m[1];
    if (crudo.replace(/\D/g, "").length > 7) continue; // códigos
    const n = entero(crudo);
    if (!Number.isFinite(n) || n <= 0) continue;
    if ([25, 50, 1000, 1250].includes(n) && /\b(25|50|1000|1250)\b/.test(crudo)) {
      // "bolsas 25" sin "kg": puede ser el tamaño; solo cuenta si no hay otro número
      candidatos.push(-n);
      continue;
    }
    candidatos.push(n);
  }
  const reales = candidatos.filter((n) => n > 0);
  if (reales.length) return Math.max(...reales);
  return null;
}

export function leerRemito(lineas: string[]): Remito {
  const r: Remito = { fecha: null, remito: null, lisa_25: 0, lisa_50: 0, bigbag: 0, bigbag_1000: 0, argreen_25: 0, renglones: [] };
  const texto = lineas.map((l) => sinAcentos(l).toLowerCase());

  for (const l of texto) {
    if (!r.fecha) {
      const f = l.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
      if (f) {
        const anio = f[3].length === 2 ? `20${f[3]}` : f[3];
        r.fecha = `${anio}-${f[2].padStart(2, "0")}-${f[1].padStart(2, "0")}`;
      }
    }
    if (!r.remito) {
      const n = l.match(/\b(\d{4,5})\s*-\s*(\d{6,8})\b/) || l.match(/remito[^0-9]{0,15}(\d{4,12})/);
      if (n) r.remito = n[2] ? `${n[1]}-${n[2]}` : n[1];
    }
  }

  texto.forEach((l, i) => {
    const tipo = tipoDeRenglon(l);
    if (!tipo) return;
    const cant = cantidadDeRenglon(l.replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, ""));
    if (!cant) return;
    r[tipo] += cant;
    r.renglones.push(lineas[i].trim());
  });
  return r;
}
