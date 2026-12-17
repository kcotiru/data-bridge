import type { NextFunction, Request, Response } from "express";

// The upload route (POST /api/orgs/:orgId/imports) is the only one that takes multipart.
const UPLOAD_ROUTE = /^\/api\/orgs\/[^/]+\/imports\/?$/;

// CSRF hardening (spec section 8): state-changing requests with a body must be JSON. A cross-site page
// cannot send application/json without a CORS preflight. multipart/form-data IS CORS-safelisted (a plain
// HTML form can send it), so it is accepted on the upload route alone; SameSite=Lax is the other layer.
// Body-less POSTs pass.
export function jsonOnly(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const hasBody = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const isUpload = req.method === "POST" && UPLOAD_ROUTE.test(req.path);
  // Browsers always send Sec-Fetch-Site; a multipart POST from another origin (even same-site) is a form CSRF.
  // No header means a non-browser client, which CSRF does not apply to.
  const site = req.headers["sec-fetch-site"];
  if (isUpload && site !== undefined && site !== "same-origin") {
    res.status(403).json({ statusCode: 403, code: "FORBIDDEN_ORIGIN", message: "Uploads must come from this site" });
    return;
  }
  const type = isUpload ? "multipart/form-data" : "application/json";
  if (!hasBody || req.is(type)) return next();
  res.status(415).json({ statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: `Content-Type must be ${type}` });
}
