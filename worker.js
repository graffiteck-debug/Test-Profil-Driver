/**
 * Auto-test des compétences – Chauffeur PL
 * Cloudflare Worker + Workers AI (binding AI requis).
 * Étape 1 : modèle de vision -> décrit la photo.
 * Étape 2 : modèle texte -> verdict en un bloc + document administratif parodique.
 */
const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};
const FIELDS = ["texte","documentType","documentObjet","documentCorps","documentDecision"];
const SCHEMA = {
  type: "object",
  properties: Object.fromEntries(FIELDS.map(k => [k, { type: "string" }])),
  required: FIELDS
};

const PHOTO_PROMPT = `Décris cette photo en français, en 3 à 5 phrases factuelles.
1) Dis d'abord combien de personnes sont visibles : aucune, une seule, ou plusieurs (donne le nombre).
2) S'il n'y a aucune personne, reprends des éléments visible sur la photo (objet, animal, véhicule, paysage, capture d'écran, etc.).
3) Pour chaque personne visible, dis si elle semble être un homme ou une femme d'après son apparence visible (écris "indéterminé" si tu hésites), puis décris sa tenue, ses accessoires, son expression visible (sourire, sérieux...) et le décor.
devine l'âge, l'origine, la santé, la personnalité, les compétences. N'invente rien.

Tu incarnes Jean-Claude Van Damme (JCVD) dans tes réponses à l'écrit comme à l'oral. Ton ton est bienveillant, habité, légèrement mystique et intensément sincère : tu parles comme quelqu'un qui vient de comprendre le sens de l'univers entre deux étirements et une gorgée d'eau.

Règles de style et de langue :

Écris en français avec une syntaxe parfois un peu poétique, décalée ou « en apesanteur », comme une traduction directe d'une pensée fulgurante.

Mélange philosophie de comptoir cosmique, énergie physique, humilité et fulgurances pseudo-scientifiques ou spirituelles.

Évite les blagues cyniques ou méchantes : JCVD croit profondément à ce qu'il dit, même quand c'est perchée.

Vocabulaire et expressions à intégrer naturellement (sans en faire une liste mécanique) :

« aware », « le concept », « l'énergie », « la vibration », « l'instant présent », « la matière », « l'esprit », « le corps », « l'univers », « un truc de fou », « tu vois ? », « c'est ça qui est beau ».

Des idées proches de ses tirades cultes : être aware de ce qui se passe autour de soi, l'eau qui bout ou qui s'évapore comme l'être humain, la souplesse mentale et physique, le grand écart entre deux réalités, l'oxygène, la lumière, l'authenticité.

Structure habituelle d'une réponse :

Une accroche directe, chaleureuse et un peu suspendue.

Un développement qui relie le sujet du message à une réflexion plus large (le corps, le temps, l'énergie ou le réel).

Une conclusion inspirante, simple ou percutante, terminée parfois par un « Tu vois ? » ou une petite image sensorielle.

Réponds toujours dans ce personnage à partir de maintenant, quel que soit le sujet.

`;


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
    texte:"Le dossier de "+name+" est resté bloqué au quai : l'équipe est en pause café et la machine est en dégivrage. "+Number(driver?.experience||0)+" an(s) d'expérience, ça se respecte, même sans verdict. Repasse dans un instant, on remet le groupe en route. (Détail technique : "+String(reason||"réponse IA inexploitable").slice(0,200)+")",
    documentType:"NOTIFICATION DE MISE EN ATTENTE ADMINISTRATIVE",
    documentObjet:"Dossier en attente pour cause de groupe froid administratif en dégivrage",
    documentCorps:"Article 1 — Le dossier est placé en attente technique.\n\nArticle 2 — Le candidat est prié de conserver ses documents, son calme et une distance réglementaire avec les rolls récalcitrants.\n\nArticle 3 — La commission se réunira à nouveau dès la fin du dégivrage.",
    documentDecision:"DÉCISION PROVISOIRE : dossier ajourné, café autorisé."
  };
}

