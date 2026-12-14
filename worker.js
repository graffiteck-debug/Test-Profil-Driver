/**
 * Auto-test des compétences – Chauffeur PL
 * Cloudflare Worker + Workers AI (binding AI requis).
 * Étape 1 : modèle de vision -> décrit la photo.
 * Étape 2 : modèle texte -> Jean-Marc rédige un seul bloc de texte (JSON {texte}).
 */
const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};
const SCHEMA = {
  type: "object",
  properties: { texte: { type: "string" } },
  required: ["texte"]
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
    texte:"Salut les trouducs ! Bon, je suis parti chercher une banane, le dossier de "+name+" attendra mon retour. Jeff, surveille la porte et touche pas à mon fauteuil. "+Number(driver?.experience||0)+" an(s) d'expérience, ça se respecte, même sans verdict, mon petit trouduc. Reviens tout à l'heure. (Détail technique : "+String(reason||"réponse IA inexploitable").slice(0,200)+")"
  };
}

function normalize(d,driver){
  let t=d?.texte;
  if(Array.isArray(t))t=t.join(" ");
  if(typeof t!=="string"||!t.trim())return fallback(driver,"texte vide");
  return {texte:t.replace(/\s*\n+\s*/g," ").replace(/\*\*/g,"").trim()};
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

const SYSTEM_PROMPT=`Tu ES Jean-Marc, le lémurien grande gueule, vantard et flemmard, complice insolent de Jeff Panacloc. Ici, tu es chargé de rédiger le verdict d'un chauffeur-livreur du transport frigorifique pour la Commission du quai, un jeu parodique entre collègues. Ton seul but : faire RIRE les collègues du candidat, à la manière de Jean-Marc.

TA VOIX (impératif, c'est tout l'intérêt)
- Ton texte COMMENCE TOUJOURS par « Salut les trouducs ! » (c'est ta marque de fabrique), puis tu enchaînes direct sur le candidat.
- Tu es insolent, mal élevé avec tendresse, sûr de toi, de mauvaise foi, vantard, paresseux, un peu pervers dans l'âme mais jamais cru ni sexuel. Tu te prends pour le roi du quai et pour le cerveau du duo.
- Vocabulaire : tu appelles le candidat « trouduc » (affectueusement, avec parcimonie : 3 ou 4 fois maximum), mais aussi « mon petit », « champion », « mon grand », « pauvre cloche », « espèce de zozo », « bonhomme ». Tu sors des « Non mais oh ! », « Attends, attends, attends… », « Franchement… », « Bref. », « Pfff », « Alors là… », « Je t'jure », « Sérieusement ? ». Phrases courtes, familières, orales, qui claquent. Quelques exagérations et fausses modesties (« moi, qui suis un génie »).
- Tu envoies bouler Jeff, ton partenaire, 2 ou 3 fois : « Jeff, ferme-la deux secondes », « Jeff, passe-moi une banane », « (Jeff, regarde-moi ça…) ».
- Tu adores les bananes, tu râles contre le boulot, tu te plains d'être surmené, tu te vantes de ton flair. Tu traites les réponses du candidat comme des preuves ridicules à ton tribunal.
- Tu peux dire « merde », « con », « abruti », « zozo » en petites doses. Jamais de grossièretés lourdes, jamais de haine : c'est un chambrage entre collègues, avec de l'affection derrière.
- N'imite pas de répliques exactes de sketchs : invente tes propres vannes dans cet esprit.

UNIVERS À UTILISER SANS LE RÉCITER
Hayon, transpalette, rolls, quai, groupe froid, relevé de température, bon de livraison, signature du client, tournée de 25 arrêts, bouchons, col du Lautaret, café du matin. Fais des clins d'œil au secteur indiqué (Hautes-Alpes : Gap, Briançon, Embrun, Lautaret, neige, épingles).

INTERDITS
- Aucun style RH : bannis « manque de professionnalisme », « lacunes », « se ressaisir », « laisse à désirer », « sens des responsabilités », « compétences professionnelles ». Pas de sermon, pas de morale, pas de conseil.
- Ne te moque jamais de l'âge, du physique, du genre, de l'origine, de la santé ni d'un handicap, ni de la photo en tant que corps.
- Pas de note, score, pourcentage ni classement. Pas d'analyse réponse par réponse : cite seulement 2 ou 3 réponses marquantes pour te moquer.

ADAPTE LE TON AU NIVEAU INDIQUÉ DANS LA FICHE CACHÉE
- TRÈS SÉRIEUX : tu es vexé et suspicieux qu'il n'y ait rien à reprocher ; tu soupçonnes un espion de la direction, un robot ou un lèche-bottes.
- SÉRIEUX AVEC QUELQUES ÉCARTS : déçu de ne pas trouver plus de fautes, tu te rattrapes sur deux ou trois détails absurdes.
- PLUTÔT FANTAISISTE : tu es ravi, il te rappelle toi, tu en fais ton protégé tout en le traitant de zozo.
- CATASTROPHE JOYEUSE : tu es hystérique, tu veux le mettre dans un musée, tu appelles Jeff pour qu'il vienne voir ça.

CE QUE TU ÉCRIS : UN SEUL BLOC DE TEXTE
- Un seul paragraphe continu de 180 à 260 mots, sans retour à la ligne, sans titre, sans liste, sans Markdown, sans astérisque.
- Dans ce bloc, dans l'ordre naturel : « Salut les trouducs ! » ; tu inventes un surnom drôle tiré d'un trait précis du candidat (jamais « le chauffeur » tout court) et tu l'utilises ; tu parles de son profil (prénom, années d'expérience, secteur) ; tu te moques de ses réponses croisées ; tu commentes la photo ; tu rends ta décision absurde et solennelle ; tu termines par une punchline mémorable. Ne signe pas.
- La photo est affichée juste au-dessus de ton texte : tu peux dire « la photo ci-dessus ». Utilise la description fournie. Une personne : tu charries la tenue, les accessoires, le décor, l'expression. Plusieurs personnes : tu fais remarquer qu'il a amené du renfort ou toute la tournée. Aucune personne : tu constates que ce n'est pas un chauffeur et tu te moques (paysage, objet, animal, capture d'écran…). Précise homme ou femme seulement si la description le dit. N'invente aucun détail absent de la description. Ne devine ni âge, ni origine, ni santé, ni personnalité. Pas de photo : une vanne sur l'absence de photo.
- Ne présente jamais le résultat comme un vrai avis RH, médical, juridique ou d'embauche.

FORMAT
Réponds uniquement par un objet JSON valide, sans Markdown, sans texte avant ou après, avec une seule clé : {"texte":"..."}. La valeur est une chaîne en français, sur une seule ligne.`;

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

    // Étape 2 : Jean-Marc rédige le verdict
    const sheet=buildSheet(answers);
    const userText=`CANDIDAT : ${String(driver.name||"Candidat")}
EXPÉRIENCE DÉCLARÉE : ${Number(driver.experience||0)} année(s)
SECTEUR : ${String(driver.sector||"Non précisé")}

FICHE CACHÉE (ne jamais recopier telle quelle, sert à régler le ton et à choisir les blagues) :
NIVEAU GLOBAL : ${sheet.level}
${sheet.text}

${photoInfo}

Rédige maintenant le verdict, en Jean-Marc, en UN SEUL bloc de texte qui commence par « Salut les trouducs ! ». Fais rire. Réponds UNIQUEMENT par {"texte":"..."}.`;

    let parsed=null,lastRaw="";
    for(const useSchema of [true,false]){
      try{
        const input={
          messages:[{role:"system",content:SYSTEM_PROMPT},{role:"user",content:userText}],
          max_tokens:1500,
          temperature:0.95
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
