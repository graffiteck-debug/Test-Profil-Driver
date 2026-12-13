# Auto-test des compétences – Chauffeur PL

Application web parodique pour générer un portrait rédactionnel global et un document administratif fictif à partir d'un questionnaire de sept questions et, facultativement, d'une photo.

## Fichiers
- `index.html` : interface, questionnaire et impression du dossier.
- `worker.js` : passerelle Cloudflare Workers AI.
- `wrangler.jsonc` : configuration du Worker et binding AI.

## Fonctionnement
1. Le candidat indique un nom ou pseudonyme, son expérience et son secteur.
2. Il peut joindre une photo facultative.
3. Il répond à sept questions à choix fermé, présentées dans un ordre aléatoire.
4. Le Worker demande à l'IA une analyse globale croisant les réponses, puis la rédaction d'un document parodique intégral.
5. Le site affiche le portrait, la synthèse, les observations visuelles, la décision, le document et le verdict. Aucun score, pourcentage ou jauge n'est affiché.

## Déploiement Cloudflare
- Déployer le contenu de ce dépôt sur le Worker nommé `test-profil-driver`.
- Vérifier dans **Settings → Bindings** que le binding Workers AI est nommé exactement `AI`.
- Conserver le modèle `@cf/meta/llama-3.2-11b-vision-instruct` et accepter ses conditions d'utilisation si Cloudflare le demande.
- Vérifier `https://test-profil-driver.graffiteck.workers.dev/health`. La réponse doit indiquer `"ready": true`.
- La page appelle le Worker à la racine : `https://test-profil-driver.graffiteck.workers.dev/`.

## Sécurité et limites
La photographie ne sert qu'à décrire des éléments visibles non sensibles. Elle ne permet pas de déduire des compétences, une personnalité, l'âge, le genre ou la santé. Les documents générés sont des parodies et ne sont ni des formulaires officiels, ni des demandes réelles de prestations, de reconnaissance de handicap ou des certificats médicaux. Ne pas utiliser les résultats pour une décision réelle de recrutement.

Aucune clé API n'est stockée dans le navigateur ou dans ce dépôt.
