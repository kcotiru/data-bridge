import { NextResponse, type NextRequest } from "next/server";

// Only checks that the session cookie exists, to skip a pointless page load. The API stays the
// authority: a stale cookie gets a 401 there and api() sends the user to /login.
export function proxy(request: NextRequest) {
  if (request.cookies.has("db_session")) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/", "/orgs/:path*", "/profile"] };