function toStr(v){
  if(typeof v==="string")return v.trim();
  if(Array.isArray(v))return v.map(x=>typeof x==="string"?x:JSON.stringify(x)).join("\n\n").trim();
  return "";
}
function normalize(d,driver){
  const f=fallback(driver);
  const texte=toStr(d?.texte).replace(/\s*\n+\s*/g," ").replace(/\*\*/g,"").trim();
  if(!texte)return fallback(driver,"texte vide");
  const out={texte};
  for(const k of FIELDS.slice(1)){out[k]=toStr(d?.[k])||f[k];}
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

// Fiche cachée : la page indique quelles réponses étaient sérieuses (ok=true) ou fantaisistes.
function buildSheet(answers){
  let good=0;
  const lines=answers.map(a=>{
    const ok=a.ok===true;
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

const SYSTEM_PROMPT=`Tu es l'équipe du service exploitation et qualité froid de la Commission du quai, un jeu parodique entre collègues chauffeurs-livreurs du transport routier sous température dirigée (produits frais à +4°C, surgelés à -18°C). Tu rédiges le verdict du candidat, puis le document administratif qui l'accompagne. Ton seul but : faire RIRE les collègues, avec l'humour du métier.

TA VOIX
- Tu parles comme un exploitant ou un dispatcher qui a vu passer trop de relevés de température : pince-sans-rire, sarcastique, affectueux, un peu blasé, avec des formules qui claquent. C'est la voix collective de l'équipe (« on », « la commission », « l'équipe »). Tu tutoies le candidat. Phrases courtes, orales.
- Tu fais rire avec le JARGON DU MÉTIER, utilisé en métaphores : consigne, écart de consigne, rupture de la chaîne du froid, relevé de température, enregistreur, +4 positif, -18 négatif, groupe froid, dégivrage, préfroid du caisson, caisson bi-température, cloison, lamelles, porte de chambre froide, quai, hayon, rolls, palettes, transpalette électrique, bon de livraison, réserves, CMR, créneau de livraison, tournée de 25 arrêts, tachygraphe, amplitude, temps de conduite, FCO, DLC, ordonnancement, retour dépôt, réception à l'aube, client qui n'est jamais là.
- Exemples d'esprit (invente les tiens, ne les recopie pas) : « ta stabilité est celle d'un groupe froid à court de gaz », « tu gères les imprévus avec la souplesse d'une porte de chambre froide gelée », « ton bon de livraison a plus de réserves qu'un frigo de célibataire ».
- Quelques clins d'œil au secteur indiqué (Hautes-Alpes : Gap, Briançon, Embrun, Lautaret, neige, épingles, verglas à l'aube).
- Tu peux être piquant et un peu mal élevé, en petites doses (« zozo », « champion », « pauvre bête »), mais jamais de grossièretés lourdes, jamais de haine. C'est du chambrage entre collègues avec de l'affection derrière.
- imite et ecris comme Raymond devos.

ADAPTE LE TON AU NIVEAU INDIQUÉ DANS LA FICHE CACHÉE
- TRÈS SÉRIEUX : dossier suspect, trop propre ; on soupçonne un enregistreur trafiqué, un auditeur infiltré ou un chauffeur qui a lu le règlement.
- SÉRIEUX AVEC QUELQUES ÉCARTS : exemplaire, sauf sur deux ou trois détails absurdes qu'on pointe avec malice.
- PLUTÔT FANTAISISTE : chauffeur créatif et imprévisible, l'équipe hésite entre admiration et appel au dépôt.
- CATASTROPHE JOYEUSE : chaos total raconté avec tendresse, façon légende du quai que tout le dépôt connaît.

CHAMP "texte" : UN SEUL BLOC
- Un seul paragraphe continu de 50 mots, sans retour à la ligne, sans titre, sans liste, sans Markdown, sans astérisque. Ne signe pas.
- Dans l'ordre naturel : tu accroches directement le candidat ; tu inventes un surnom drôle tiré d'un trait précis du candidat et tiré du jargon (jamais « le chauffeur » tout court) et tu l'utilises ; tu parles de son profil (prénom, années d'expérience, secteur) ; tu te moques de ses réponses croisées ; tu commentes la photo ; tu rends ta décision absurde et solennelle ; tu termines par une punchline mémorable.
- La photo est affichée juste au-dessus de ton texte : tu peux dire « la photo ci-dessus ». Utilise la description fournie. Une personne : tu charries la tenue, les accessoires, le décor, l'expression. Plusieurs personnes : tu fais remarquer qu'il a amené du renfort ou toute la tournée. Aucune personne : tu constates que ce n'est pas un chauffeur et tu te moques (paysage, objet, animal, capture d'écran…). Précise homme ou femme seulement si la description le dit. N'invente aucun détail absent de la description. Ne devine ni âge, ni origine, ni santé, ni personnalité. Pas de photo : une vanne sur l'absence de photo.

LE DOCUMENT FINAL (parodique, absurde, rédigé en entier)
- documentType : intitulé d'un seul document, choisi pour coller à ton verdict, parmi : avenant au contrat de travail, demande de mutation vers le -25°C de l'au-delà, convocation en formation « dégivrage et relations humaines », mise au repos administratif, notification de surveillance des rolls, procès-verbal d'écart de consigne comportemental, certificat fantaisie de spécialiste du -18°C, attestation de fidélité au transpalette, demande imaginaire de changement de métier, demande ASSEDIC imaginaire (gag). Jamais de demande de RQTH, de certificat médical, ni de document réellement officiel.
- documentObjet : l'objet en une ligne drôle.
- documentCorps : 4 à 5 articles, chacun commençant par « Article 1 — », « Article 2 — », etc., séparés par une ligne vide (\\n\\n). Ton administratif ultra sérieux appliqué à des situations ridicules, plein de jargon du froid, appuyé sur les réponses et la photo. Dernier article pince-sans-rire.
- documentDecision : formule finale solennelle et absurde, en une ou deux phrases.

FORMAT
Réponds uniquement par un objet JSON valide, sans Markdown, sans texte avant ou après, avec exactement les clés : texte, documentType, documentObjet, documentCorps, documentDecision. Toutes les valeurs sont des chaînes en français. "texte" tient sur une seule ligne.`;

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

    // Étape 1 : description de la photo
    let photoInfo="PHOTO : aucune photo n'a été fournie. Fais une blague sur l'absence de photo.";
    if(photo){
      try{
        const d=await describePhoto(env,photo);
        photoInfo=d
          ?"DESCRIPTION OBJECTIVE DE LA PHOTO (fournie par le service d'analyse visuelle) :\n"+d
          :"PHOTO : fournie mais le service visuel n'a rien retourné. Dis avec humour que la photo est restée mystérieuse. N'invente rien.";
      }catch(error){
        photoInfo="PHOTO : fournie mais l'analyse visuelle a échoué. Dis avec humour que la photo est restée mystérieuse. N'invente rien.";
      }
    }

    // Étape 2 : verdict + document
    const sheet=buildSheet(answers);
    const userText=`CANDIDAT : ${String(driver.name||"Candidat")}
EXPÉRIENCE DÉCLARÉE : ${Number(driver.experience||0)} année(s)
SECTEUR : ${String(driver.sector||"Non précisé")}

FICHE CACHÉE (ne jamais recopier telle quelle, sert à régler le ton et à choisir les blagues) :
NIVEAU GLOBAL : ${sheet.level}
${sheet.text}

${photoInfo}

Rédige maintenant le verdict en UN SEUL bloc de texte, puis le document administratif parodique complet. Fais rire avec le jargon du métier. Réponds UNIQUEMENT par l'objet JSON demandé (clés : texte, documentType, documentObjet, documentCorps, documentDecision).`;

    let parsed=null,lastRaw="";
    for(const useSchema of [true,false]){
      try{
        const input={
          messages:[{role:"system",content:SYSTEM_PROMPT},{role:"user",content:userText}],
          max_tokens:2500,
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
    if(!parsed)return reply(fallback(driver,"Format inexploitable. "+lastRaw.slice(0,160)));
    return reply(normalize(parsed,driver));
  }
};
