/**
 * Auto-test des compétences – Chauffeur PL
 * Cloudflare Worker + Workers AI (binding AI requis).
 */
const MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};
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
function normalize(d,driver){
 const f=fallback(driver);
 const fields=["nickname","profil","analyse","observationsPhoto","decision","motif","documentType","documentObjet","documentCorps","documentDecision","verdict","conclusion"];
 const out={};for(const k of fields)out[k]=typeof d?.[k]==="string"&&d[k].trim()?d[k].trim():f[k];
 return out;
}
export default {
 async fetch(request,env){
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(request.method==="GET"&&new URL(request.url).pathname==="/health")return reply({service:"Auto-test des compétences – Chauffeur PL",model:MODEL,ready:Boolean(env.AI)});
  if(request.method!=="POST")return reply({error:"Méthode non autorisée."},405);
  if(!env.AI||typeof env.AI.run!=="function")return reply({error:"Binding Workers AI « AI » absent dans Cloudflare."},503);
  let body;try{body=await request.json();}catch{return reply({error:"Corps JSON invalide."},400);}
  const driver=body.driver||{},answers=Array.isArray(body.answers)?body.answers:[];
  if(!answers.length)return reply({error:"Les réponses au questionnaire sont absentes."},400);
  const photo=typeof body.photo==="string"&&body.photo.startsWith("data:image/")?body.photo:"";
  const systemPrompt=`Tu es le rédacteur de l'Auto-test des compétences – Chauffeur PL, une application parodique entre collègues du transport frigorifique.
Tu dois rédiger un rapport global, cohérent, vivant, piquant et drôle, en français. Tu dois CROISER les sept réponses entre elles, et non faire sept commentaires séparés. Repère les tendances, les contradictions, les priorités du candidat, son rapport déclaré à la sécurité, aux imprévus, à la traçabilité, aux clients et à l'organisation. Personnalise le texte avec son nom, son expérience déclarée et son secteur. Ne fabrique pas de réponses ni de faits professionnels.
La photo est facultative. Si elle est fournie, décris seulement 1 à 3 éléments objectivement visibles (vêtement, accessoire, décor, qualité de l'image). Ne déduis jamais de la photo l'âge, le genre, l'origine, la santé, le handicap, la personnalité, les compétences ou l'aptitude au travail.
Choisis un seul document administratif PARODIQUE adapté à la synthèse : avenant fictif au contrat, demande fictive de mutation, convocation en formation, mise au repos administratif, notification de surveillance des rolls, demande imaginaire de changement de métier, certificat fantaisie de spécialiste du quai, ou invention équivalente. Tu peux évoquer une « demande ASSEDIC imaginaire » uniquement comme gag, jamais rédiger un véritable dossier de demande d'allocation, de RQTH, un certificat médical ou un document officiel.
Le document doit être entièrement rédigé et drôle : référence inventée, objet, motifs tirés de l'analyse globale, articles numérotés, décision finale et signature fictive. Ne présente jamais le résultat comme un vrai avis RH, médical, juridique, d'embauche ou d'ouverture de droits.
AUCUNE jauge, note, score, pourcentage, classement ou analyse réponse par réponse.
Réponds uniquement par un objet JSON valide sans Markdown, sans texte avant ou après, avec exactement ces clés :
{"nickname":"Surnom","profil":"Portrait global détaillé en 1 à 2 paragraphes","analyse":"Synthèse croisée des réponses en 2 à 3 paragraphes","observationsPhoto":"Observations visibles ou indication qu'aucune photo n'a été fournie","decision":"Décision humoristique courte","motif":"Justification globale de la décision","documentType":"Intitulé du document fictif","documentObjet":"Objet administratif","documentCorps":"Document intégral avec articles numérotés et motifs détaillés","documentDecision":"Décision formelle fictive et absurde","verdict":"Verdict final mémorable","conclusion":"Conclusion personnalisée"}
Toutes les clés sont obligatoires et toutes les valeurs doivent être des chaînes de caractères.`;
  const userText=`CANDIDAT : ${String(driver.name||"Candidat")}
EXPÉRIENCE DÉCLARÉE : ${Number(driver.experience||0)} année(s)
SECTEUR : ${String(driver.sector||"Non précisé")}
RÉPONSES AUX SEPT QUESTIONS (à croiser globalement) :
${JSON.stringify(answers,null,2)}
Rédige le rapport complet et le document fictif personnalisé.
IMPORTANT : réponds UNIQUEMENT par un objet JSON valide avec les clés nickname, profil, analyse, observationsPhoto, decision, motif, documentType, documentObjet, documentCorps, documentDecision, verdict, conclusion. Toutes les valeurs sont des chaînes. Ton premier caractère doit être { et ton dernier }. Aucun texte avant ou après.`;
  let content=userText;
  if(photo){
   const match=photo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
   if(match)content=[{type:"text",text:userText},{type:"image_url",image_url:{url:photo}}];
  }
  try{
   let result;
   try{
    result=await env.AI.run(MODEL,{messages:[{role:"system",content:systemPrompt},{role:"user",content}],max_tokens:3000,temperature:0.4});
   }catch(error){
    if(String(error?.message||error).toLowerCase().includes("agree")){
     await env.AI.run(MODEL,{prompt:"agree"});
     result=await env.AI.run(MODEL,{messages:[{role:"system",content:systemPrompt},{role:"user",content}],max_tokens:3000,temperature:0.4});
    }else throw error;
   }
   const raw=result?.response??result?.result??"";
   const parsed=(raw&&typeof raw==="object")?raw:extractObject(raw);
   if(!parsed)return reply(fallback(driver,"Format inexploitable. Début de la réponse : "+String(raw).slice(0,200)));
   return reply(normalize(parsed,driver));
  }catch(error){
   return reply(fallback(driver,String(error?.message||error)));
  }
 }
};
