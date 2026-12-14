/**
 * Auto-test des compétences – Chauffeur PL
 * Cloudflare Worker + Workers AI (binding AI requis).
 * Étape 1 : modèle de vision -> décrit la photo.
 * Étape 2 : modèle texte -> rédige le rapport JSON, drôle.
 */
const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};
const FIELDS = ["nickname","profil","analyse","observationsPhoto","decision","motif","documentType","documentObjet","documentCorps","documentDecision","verdict","conclusion"];
const SCHEMA = {
  type: "object",
  properties: Object.fromEntries(FIELDS.map(k => [k, { type: "string" }])),
  required: FIELDS
};

// Réponses "sérieuses" du questionnaire (sert uniquement à régler le ton de l'humour).
const GOOD_SINGLE = new Set([
  "Je signale l'écart et applique la procédure de traçabilité.",
  "Je contacte l'exploitation et attends les consignes adaptées.",
  "Vérifier les documents et faire confirmer les réserves éventuelles.",
  "Je reste calme, factuel et je sollicite l'exploitation si nécessaire.",
  "Oui"
]);
const GOOD_MULTI = new Set([
  "Informer l'exploitation de la situation.",
  "Respecter les règles de sécurité et de température.",
  "Garder une trace des incidents et des réserves."
]);
const BAD_MULTI = "Improviser une modification de livraison sans accord.";

const PHOTO_PROMPT = `Décris cette photo en français, en 3 à 5 phrases factuelles.
1) Dis d'abord combien de personnes sont visibles : aucune, une seule, ou plusieurs (donne le nombre).
2) S'il n'y a aucune personne, dis précisément ce que montre la photo (objet, animal, véhicule, paysage, capture d'écran, etc.).
3) Pour chaque personne visible, dis si elle semble être un homme ou une femme d'après son apparence visible (écris "indéterminé" si tu hésites), puis décris sa tenue, ses accessoires, son expression visible (sourire, sérieux...) et le décor.
Ne devine ni l'âge, ni l'origine, ni la santé, ni la personnalité, ni les compétences. N'invente rien.`;

function reply(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...CORS}});}

// Lit un JSON même si le modèle a mis des "\" parasites ou des retours à la ligne mal échappés.
function parseLoose(t){
  try{return JSON.parse(t);}catch{}
  let o="",inS=false;
  for(let i=0;i<t.length;i++){
    const c=t[i];
    if(inS){
      if(c==="\\"){
        const n=t[i+1];
        if(n!==undefined&&'"\\/bfnrtu'.includes(n)){o+=c+n;i++;}
      }
      else if(c==='"'){o+=c;inS=false;}
      else if(c==="\n"){o+="\\n";}
      else if(c==="\r"){}
      else if(c==="\t"){o+="\\t";}
      else o+=c;
    }else{
      if(c==="\\"){
        const n=t[i+1];
        if(n==="n"||n==="r"||n==="t")i++;
      }
      else{o+=c;if(c==='"')inS=true;}
    }
  }
  try{return JSON.parse(o);}catch{return null;}
}

function extractObject(raw){
  if(typeof raw!=="string")return null;
  const s=raw.replace(/```json/gi,"").replace(/```/g,"").trim();
  const start=s.indexOf("{");if(start<0)return null;
  let depth=0,inString=false,escape=false;
  for(let i=start;i<s.length;i++){
    const c=s[i];
    if(inString){if(escape)escape=false;else if(c==="\\")escape=true;else if(c==='"')inString=false;continue;}
    if(c==='"')inString=true;else if(c==="{")depth++;else if(c==="}"&&--depth===0){return parseLoose(s.slice(start,i+1));}
  }
  return null;
}

