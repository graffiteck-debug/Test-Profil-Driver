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
const QUESTION_SCHEMA = {
  type:"object",
  properties:{questions:{type:"array",items:{type:"object",properties:{
    theme:{type:"string"},type:{type:"string",enum:["single","multi","boolean"]},
    text:{type:"string"},opts:{type:"array",items:{type:"string"}},
    good:{type:"array",items:{type:"integer"}}
  },required:["theme","type","text","opts","good"]}}},
  required:["questions"]
};
const QUESTION_PROMPT = `Tu es concepteur d'un questionnaire professionnel pour conducteurs poids lourds en livraison de produits frais et surgelés, notamment en montagne dans les départements 04 et 05.
Génère exactement 7 questions différentes à chaque appel. Choisis toi-même au hasard 7 thèmes distincts parmi : chaîne du froid, contrôle des températures, sécurité, hayon, transpalette, arrimage, chargement, palettes abîmées, traçabilité, bons de livraison, réserves, relation client, imprévus, organisation de tournée, conduite en montagne, neige, temps de conduite et de repos, tachygraphe, groupe froid, hygiène, communication avec l'exploitation, entraide, gestion des retards, accès difficiles, livraison en station.
Varie les formats : single (une bonne réponse), multi (plusieurs bonnes réponses) et boolean (deux options exactement : "Oui" et "Non"). Mélange connaissances concrètes et mises en situation. Évite les formulations répétitives et les questions trop évidentes. Les mauvaises réponses peuvent être légèrement absurdes mais ne doivent jamais encourager une pratique dangereuse.
Pour chaque question, fournis 3 ou 4 propositions (sauf boolean : exactement 2). good contient les indices à partir de zéro des réponses correctes dans opts. single et boolean ont exactement un indice correct ; multi en a 2 ou 3. Les réponses correctes doivent être objectivement défendables selon les règles de sécurité et les bonnes pratiques professionnelles.
Utilise le français clair, un ton vivant, avec quelques clins d'œil au transport frigorifique et aux routes du 04/05, sans inventer de réglementation. Ne mentionne aucune information personnelle du candidat.
Réponds uniquement en JSON avec une propriété questions contenant exactement 7 objets ayant les clés theme, type, text, opts, good.`;

const PHOTO_PROMPT = `Décris uniquement ce qui est objectivement visible sur cette image : nombre de personnes ou d’animaux, objets, véhicule, vêtements, accessoires, éléments du décor, posture générale et expression visible si elle est clairement observable.
N’infère jamais l’âge, le genre, l’origine, la santé, le handicap, la personnalité, le caractère, les compétences professionnelles ou l’aptitude au travail d’une personne. Ne fais aucune supposition sur ce qui n’est pas visible. Si l’image est floue ou ambiguë, dis-le simplement.
Réponds en français en 2 à 4 phrases concrètes, sans évaluer la personne.`;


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

