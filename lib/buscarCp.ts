// "2091", "00002091" o "00000-00002091": coincide si los dígitos buscados están en el N° de CP
export function coincideCp(numeroCp: string | null | undefined, buscado: string | undefined): boolean {
  const b = (buscado ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!b) return true;
  const n = (numeroCp ?? "").replace(/\D/g, "");
  return n.includes(b);
}