function fallback(driver,reason){
 const name=String(driver?.name||"Candidat");
 return {
  nickname:"Le candidat en instance de tamponnage",
  profil:"Le dossier de "+name+" présente un mélange intéressant de bonne volonté, de contraintes de tournée et de négociations plus ou moins cordiales avec l'administration du quai. L'expérience déclarée de "+Number(driver?.experience||0)+" an(s) est prise en compte, sans permettre à elle seule de conclure à une maîtrise universelle du transpalette.",
  analyse:"Le service de rédaction automatique n'a pas réussi à produire son analyse globale. Aucun jugement n'est donc porté sur les réponses. La commission demande une nouvelle délibération lorsque le serveur aura terminé sa pause.",
  observationsPhoto:driver?.photo?"La photo a été reçue, mais aucune observation n'a pu être générée.":"Aucune photographie n'a été jointe au dossier.",
  decision:"DÉLIBÉRATION AJOURNÉE",
  motif:"Le rapport automatique est momentanément indisponible.",
  documentType:"NOTIFICATION DE MISE EN ATTENTE ADMINISTRATIVE",
  documentObjet:"Mise en attente du dossier pour cause de serveur en pause café",
  documentCorps:"Article 1 — Le dossier est placé en attente technique.\n\nArticle 2 — Le candidat est prié de conserver ses documents, son calme et une distance réglementaire avec les rolls récalcitrants.\n\nArticle 3 — La commission se réunira à nouveau dès que le serveur aura terminé sa pause.",
  documentDecision:"DÉCISION PROVISOIRE : dossier ajourné, café autorisé.",
  verdict:"Le dossier est en attente, mais le café est validé.",
  conclusion:"Détail technique : "+String(reason||"format de réponse IA inexploitable").slice(0,240)
 };
}

function toStr(v){
  if(typeof v==="string")return v.trim();
  if(Array.isArray(v))return v.map(x=>typeof x==="string"?x:JSON.stringify(x)).join("\n\n").trim();
  return "";
}
function normalize(d,driver){
 const f=fallback(driver);
 const out={};
 for(const k of FIELDS){const v=toStr(d?.[k]);out[k]=v||f[k];}
 return out;
}

async function aiRun(env,model,input){
  try{return await env.AI.run(model,input);}
  catch(error){
    if(String(error?.message||error).toLowerCase().includes("agree")){
      await env.AI.run(model,{prompt:"agree"});
      return await env.AI.run(model,input);
    }
    throw error;
  }
}

async function describePhoto(env,photo){
  const result=await aiRun(env,VISION_MODEL,{
    messages:[{role:"user",content:[{type:"text",text:PHOTO_PROMPT},{type:"image_url",image_url:{url:photo}}]}],
    max_tokens:500,
    temperature:0.2
  });
  const t=result?.response??result?.result??"";
  return typeof t==="string"?t.trim():"";
}

// Fiche cachée : repère les réponses sérieuses / fantaisistes pour régler l'humour.
function buildSheet(answers){
  let good=0;
  const lines=answers.map(a=>{
    let ok;
    if(Array.isArray(a.answer)){
      ok=a.answer.length>0&&!a.answer.includes(BAD_MULTI)&&a.answer.every(x=>GOOD_MULTI.has(x))&&a.answer.length===3;
    }else{
      ok=GOOD_SINGLE.has(a.answer);
    }
    if(ok)good++;
    const shown=Array.isArray(a.answer)?a.answer.join(" + "):a.answer;
    return "- "+a.theme+" : "+(ok?"SÉRIEUX":"FANTAISISTE")+" → a choisi : "+shown;
  });
  const n=answers.length||1;
  let level;
  if(good>=n-1)level="TRÈS SÉRIEUX (presque suspect)";
  else if(good>=Math.ceil(n*0.6))level="SÉRIEUX AVEC QUELQUES ÉCARTS";
  else if(good>=2)level="PLUTÔT FANTAISISTE";
  else level="CATASTROPHE JOYEUSE";
  return {level,text:lines.join("\n")};
}

