import { createHash, timingSafeEqual } from "node:crypto";

const tokenUrl = "https://oauth2.googleapis.com/token";
const keysUrl = "https://www.googleapis.com/oauth2/v3/certs";
const tokenFields = ["client_id", "client_secret", "code", "code_verifier", "grant_type", "redirect_uri"];
const noStore = { "Cache-Control": "no-store" };
const error = (status, code) => Response.json({ error: code }, { status, headers: noStore });
const hash = (value) => createHash("sha256").update(value).digest();

async function readForm(request) {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 8192) {
      await reader.cancel();
      throw new RangeError("form too large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return new URLSearchParams(text + decoder.decode());
}

export default {
  async fetch(request, env) {
    if (!env.RELAY_SECRET || !env.GOOGLE_CLIENT_ID || !env.OAUTH_CALLBACK || !env.ORIGIN_IP) return error(503, "unconfigured");
    const authorization = request.headers.get("Authorization") ?? "";
    if (!timingSafeEqual(hash(authorization), hash(`Bearer ${env.RELAY_SECRET}`))) return error(401, "unauthorized");
    if (request.headers.get("CF-Connecting-IP") !== env.ORIGIN_IP) return error(403, "wrong_origin");

    const url = new URL(request.url);
    if (url.search || (url.pathname !== "/token" && url.pathname !== "/keys")) return error(404, "not_found");
    const token = url.pathname === "/token";
    if (request.method !== (token ? "POST" : "GET")) return error(405, "wrong_method");

    let form;
    if (token) {
      if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return error(415, "form_required");
      try { form = await readForm(request); }
      catch { return error(413, "invalid_body"); }
      if (Array.from(form.keys()).some((key) => !tokenFields.includes(key)) || tokenFields.some((key) => form.getAll(key).length !== 1 || !form.get(key))) return error(400, "invalid_form");
      if (form.get("client_id") !== env.GOOGLE_CLIENT_ID || form.get("redirect_uri") !== env.OAUTH_CALLBACK || form.get("grant_type") !== "authorization_code") return error(400, "wrong_oauth_client");
    }

    try {
      const upstream = await fetch(token ? tokenUrl : keysUrl, {
        method: request.method, body: form, redirect: "manual", signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) return error(upstream.status === 400 ? 400 : 502, "google_rejected");
      const body = await upstream.json();
      if (token && typeof body.id_token !== "string") return error(502, "missing_id_token");
      return Response.json(token ? { id_token: body.id_token } : body, { headers: noStore });
    } catch {
      return error(502, "google_unreachable");
    }
  },
};
