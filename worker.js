/**
 * TPD — Proxy sécurisé Gemini pour Cloudflare Workers
 * Secret requis : GEMINI_API_KEY
 * Variable facultative : ALLOWED_ORIGIN (liste séparée par des virgules)
 */
const DEFAULT_ALLOWED_ORIGINS = [
  "https://graffiteck-debug.github.io",
  "https://test-profil-driver.graffiteck.workers.dev"
];

export default {
  async fetch(request, env) {
    const configuredOrigins = env.ALLOWED_ORIGIN
      ? env.ALLOWED_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_ALLOWED_ORIGINS;

    const origin = request.headers.get("Origin") || "";
    const isAllowedOrigin = !origin || configuredOrigins.includes(origin);
    const corsOrigin = isAllowedOrigin && origin ? origin : configuredOrigins[0];

    const corsHeaders = {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };

    if (!isAllowedOrigin) {
      return new Response("Origine non autorisée", { status: 403, headers: corsHeaders });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Les requêtes de navigation et fichiers statiques sont servies par Cloudflare Assets.
    if (request.method === "GET" && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "POST") {
      return new Response("Méthode non autorisée", { status: 405, headers: corsHeaders });
    }

    if (!env.GEMINI_API_KEY) {
      return new Response(JSON.stringify({ error: "Secret GEMINI_API_KEY manquant côté serveur." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > 10 * 1024 * 1024) {
      return new Response(JSON.stringify({ error: "Image trop volumineuse (maximum 10 Mo)." }), {
        status: 413,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Corps JSON invalide." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const imagePart = payload?.contents?.[0]?.parts?.find((part) => part.inlineData);
    const mimeType = imagePart?.inlineData?.mimeType || "";
    const imageData = imagePart?.inlineData?.data || "";
    if (!imageData || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimeType)) {
      return new Response(JSON.stringify({ error: "Image absente ou format non pris en charge." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent";
    try {
      const geminiResponse = await fetch(endpoint + "?key=" + encodeURIComponent(env.GEMINI_API_KEY), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const responseBody = await geminiResponse.text();
      return new Response(responseBody, {
        status: geminiResponse.status,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    } catch {
      return new Response(JSON.stringify({ error: "Impossible de joindre le service Gemini." }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }
  }
};