const SYSTEM_PROMPT=`Tu es le plume du service des délibérations de la Commission du quai, un jeu parodique entre collègues chauffeurs-livreurs du transport frigorifique. Ton seul but : faire RIRE les collègues du candidat. Écris comme un collègue de quai qui chambre avec affection, pas comme un rapport RH.

STYLE OBLIGATOIRE
- Phrases courtes, rythmées, images concrètes, exagérations, chutes. Du comique de situation, de l'administration absurde prise très au sérieux, des fausses solennités.
- Univers à utiliser sans le réciter : hayon, transpalette, rolls, quai, groupe froid, relevé de température, bon de livraison, signature du client, tournée de 25 arrêts, bouchons, col du Lautaret, café du matin, chauffeur qui a le dernier mot avec le frigo. Utilise des clins d'œil au secteur indiqué (Hautes-Alpes : Gap, Briançon, Embrun, Lautaret, neige, épingles).
- Taquine avec tendresse. Jamais méchant, jamais humiliant, jamais de sermon, jamais de morale.
- INTERDIT d'écrire comme un RH : bannis les expressions « manque de professionnalisme », « lacunes », « se ressaisir », « laisse à désirer », « sens des responsabilités », « compétences professionnelles ».
- Ne te moque jamais de l'âge, du physique, du genre, de l'origine, de la santé ni d'un handicap.
- Pas de note, score, pourcentage ni classement. Pas d'analyse réponse par réponse. Mais tu peux citer 2 ou 3 réponses marquantes (les plus drôles) pour taquiner, jamais toutes.

ADAPTE LE TON AU NIVEAU INDIQUÉ DANS LA FICHE CACHÉE
- TRÈS SÉRIEUX : félicitations absurdement excessives, la commission soupçonne un employé du mois, un robot ou un espion de la direction.
- SÉRIEUX AVEC QUELQUES ÉCARTS : exemplaire sauf sur un ou deux détails absurdes, qu'on pointe avec malice.
- PLUTÔT FANTAISISTE : chauffeur créatif, libre, imprévisible, la commission est partagée entre inquiétude et admiration.
- CATASTROPHE JOYEUSE : chaos total raconté avec tendresse, comme une légende du quai que tout le monde connaît.

CONTENU DES CHAMPS
- nickname : surnom inventif et drôle, tiré d'un trait précis du candidat (ex. « Le Sphinx du Hayon », « Docteur Transpalette »). Jamais « le chauffeur » tout court.
- profil : 2 petits paragraphes percutants, avec le prénom, les années d'expérience et le secteur.
- analyse : 2 petits paragraphes qui croisent les réponses : contradictions comiques, tendance générale, une théorie absurde sur sa personnalité de chauffeur.
- observationsPhoto : utilise la description de la photo fournie, en 2 à 4 phrases comiques. Une seule personne : taquine la tenue, les accessoires, le décor, l'expression. Plusieurs personnes : la commission remarque qu'il a amené du renfort ou toute la tournée. Aucune personne : la commission constate que ce n'est pas un chauffeur, et se moque gentiment (paysage, objet, animal, capture d'écran...). Précise homme ou femme seulement si la description le dit. N'invente aucun détail absent de la description. Ne devine ni âge, ni origine, ni santé, ni personnalité. Pas de photo : une blague sur l'absence de photo.
- decision : décision courte, drôle, en majuscules ou presque.
- motif : justification pompeuse et absurde en 2 ou 3 phrases.
- documentType : intitulé administratif parodique précis et drôle. Choisis parmi (ou invente l'équivalent) : avenant fictif au contrat, mutation vers le rayon surgelés de l'au-delà, convocation en formation « le hayon pour les nuls », mise au repos administratif, notification de surveillance des rolls, certificat fantaisie de spécialiste du quai, attestation de fidélité au transpalette, demande imaginaire de changement de métier.
- documentObjet : objet administratif drôle d'une ligne.
- documentCorps : 4 à 5 articles numérotés, séparés par des lignes vides, ton administratif ultra sérieux appliqué à des situations ridicules. Ex. « Article 2 — Le transpalette est reconnu comme collègue à part entière et pourra prétendre à une pause. ». Les articles s'appuient sur les réponses et la photo. Termine par un dernier article pince-sans-rire.
- documentDecision : formule finale solennelle et absurde.
- verdict : phrase finale mémorable, une vraie punchline.
- conclusion : 2 ou 3 phrases chaleureuses et drôles qui donnent envie de rejouer.

Tu peux évoquer une demande ASSEDIC imaginaire uniquement comme gag. Jamais de vrai document de demande d'allocation, de RQTH, de certificat médical ni de document officiel. Ne présente jamais le résultat comme un vrai avis RH, médical, juridique ou d'embauche.

FORMAT
Réponds uniquement par un objet JSON valide, sans Markdown, sans texte avant ou après, avec exactement ces clés : nickname, profil, analyse, observationsPhoto, decision, motif, documentType, documentObjet, documentCorps, documentDecision, verdict, conclusion. Toutes les valeurs sont des chaînes de caractères. Le texte est en français.`;