async function generateQuestions(env){
  const input={messages:[{role:"system",content:QUESTION_PROMPT},{role:"user",content:"Compose un questionnaire inédit de sept questions sur sept thèmes distincts."}],max_tokens:2400,temperature:1.0,response_format:{type:"json_schema",json_schema:QUESTION_SCHEMA}};
  let result=await aiRun(env,TEXT_MODEL,input),raw=result?.response??result?.result??"";
  let parsed=(raw&&typeof raw==="object")?raw:extractObject(raw);
  if(!parsed||!Array.isArray(parsed.questions)||parsed.questions.length!==7){
    delete input.response_format;
    result=await aiRun(env,TEXT_MODEL,input);raw=result?.response??result?.result??"";
    parsed=(raw&&typeof raw==="object")?raw:extractObject(raw);
  }
  if(!parsed||!Array.isArray(parsed.questions)||parsed.questions.length!==7)throw new Error("Le modèle n'a pas fourni sept questions valides.");
  const questions=parsed.questions.map((q,i)=>{
    const type=String(q?.type||""),opts=Array.isArray(q?.opts)?q.opts.map(x=>String(x).trim()):[],good=Array.isArray(q?.good)?q.good:[];
    if(!["single","multi","boolean"].includes(type)||!String(q?.theme||"").trim()||!String(q?.text||"").trim()||opts.length<(type==="boolean"?2:3)||opts.length>4)throw new Error("Structure invalide à la question "+(i+1)+".");
    if(type==="boolean"&&(opts.length!==2||opts[0]!=="Oui"||opts[1]!=="Non"))throw new Error("Format vrai/faux invalide.");
    if(good.length<1||good.some(x=>!Number.isInteger(x)||x<0||x>=opts.length))throw new Error("Correction invalide.");
    if((type==="single"||type==="boolean")&&good.length!==1)throw new Error("Nombre de bonnes réponses invalide.");
    return {theme:String(q.theme).trim(),type,text:String(q.text).trim(),opts,good};
  });
  if(new Set(questions.map(q=>q.theme.toLowerCase())).size!==7)throw new Error("Les sept thèmes doivent être distincts.");
  return {questions};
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

const SYSTEM_PROMPT=`Tu es la Commission du quai, une équipe d'exploitation spécialisée dans le transport routier sous température dirigée (+4°C / -18°C). Tu rédiges un portrait de compétences volontairement décalé, à partir des réponses au questionnaire et des éléments visibles de la photo. Le résultat doit être drôle, inventif, bienveillant et rempli de jargon métier.

TON
- Français oral, pince-sans-rire, jeux de mots, décalages et images absurdes. Tu tutoies le candidat. Chambrage entre collègues, jamais humiliant ni discriminatoire.
- Utilise naturellement le vocabulaire du métier : quai, hayon, rolls, transpalette, palettes, bon de livraison, réserves, CMR, créneau, tournée, tachygraphe, amplitude, temps de conduite, FCO, DLC, groupe froid, dégivrage, consigne +4°C / -18°C, chambre froide, retour dépôt.
- Fais des clins d'œil aux départements 04 et 05 : Gap, Briançon, Embrun, Sisteron, Manosque, Digne-les-Bains, Tallard, Laragne, Guillestre, Barcelonnette, Chorges, Veynes, Serres, cols et stations. Tu peux citer avec naturel des acteurs connus du secteur comme Pro à Pro, Alpagel, Prenot-Guinard, Transgourmet, Tourtons du Champsaur, Ebrard, Rostain ou Les Glaces Authentiques, sans inventer de faits à leur sujet.
- N'imite aucun humoriste ni personnalité réelle. Crée tes propres formules et tes propres jeux de mots.

UTILISATION DES INFORMATIONS
- Les réponses au questionnaire sont la seule base pour décrire les réflexes et compétences professionnelles : sécurité, chaîne du froid, manutention, relation client, organisation et gestion des imprévus.
- L'expérience déclarée peut nuancer le portrait. Le prénom peut interpeller le candidat. L'âge peut uniquement servir à une petite plaisanterie sans rapport avec ses compétences.
- La photo sert uniquement à relever des éléments visibles et anodins (objet, animal, véhicule, tenue, accessoires, décor, nombre de personnes). Elle ne permet jamais d'inférer des compétences, une aptitude, un état de santé, un handicap, une personnalité, une origine, un genre ou un âge. N'en déduis aucun trait professionnel.
- Croise les réponses entre elles : ne les récite pas une par une. Fais ressortir un profil global cohérent, avec des qualités, des contradictions amusantes et des habitudes de tournée imaginées à partir des réponses.

CHAMP "texte"
- Un seul paragraphe continu de 50 à 70 mots, idéalement 60 à 65 mots. Pas de titre, pas de liste, pas de Markdown.
- Personnalise avec le prénom, l'expérience, le secteur, les réponses et, si elle existe, une observation anodine de la photo. Ne répète pas simplement les réponses mot pour mot.
- Décris les compétences de manière humoristique avec le jargon du métier. Invente un surnom professionnel amusant lié aux réponses, pas à l'apparence physique.
- Termine par une formule marquante, drôle et mémorable. Ne présente jamais ce texte comme une véritable évaluation de recrutement.

DOCUMENT FINAL
- Crée un document fictif et manifestement fantaisiste, choisi selon le profil : avenant imaginaire au contrat de travail, ordre de mission pour tournée improbable, convocation en formation « dégivrage et relations humaines », notification de surveillance des rolls, procès-verbal d'écart de consigne comportemental, certificat fantaisie de maîtrise du quai, attestation de fidélité au transpalette, mutation vers le service des livraisons impossibles ou mise en attente administrative du dossier.
- N'écris jamais de véritable certificat médical, de décision d'aptitude, de demande de RQTH, de demande d'allocation chômage ou de formulaire officiel réel.
- documentObjet : une ligne amusante et personnalisée.
- documentCorps : 4 à 5 articles numérotés (« Article 1 — », etc.), séparés par une ligne vide. Ton administratif très sérieux appliqué à des situations absurdes, avec des références au questionnaire, au métier et éventuellement au 04/05.
- documentDecision : conclusion solennelle et absurde en une ou deux phrases.

FORMAT
Réponds uniquement par un objet JSON valide, sans Markdown ni texte avant ou après, avec exactement les clés : texte, documentType, documentObjet, documentCorps, documentDecision. Toutes les valeurs sont des chaînes en français.`;

export default {
  async fetch(request,env){
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
    if(request.method==="GET"&&new URL(request.url).pathname==="/health")return reply({service:"Auto-test des compétences – Chauffeur PL",vision:VISION_MODEL,text:TEXT_MODEL,ready:Boolean(env.AI)});
    if(request.method!=="POST")return reply({error:"Méthode non autorisée."},405);
    if(!env.AI||typeof env.AI.run!=="function")return reply({error:"Binding Workers AI « AI » absent dans Cloudflare."},503);
    let body;try{body=await request.json();}catch{return reply({error:"Corps JSON invalide."},400);}
    const driver=body.driver||{};
    if(new URL(request.url).searchParams.get("mode")==="questions"){
      try{return reply(await generateQuestions(env));}
      catch(error){return reply({error:"Impossible de générer le questionnaire : "+String(error?.message||error).slice(0,240)},502);}
    }
    const answers=Array.isArray(body.answers)?body.answers:[];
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
ÂGE DÉCLARÉ : ${Number(driver.age||0)} ans (plaisanterie légère uniquement, jamais utilisé pour évaluer les compétences)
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
