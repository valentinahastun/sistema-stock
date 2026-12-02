// Peso neto total de un packing list de Argreen: "Net Weight: 48.000 KGS" (punto de miles).
// Devuelve toneladas, o null si no lo encuentra.
export function netoPl(lineas: string[]): number | null {
  const texto = lineas.join("\n");
  const todos = Array.from(texto.matchAll(/net\s*weight\s*:?\s*([\d.,]+)\s*kgs?/gi));
  if (!todos.length) return null;
  const crudo = todos[todos.length - 1][1]; // el total va al final
  let kg: number;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(crudo)) kg = Number(crudo.replace(/\./g, "").replace(",", "."));
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(crudo)) kg = Number(crudo.replace(/,/g, ""));
  else kg = Number(crudo.replace(",", "."));
  if (!Number.isFinite(kg) || kg <= 0) return null;
  return Math.round(kg) / 1000;
}
