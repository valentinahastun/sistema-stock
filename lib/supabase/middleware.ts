import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

type CookieToSet = { name: string; value: string; options: CookieOptions };

// Mantiene la sesión de Supabase viva en cada request y protege las
// páginas privadas: si no hay sesión, redirige a /login.
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims verifica la firma del token sin ir a Supabase (claves
  // asimétricas) y, si venció, lo renueva.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  const isLoginPage = request.nextUrl.pathname.startsWith("/login");
  // /auth/callback tiene que poder abrirse sin sesión: ahí se crea la
  // sesión al volver del login con Google.
  const isAuthCallback = request.nextUrl.pathname.startsWith("/auth/");
  // El robot (Apps Script) manda los packing list con su token, sin sesión
  const isRobot = request.nextUrl.pathname === "/api/pl";

  if (!user && !isLoginPage && !isAuthCallback && !isRobot) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user && isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return response;
}
