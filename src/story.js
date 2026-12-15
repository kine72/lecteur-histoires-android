// Les packs STUdio « génériques » (exportés par STUdio, Lunii-QT ou trouvés en ligne)
// n'ont pas de type précis : tous leurs écrans sont de type "stage" et la couverture
// est marquée squareOne. On leur redonne les rôles qu'écrit l'éditeur
// (cover, menu.questionstage, menu.optionstage, story) d'après leurs réglages de boutons.
// Les types déjà précis (packs de l'éditeur) ne sont jamais modifiés.
export function stageRole(stage) {
  if (stage.type && stage.type !== "stage") return stage.type;
  if (stage.squareOne) return "cover";
  const c = stage.controlSettings || {};
  if (c.pause) return "story";
  if (c.autoplay && !c.wheel && stage.okTransition?.actionNode) return "menu.questionstage";
  return "menu.optionstage";
}

export function normalizeStory(story) {
  if (!Array.isArray(story?.stageNodes)) return story;
  for (const stage of story.stageNodes) stage.type = stageRole(stage);
  return story;
}
