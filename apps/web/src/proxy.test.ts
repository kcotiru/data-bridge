import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

const request = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, { headers: cookie ? { cookie } : {} });

describe("proxy", () => {
  it("sends / without a session cookie to a bare /login", () => {
    expect(proxy(request("/")).headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("sends a deep link without a session cookie to /login with an encoded next", () => {
    expect(proxy(request("/orgs/x?y=1")).headers.get("location")).toBe("http://localhost:3000/login?next=%2Forgs%2Fx%3Fy%3D1");
  });

  it("lets a request with the session cookie through", () => {
    const res = proxy(request("/orgs/x", "db_session=abc"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});
