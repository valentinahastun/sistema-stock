// Tipo de cambio del día para el simulador:
// - oficial: Banco Nación, cotización Divisas, Dólar U.S.A, compra (www.bna.com.ar/Personas)
// - blue: dólar blue venta de finanzasargy.com (viene en los datos de la página)
// Si una fuente no responde o cambia el formato, ese valor queda en null y se carga a mano.

export type Cotizaciones = { oficial: number | null; fechaOficial: string | null; blue: number | null; blueActualizado: string | null };

const num = (t: string) => {
  const s = t.trim();
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function leerBna(html: string): { oficial: number | null; fecha: string | null } {
  const i = html.indexOf('id="divisas"');
  if (i < 0) return { oficial: null, fecha: null };
  const parte = html.slice(i, i + 6000);
  const fecha = parte.match(/class="fechaCot"[^>]*>\s*([^<]+?)\s*</)?.[1] ?? null;
  const m = parte.match(/Dolar U\.?S\.?A\.?\s*<\/td>\s*<td[^>]*>\s*([\d.,]+)\s*<\/td>/i);
  return { oficial: m ? num(m[1]) : null, fecha };
}

export function leerBlue(html: string): { blue: number | null; actualizado: string | null } {
  const t = html.replace(/&quot;/g, '"');
  const m = t.match(/"titulo":\[0,"D[oó]lar Blue"\][\s\S]{0,300}?"venta":\[0,"([\d.,]+)"\]/i);
  const u = t.match(/"titulo":\[0,"D[oó]lar Blue"\][\s\S]{0,400}?"lastUpdate":\[0,"([^"]+)"\]/i);
  return { blue: m ? num(m[1]) : null, actualizado: u?.[1] ?? null };
}

async function traer(url: string) {
  const r = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", "accept-language": "es-AR,es" },
    signal: AbortSignal.timeout(8000),
    // Sin caché: el blue cambia durante el día y se quiere el valor del momento
    cache: "no-store",
  });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

export async function cotizacionesHoy(): Promise<Cotizaciones> {
  const [bna, fa] = await Promise.allSettled([traer("https://www.bna.com.ar/Personas"), traer("https://finanzasargy.com/")]);
  const o = bna.status === "fulfilled" ? leerBna(bna.value) : { oficial: null, fecha: null };
  const b = fa.status === "fulfilled" ? leerBlue(fa.value) : { blue: null, actualizado: null };
  return { oficial: o.oficial, fechaOficial: o.fecha, blue: b.blue, blueActualizado: b.actualizado };
}
