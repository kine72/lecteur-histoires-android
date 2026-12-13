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

## Comme la boîte
- Le choix des packs annonce le titre à voix haute ; OK ouvre directement le menu du pack.
- Maison remonte d'un cran (histoire → menu, sous-menu → menu parent, menu principal → choix des packs).
- OK est inactif pendant l'histoire ; l'image s'affiche en noir et blanc (celle du titre pendant l'histoire).
- Mise en veille après 2 minutes sans son ni appui : écran noir, le téléphone peut s'éteindre.
## Espace parents
Appui long de 3 secondes sur l'écran central : luminosité (voile d'assombrissement), volume maximal, ajout et suppression de packs, espace utilisé.
Un pack réimporté (même identifiant, écrit par l'éditeur) remplace l'ancien au lieu de créer un doublon.

## iPhone et iPad
- Installer depuis Safari : Partager › « Sur l'écran d'accueil » (sinon iOS peut effacer les packs après 7 jours sans visite).
- Importer un pack : le copier dans l'app Fichiers (AirDrop, câble via le Finder ou iTunes), puis « Ajouter une histoire ».
- Le volume maximal passe par Web Audio, car Safari ignore le réglage de volume des pages. Le son joue même si l'iPhone est en mode silencieux (iOS 17 et plus).
- Pour bloquer l'enfant dans l'appli et les boutons de volume : Accès guidé (Réglages › Accessibilité).
- Testé avec le moteur de Safari (WebKit) en CI, pas sur un vrai iPhone.

## À valider
- Tester les parcours sur plusieurs vrais ZIP issus de l'éditeur.
- Vérifier les transitions et la reprise de lecture.
- Tester l'installation et le mode avion sur Android.
- Ajouter ensuite reprise de lecture, gestion du volume, verrouillage écran et tests automatisés.

Le lecteur vise le format de pack actuellement généré par Atelier d'histoires. Il ne lit pas les packs commerciaux et ne garantit pas la compatibilité avec tous les exports tiers.