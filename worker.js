/**
 * TPD — passerelle Cloudflare Workers AI (vision)
 *
 * Binding requis dans Cloudflare :
 *   Variable name : AI
 *   Binding type  : Workers AI
 *
 * Modèle : @cf/meta/llama-3.2-11b-vision-instruct
 */
const MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://graffiteck-debug.github.io",
  "https://test-profil-driver.graffiteck.workers.dev"
];

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function json(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, ...JSON_HEADERS }
  });
}

function extractText(payload) {
  const parts = payload?.contents?.[0]?.parts || [];
  return parts
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function cleanModelJson(value) {
  const rawStr = typeof value === "string" ? value.trim() : JSON.stringify(value || "");
  let text = rawStr.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    JSON.parse(text);
    return text;
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const candidate = text.slice(start, end + 1);
      try {
        JSON.parse(candidate);
        return candidate;
      } catch {
        // tombe sur l'erreur détaillée ci-dessous
      }
    }
    throw new Error("JSON invalide renvoyé par l'IA : " + text.slice(0, 180));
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
        message: env.AI ? "Passerelle IA prête." : "Binding Workers AI manquant."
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
        message: env.AI ? "Passerelle IA prête." : "Binding Workers AI manquant."
      }, 200, corsHeaders);
    }

    if (request.method !== "POST") {
      return json({ error: "Méthode non autorisée." }, 405, corsHeaders);
    }

    if (!env.AI || typeof env.AI.run !== "function") {
      return json({
        error: "Binding Workers AI absent."
      }, 503, corsHeaders);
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
      return json({ error: "Image absente ou format non pris en charge." }, 400, corsHeaders);
    }

    const systemPrompt = payload?.systemInstruction?.parts
      ?.filter((part) => typeof part.text === "string")
      .map((part) => part.text)
      .join("\n") || "";

    const userPrompt = extractText(payload);

    const jsonTemplate = `{
  "categorie": "commission",
  "verdictBadge": "BADGE COURT",
  "titre": "Titre humoristique",
  "profilVisuel": "2 ou 3 détails visibles sur la photo",
  "analyse": "Paragraphe drôle et bienveillant",
  "jauges": [
    {"nom": "Nom jauge 1", "valeur": 75, "phrase": "Commentaire court"}
  ],
  "etapesLivraison": [
    "Étape 1...",
    "Étape 2...",
    "Étape 3...",
    "Étape 4...",
    "Étape 5...",
    "Étape 6...",
    "Étape 7..."
  ],
  "documentTitre": "TITRE ANNEXE",
  "documentParagraphe1": "Texte ordre de mission",
  "documentParagraphe2": "Complément",
  "expediteur": "Nom commerce",
  "lieuExpedition": "Ville (05 ou 04)",
  "destinataire": "Nom commerce",
  "lieuLivraison": "Ville (05 ou 04)",
  "marchandise": "Produits frais",
  "temperature": "+2°C à +4°C",
  "creneau": "06h00 - 08h00",
  "consigneQuai": "Consigne drôle"
}`;

    const prompt = [
      systemPrompt,
      userPrompt,
      "IMPORTANT : Réponds UNIQUEMENT par un objet JSON valide commençant par { et finissant par }, sans aucun texte avant ou après, sans balises Markdown, en suivant exactement cette structure (avec 6 objets dans jauges et 7 chaînes dans etapesLivraison) :",
      jsonTemplate
    ].filter(Boolean).join("\n\n");

    try {
      const binary = atob(imageData);
      const imageBytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        imageBytes[i] = binary.charCodeAt(i);
      }

      const result = await env.AI.run(MODEL, {
        prompt,
        image: Array.from(imageBytes),
        max_tokens: 1600,
        temperature: 0.75
      });

      const generated = result?.response ?? result?.result ?? result?.output_text ?? result;
      const modelText = cleanModelJson(generated);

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
