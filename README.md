# Lecteur d'histoires

PWA installable sur Android, complémentaire à [Atelier d'histoires](https://github.com/kine72/boite-a-histoires).

## Développement
`npm ci` puis `npm run dev`. Build de production : `npm run build`.

Tests : `npx playwright install chromium` une fois, puis `npm test`. Ils importent `tests/fixtures/pack-editeur.zip` (même format que l'export de l'éditeur) et rejouent un parcours avec sous-menu. Ils tournent aussi sur GitHub à chaque PR.

## Socle v0.1
- Import des archives ZIP exportées par Atelier d'histoires.
- Lecture de `story.json`, de ses `stageNodes` / `actionNodes` et des médias référencés dans `assets/`.
- Navigation tactile gauche/droite, OK, accueil, lecture/pause.
- Conservation locale des packs dans IndexedDB.
- Manifest PWA et service worker pour installation et cache de l'application.
- Aucune création de compte et aucun envoi des packs vers un serveur.

## À valider
- Tester les parcours sur plusieurs vrais ZIP issus de l'éditeur.
- Vérifier les transitions et la reprise de lecture.
- Tester l'installation et le mode avion sur Android.
- Ajouter ensuite reprise de lecture, gestion du volume, verrouillage écran et tests automatisés.

Le lecteur vise le format de pack actuellement généré par Atelier d'histoires. Il ne prétend pas reproduire le firmware de la Lunii ni garantir la compatibilité avec tous les exports tiers.