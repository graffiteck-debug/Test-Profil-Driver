# Déploiement — Auto-test des compétences Chauffeur PL

Le projet utilise un Cloudflare Worker avec Workers AI. Aucune clé Gemini n'est requise et aucune clé secrète ne doit être placée dans le navigateur ou dans GitHub.

## Fichiers
- `index.html` : interface et questionnaire.
- `worker.js` : endpoint IA et génération du rapport.
- `wrangler.jsonc` : configuration du Worker et binding Workers AI nommé `AI`.

## Déploiement
1. Dans Cloudflare, ouvrir **Workers & Pages** et sélectionner le Worker `test-profil-driver`.
2. Vérifier dans **Settings → Bindings** que le binding **Workers AI** porte exactement le nom `AI`.
3. Déployer la branche `main` de ce dépôt si GitHub integration/Workers Builds est configuré. Sinon, récupérer le dépôt puis lancer `npx wrangler deploy` depuis son dossier.
4. Si Cloudflare demande l'acceptation des conditions du modèle Meta, effectuer cette validation depuis le tableau de bord Cloudflare.
5. Vérifier l'endpoint de santé : `https://test-profil-driver.graffiteck.workers.dev/health`. La réponse doit contenir `"ready": true`.
6. Ouvrir le site à la racine du Worker : `https://test-profil-driver.graffiteck.workers.dev/`.

## Fonctionnement
La page envoie au Worker le nom/pseudonyme, l'expérience déclarée, le secteur, les sept réponses et, si elle existe, une photo compressée. Le Worker renvoie un portrait global, une synthèse croisée, des observations visuelles limitées, une décision fictive et un document administratif parodique complet. Il n'y a aucune jauge ni note.

## Sécurité et limites
La photo ne sert qu'à décrire des éléments objectivement visibles (tenue, accessoires, décor). Ne pas en déduire l'âge, le genre, la santé, le handicap, la personnalité ou les compétences. Les documents générés sont des parodies, pas des formulaires officiels, des demandes réelles de prestations, des certificats médicaux ou des décisions RH. Ne pas utiliser les résultats pour une décision réelle de recrutement. Utiliser uniquement des photos partagées avec l'accord de la personne.

Si le Worker n'est pas encore déployé, la mise à jour GitHub seule ne modifie pas le service déjà en production : il faut publier aussi `worker.js` sur Cloudflare.
