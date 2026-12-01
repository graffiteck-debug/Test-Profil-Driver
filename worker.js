/**
 * TPD — passerelle Cloudflare Workers AI (vision)
 *
 * Binding requis dans Cloudflare :
 *   Variable name : AI
 *   Binding type  : Workers AI
 *
 * Modèle : @cf/meta/llama-3.2-11b-vision-instruct
 * Aucun secret API n'est nécessaire dans ce Worker.
 */
const MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://graffiteck-debug.github.io",
  "https://test-profil-driver.graffiteck.workers.dev"
];

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function json(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, ...JSON_HEADERS }
  });
}

function extractText(payload) {
  const parts = payload?.contents?.[0]?.parts || [];
  return parts.filter((part) => typeof part.text === "string").map((part) => part.text).join("\n");
}

function cleanModelJson(value) {
  let text = typeof value === "string" ? value.trim() : "";
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    JSON.parse(text);
    return text;
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const candidate = text.slice(start, end + 1);
      JSON.parse(candidate);
      return candidate;
    }
    throw new Error("Le modèle n'a pas renvoyé un JSON valide.");
  }
}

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
      "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };

    if (!isAllowedOrigin) {
      return new Response("Origine non autorisée", { status: 403, headers: corsHeaders });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === "GET" && new URL(request.url).pathname === "/health") {
      return json({
        service: "TPD Workers AI",
        model: MODEL,
        ready: Boolean(env.AI),
        message: env.AI ? "Passerelle IA prête." : "Binding Workers AI manquant dans les paramètres Cloudflare."
      }, 200, corsHeaders);
    }

    if (request.method === "GET" && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === "GET") {
      return json({
        service: "TPD Workers AI",
        model: MODEL,
        ready: Boolean(env.AI),
        message: env.AI ? "Passerelle IA prête." : "Binding Workers AI manquant dans les paramètres Cloudflare."
      }, 200, corsHeaders);
    }

    if (request.method !== "POST") {
      return json({ error: "Méthode non autorisée." }, 405, corsHeaders);
    }

    if (!env.AI || typeof env.AI.run !== "function") {
      return json({
        error: "Binding Workers AI absent. Ajoute le binding AI dans les paramètres du Worker Cloudflare."
      }, 503, corsHeaders);
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > 10 * 1024 * 1024) {
      return json({ error: "Image trop volumineuse (maximum 10 Mo)." }, 413, corsHeaders);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: "Corps JSON invalide." }, 400, corsHeaders);
    }

    const parts = payload?.contents?.[0]?.parts || [];
    const imagePart = parts.find((part) => part?.inlineData?.data);
    const mimeType = imagePart?.inlineData?.mimeType || "";
    const imageData = imagePart?.inlineData?.data || "";

    if (!imageData || !["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
      return json({ error: "Image absente ou format non pris en charge. Utilise JPEG, PNG ou WebP." }, 400, corsHeaders);
    }

    const systemPrompt = payload?.systemInstruction?.parts
      ?.filter((part) => typeof part.text === "string")
      .map((part) => part.text)
      .join("\n") || "";

    const userPrompt = extractText(payload);
    const schema = payload?.generationConfig?.responseSchema;
    const prompt = [
      systemPrompt,
      userPrompt,
      schema ? "Respecte précisément ce schéma de données (types et champs) : " + JSON.stringify(schema) : "",
      "Réponds uniquement avec un objet JSON valide, sans Markdown, sans préambule et sans commentaire. N'ajoute aucun champ hors schéma."
    ].filter(Boolean).join("\n\n");

    try {
      // Le modèle Vision accepte l'image encodée en base64 sous forme de data URL.
      const result = await env.AI.run(MODEL, {
        prompt,
        image: `data:${mimeType};base64,${imageData}`,
        max_tokens: 1900,
        temperature: 0.85,
        top_p: 0.9
      });

      const generated = result?.response ?? result?.result ?? result?.output_text ?? "";
      const modelText = cleanModelJson(generated);

      // On conserve le format de réponse Gemini attendu par index.html :
      // candidates[0].content.parts[0].text
      return json({
        candidates: [{ content: { parts: [{ text: modelText }] } }],
        model: MODEL,
        provider: "Cloudflare Workers AI"
      }, 200, corsHeaders);
    } catch (error) {
      return json({
        error: "Échec de l'analyse Workers AI.",
        details: String(error?.message || error).slice(0, 400)
      }, 502, corsHeaders);
    }
  }
};
