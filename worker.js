/**
 * Auto-test des compétences – Chauffeur PL
 * Cloudflare Worker + Workers AI (binding AI requis).
 * Étape 1 : modèle de vision -> décrit la photo.
 * Étape 2 : modèle texte -> rédige le rapport JSON.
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
  let photoInfo="Aucune photo n'a été fournie. Écris dans observationsPhoto qu'aucune photographie n'a été jointe au dossier.";
  if(photo){
    try{
      const d=await describePhoto(env,photo);
      photoInfo=d
        ?"DESCRIPTION OBJECTIVE DE LA PHOTO (fournie par le service d'analyse visuelle) :\n"+d
        :"La photo a été fournie mais le service visuel n'a rien retourné. Écris dans observationsPhoto qu'aucune observation n'a pu être faite. N'invente rien.";
    }catch(error){
      photoInfo="La photo a été fournie mais l'analyse visuelle a échoué ("+String(error?.message||error).slice(0,120)+"). Écris dans observationsPhoto qu'aucune observation n'a pu être faite. N'invente rien.";
    }
  }

  // Étape 2 : rédaction du rapport
  const systemPrompt=`Tu es le rédacteur de l'Auto-test des compétences – Chauffeur PL, une application parodique entre collègues du transport frigorifique.
Tu dois rédiger un rapport global, cohérent, vivant, piquant et drôle, en français. Tu dois CROISER les sept réponses entre elles, et non faire sept commentaires séparés. Repère les tendances, les contradictions, les priorités du candidat, son rapport déclaré à la sécurité, aux imprévus, à la traçabilité, aux clients et à l'organisation. Personnalise le texte avec son nom, son expérience déclarée et son secteur. Ne fabrique pas de réponses ni de faits professionnels.
PHOTO : une description objective de la photo t'est fournie dans le message. Dans observationsPhoto, reprends-la fidèlement en 2 à 4 phrases pleines d'humour : nombre de personnes (ou absence de personne), homme ou femme apparent quand c'est indiqué, tenue, accessoires, décor. Si la photo ne montre aucune personne, dis-le avec humour (par exemple : la commission constate que ce n'est pas un chauffeur). S'il y a plusieurs personnes, signale avec humour que la commission note la présence de plusieurs candidats. N'invente aucun détail qui ne figure pas dans la description. Ne déduis jamais de la photo l'âge, l'origine, la santé, le handicap, la personnalité, les compétences ou l'aptitude au travail.
Choisis un seul document administratif PARODIQUE adapté à la synthèse : avenant fictif au contrat, demande fictive de mutation, convocation en formation, mise au repos administratif, notification de surveillance des rolls, demande imaginaire de changement de métier, certificat fantaisie de spécialiste du quai, ou invention équivalente. Tu peux évoquer une « demande ASSEDIC imaginaire » uniquement comme gag, jamais rédiger un véritable dossier de demande d'allocation, de RQTH, un certificat médical ou un document officiel.
Le document doit être entièrement rédigé et drôle : référence inventée, objet, motifs tirés de l'analyse globale, articles numérotés, décision finale et signature fictive. Ne présente jamais le résultat comme un vrai avis RH, médical, juridique, d'embauche ou d'ouverture de droits.
AUCUNE jauge, note, score, pourcentage, classement ou analyse réponse par réponse.
Réponds uniquement par un objet JSON valide sans Markdown, sans texte avant ou après, avec exactement ces clés :
{"nickname":"Surnom","profil":"Portrait global détaillé en 1 à 2 paragraphes","analyse":"Synthèse croisée des réponses en 2 à 3 paragraphes","observationsPhoto":"Observations de la photo ou indication qu'aucune photo n'a été fournie","decision":"Décision humoristique courte","motif":"Justification globale de la décision","documentType":"Intitulé du document fictif","documentObjet":"Objet administratif","documentCorps":"Document intégral avec articles numérotés et motifs détaillés","documentDecision":"Décision formelle fictive et absurde","verdict":"Verdict final mémorable","conclusion":"Conclusion personnalisée"}
Toutes les clés sont obligatoires et toutes les valeurs doivent être des chaînes de caractères.`;
  const userText=`CANDIDAT : ${String(driver.name||"Candidat")}
EXPÉRIENCE DÉCLARÉE : ${Number(driver.experience||0)} année(s)
SECTEUR : ${String(driver.sector||"Non précisé")}
RÉPONSES AUX SEPT QUESTIONS (à croiser globalement) :
${JSON.stringify(answers,null,2)}

${photoInfo}

Rédige le rapport complet et le document fictif personnalisé.
IMPORTANT : réponds UNIQUEMENT par un objet JSON valide avec les clés nickname, profil, analyse, observationsPhoto, decision, motif, documentType, documentObjet, documentCorps, documentDecision, verdict, conclusion. Toutes les valeurs sont des chaînes. Ton premier caractère doit être { et ton dernier }. Aucun texte avant ou après.`;

  let parsed=null,lastRaw="";
  for(const useSchema of [true,false]){
    try{
      const input={
        messages:[{role:"system",content:systemPrompt},{role:"user",content:userText}],
        max_tokens:3000,
        temperature:0.7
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
