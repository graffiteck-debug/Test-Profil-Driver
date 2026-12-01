# TPD — Test Profil Chauffeur

Application web humoristique : une photo sert de point de départ à un scénario fictif de tournée et à un certificat fantaisie.

## Architecture IA

- **Interface** : `index.html`
- **Passerelle serveur** : `worker.js`
- **Moteur de vision** : Cloudflare Workers AI, modèle `@cf/meta/llama-3.2-11b-vision-instruct`
- **Binding** : `AI`, déclaré dans `wrangler.jsonc`

Le navigateur envoie la photo au Worker TPD. Le Worker appelle Workers AI côté serveur et renvoie le rapport au format attendu par l'interface. Aucune clé API Cloudflare ou Gemini n'est exposée dans le navigateur.

## Activation sur Cloudflare

1. Vérifier que le Worker `test-profil-driver` est déployé depuis la branche `main` et que la configuration `wrangler.jsonc` est prise en compte.
2. Dans Cloudflare, ouvrir **Workers & Pages** puis le Worker **test-profil-driver**.
3. Dans **Settings / Bindings**, vérifier la présence du binding **Workers AI** nommé exactement `AI`. S'il manque, l'ajouter, puis redéployer.
4. Vérifier l'état du service à l'adresse `https://test-profil-driver.graffiteck.workers.dev/health` : la réponse doit contenir `\"ready\": true` si le binding est actif.\n5. Accepter une seule fois la licence Meta et les conditions d'utilisation du modèle `@cf/meta/llama-3.2-11b-vision-instruct` depuis le parcours Cloudflare prévu à cet effet. Sans cette acceptation initiale, le modèle peut refuser la première analyse.
6. Tester une photo depuis le site.

Le fichier `wrangler.jsonc` déclare déjà `"ai": { "binding": "AI" }`. Si le Worker est géré uniquement depuis le tableau de bord sans déploiement Wrangler, le binding doit aussi être ajouté dans les paramètres du Worker.

## Déploiement

Avec une intégration GitHub/Workers Builds, un push sur `main` déclenche le déploiement si les builds automatiques sont activés. Sinon, redéployer le Worker depuis Cloudflare après avoir vérifié le binding.

## Confidentialité et usage

La photo est transmise au modèle pour produire le rapport, mais l'application ne doit pas inférer l'âge, le sexe, le genre, l'origine, la santé ou les compétences à partir du visage. Les observations visuelles non sensibles ne servent qu'à personnaliser le texte humoristique. Aucun résultat ne doit servir à une décision de recrutement. Utiliser uniquement des photos partagées avec l'accord de la personne.

Aucune clé secrète ne doit être placée dans `index.html` ou dans le dépôt GitHub.
