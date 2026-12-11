// Mise en veille : après 2 minutes sans son ni appui, l'écran passe au noir
// et le téléphone peut s'éteindre seul (comme la boîte). Un appui réveille.
const DELAY_MS = 2 * 60 * 1000;

/**
 * @param {HTMLAudioElement} audio
 * @param {() => void} onSleep libère le maintien de l'écran allumé
 */
export function initVeille(audio, onSleep) {
  const overlay = document.createElement("div");
  overlay.id = "veille";
  overlay.hidden = true;
  overlay.innerHTML = '<span>Touchez l’écran pour reprendre</span>';
  document.body.append(overlay);

  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!audio.paused) { schedule(); return; }
      overlay.hidden = false;
      onSleep();
    }, DELAY_MS);
  };
  // Le premier appui sert seulement à réveiller : il n'atteint pas les boutons.
  const wake = event => {
    event.preventDefault();
    event.stopPropagation();
    overlay.hidden = true;
    schedule();
  };
  overlay.addEventListener("pointerdown", wake);
  overlay.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
  document.addEventListener("keydown", event => { if (!overlay.hidden) wake(event); else schedule(); }, true);
  document.addEventListener("pointerdown", () => { if (overlay.hidden) schedule(); }, true);
  ["play", "pause", "ended"].forEach(type => audio.addEventListener(type, schedule));
  schedule();
}
