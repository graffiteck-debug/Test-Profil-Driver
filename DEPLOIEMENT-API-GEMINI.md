# Connexion sécurisée de TPD à Gemini

Le site n'envoie plus la clé API depuis le navigateur. L'appel passe par un Cloudflare Worker ; la clé Gemini est stockée comme **secret côté serveur**.

## 1. Révoquer la clé qui a été partagée

La clé précédemment collée dans une conversation doit être considérée comme compromise : révoque-la dans Google AI Studio / Google Cloud, puis crée une nouvelle clé. Ne colle jamais cette nouvelle clé dans un fichier HTML, JavaScript, GitHub ou dans une conversation.

## 2. Déployer le proxy Cloudflare

1. Crée un compte Cloudflare si nécessaire.
2. Installe Node.js puis Wrangler : `npm install -g wrangler`.
3. Connecte-toi : `wrangler login`.
4. Dans un dossier de travail, récupère le fichier `worker.js` du dépôt.
5. Déploie-le : `wrangler deploy worker.js --name tpd-gemini-proxy`.
6. Ajoute la nouvelle clé comme secret (la commande te demandera de la saisir sans l'afficher) :
   `wrangler secret put GEMINI_API_KEY --name tpd-gemini-proxy`
7. Si ton site utilise bien l'adresse GitHub Pages prévue, définis l'origine autorisée :
   `wrangler deploy worker.js --name tpd-gemini-proxy --var ALLOWED_ORIGIN:https://graffiteck-debug.github.io`

Cloudflare affiche une adresse de la forme `https://tpd-gemini-proxy.<ton-compte>.workers.dev`.

## 3. Relier le site au Worker

Dans `index.html`, remplace la valeur de `apiUrl` par l'adresse complète du Worker suivie de `/analyser`, par exemple :

```js
const apiUrl = "https://tpd-gemini-proxy.<ton-compte>.workers.dev/analyser";
```

Enregistre puis publie cette modification sur GitHub Pages.

## 4. Protéger les dépenses

Le proxy garde la clé secrète, mais un site public peut quand même être appelé par des tiers. Dans Cloudflare, configure une règle de limitation de débit (rate limiting) sur la route du Worker et surveille les quotas/coûts Google. N'active pas une clé sans restriction de quota.

## 5. Tester

- Ouvre le site publié en HTTPS.
- Charge une image JPG, PNG ou WebP de moins de 10 Mo.
- Si Gemini répond, le résultat est généré à partir de la photo.
- Si le proxy ou Gemini est indisponible, l'interface affiche désormais clairement « MODE DÉMO • IA INDISPONIBLE » ; le scénario de secours n'est pas une analyse réelle.

## Important

- Le Worker doit être déployé séparément : GitHub Pages ne peut pas exécuter ce fichier serveur.
- La clé doit exister uniquement dans le secret Cloudflare `GEMINI_API_KEY`.
- Les photos sont transmises à Google Gemini pour analyse. Évite d'utiliser des photos de personnes sans leur accord.
- TPD est une parodie : ses appréciations visuelles ne mesurent pas les compétences professionnelles et ne doivent jamais servir à une décision réelle de recrutement.
