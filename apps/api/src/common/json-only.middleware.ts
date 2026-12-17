import type { NextFunction, Request, Response } from "express";
import { config } from "../config";

// The upload route (POST /api/orgs/:orgId/imports) is the only one that takes multipart.
const UPLOAD_ROUTE = /^\/api\/orgs\/[^/]+\/imports\/?$/;

// CSRF hardening (spec section 8). Browsers always send Sec-Fetch-Site, so any state-changing request from
// another origin (even same-site) is refused: that covers form posts, multipart uploads and the body-less
// POSTs (validate, confirm, logout, ...) that SameSite=Lax alone would otherwise guard. No header means a
// non-browser client, which CSRF does not apply to. Requests with a body must also be JSON (a cross-site page
// cannot send application/json without a CORS preflight); multipart is accepted on the upload route alone.
// The one exception: the browser posts the upload straight to the API (Next caps proxied bodies), so that
// route also accepts same-site from WEB_ORIGIN exactly, and answers it with credentialed CORS. Every other
// route stays same-origin through the /api rewrite, so CORS is not enabled anywhere else.
export function jsonOnly(req: Request, res: Response, next: NextFunction) {
  const isUpload = UPLOAD_ROUTE.test(req.path) && (req.method === "POST" || req.method === "OPTIONS");
  const fromWeb = req.headers.origin === config.webOrigin;
  const allowCors = () => {
    res.vary("Origin");
    if (!fromWeb) return;
    res.setHeader("Access-Control-Allow-Origin", config.webOrigin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  };
  if (isUpload && req.method === "OPTIONS") {
    allowCors();
    if (fromWeb) res.setHeader("Access-Control-Allow-Methods", "POST");
    res.status(204).end();
    return;
  }
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const site = req.headers["sec-fetch-site"];
  const allowed = site === undefined || site === "same-origin" || (site === "same-site" && isUpload && fromWeb);
  if (!allowed) {
    res.status(403).json({ statusCode: 403, code: "FORBIDDEN_ORIGIN", message: "Requests must come from this site" });
    return;
  }
  if (isUpload) allowCors(); // set before the route runs, so its errors (400, 413, 429) are readable too
  const hasBody = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  const type = isUpload ? "multipart/form-data" : "application/json";
  if (!hasBody || req.is(type)) return next();
  res.status(415).json({ statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: `Content-Type must be ${type}` });
}
