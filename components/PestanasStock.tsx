import Link from "next/link";

// Stock se divide en dos: la mercadería y las bolsas vacías
export default function PestanasStock({ activa }: { activa: "mercaderia" | "bolsas" }) {
  const pestana = (clave: "mercaderia" | "bolsas", href: string, texto: string) => (
    <Link
      href={href}
      className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
        activa === clave ? "border-brand-green text-brand-navy" : "border-transparent text-gray-500 hover:text-brand-navy"
      }`}
    >
      {texto}
    </Link>
  );
  return (
    <div className="flex border-b border-gray-200 mb-4">
      {pestana("mercaderia", "/stock", "Mercadería")}
      {pestana("bolsas", "/bolsas", "Bolsas")}
    </div>
  );
}