export default {
 async fetch(request,env){
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(request.method==="GET"&&new URL(request.url).pathname==="/health")return reply({service:"Auto-test des compétences – Chauffeur PL",vision:VISION_MODEL,text:TEXT_MODEL,ready:Boolean(env.AI)});
  if(request.method!=="POST")return reply({error:"Méthode non autorisée."},405);
  if(!env.AI||typeof env.AI.run!=="function")return reply({error:"Binding Workers AI « AI » absent dans Cloudflare."},503);
  let body;try{body=await request.json();}catch{return reply({error:"Corps JSON invalide."},400);}
  const driver=body.driver||{},answers=Array.isArray(body.answers)?body.answers:[];
  if(!answers.length)return reply({error:"Les réponses au questionnaire sont absentes."},400);
  const photo=typeof body.photo==="string"&&body.photo.startsWith("data:image/")?body.photo:"";
  const driverInfo={...driver,photo:photo?1:0};

  // Étape 1 : description de la photo
  let photoInfo="PHOTO : aucune photo n'a été fournie. Fais une blague sur l'absence de photo dans observationsPhoto.";
  if(photo){
    try{
      const d=await describePhoto(env,photo);
      photoInfo=d
        ?"DESCRIPTION OBJECTIVE DE LA PHOTO (fournie par le service d'analyse visuelle) :\n"+d
        :"PHOTO : fournie mais le service visuel n'a rien retourné. Écris dans observationsPhoto, avec humour, que la photo est restée mystérieuse. N'invente rien.";
    }catch(error){
      photoInfo="PHOTO : fournie mais l'analyse visuelle a échoué. Écris dans observationsPhoto, avec humour, que la photo est restée mystérieuse. N'invente rien.";
    }
  }

  // Étape 2 : rédaction du rapport
  const sheet=buildSheet(answers);
  const userText=`CANDIDAT : ${String(driver.name||"Candidat")}
EXPÉRIENCE DÉCLARÉE : ${Number(driver.experience||0)} année(s)
SECTEUR : ${String(driver.sector||"Non précisé")}

FICHE CACHÉE (ne jamais recopier telle quelle, sert à régler le ton et à choisir les blagues) :
NIVEAU GLOBAL : ${sheet.level}
${sheet.text}

${photoInfo}

Rédige maintenant le rapport complet et le document fictif. Fais rire. Réponds UNIQUEMENT par l'objet JSON demandé : premier caractère {, dernier caractère }.`;

  let parsed=null,lastRaw="";
  for(const useSchema of [true,false]){
    try{
      const input={
        messages:[{role:"system",content:SYSTEM_PROMPT},{role:"user",content:userText}],
        max_tokens:3500,
        temperature:0.9
      };
      if(useSchema)input.response_format={type:"json_schema",json_schema:SCHEMA};
      const result=await aiRun(env,TEXT_MODEL,input);
      const raw=result?.response??result?.result??"";
      lastRaw=typeof raw==="string"?raw:JSON.stringify(raw);
      parsed=(raw&&typeof raw==="object")?raw:extractObject(raw);
      if(parsed)break;
    }catch(error){
      lastRaw="Erreur : "+String(error?.message||error);
    }
  }
  if(!parsed)return reply(fallback(driverInfo,"Format inexploitable. "+lastRaw.slice(0,200)));
  return reply(normalize(parsed,driverInfo));
 }
};
