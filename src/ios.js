// Adaptations pour Safari sur iPhone et iPad.
// - Le son ne peut démarrer qu'après un appui : on « déverrouille » le lecteur audio au premier appui.
// - audio.volume est en lecture seule sur iPhone : le plafond passe par un gain Web Audio.
// - Pas d'invite d'installation : on explique « Partager › Sur l'écran d'accueil ».
import "./ios.css";

export const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
export const isStandalone = window.matchMedia?.("(display-mode: standalone)").matches ||
  window.matchMedia?.("(display-mode: fullscreen)").matches || navigator.standalone === true;

// Un fichier WAV silencieux de quelques millisecondes, pour débloquer la lecture.
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

function volumeIsReadOnly() {
  try { const probe = new Audio(); probe.volume = 0.5; return probe.volume !== 0.5; }
  catch (_) { return false; }
}

let gainNode = null;

/** Applique le plafond de volume quand audio.volume est ignoré (iPhone). */
export function setVolumeCap(volume) {
  if (gainNode) gainNode.gain.value = volume;
}

/**
 * @param {HTMLAudioElement} audio le lecteur unique de l'appli
 * @param {() => number} getMaxVolume plafond choisi dans l'espace parents
 */
export function initIOS(audio, getMaxVolume) {
  // Sur iPhone, le son des pages web est coupé par l'interrupteur silencieux sans ce réglage.
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (_) {}

  const needsGain = volumeIsReadOnly();
  let unlocked = false;
  const unlock = () => {
    if (unlocked) return;
    unlocked = true;
    if (needsGain && !gainNode) {
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        const context = new Context();
        const source = context.createMediaElementSource(audio);
        gainNode = context.createGain();
        gainNode.gain.value = getMaxVolume();
        source.connect(gainNode).connect(context.destination);
        context.resume?.();
        // Après une interruption (appel, verrouillage), le contexte doit reprendre au prochain son.
        audio.addEventListener("play", () => { if (context.state !== "running") context.resume?.(); });
      } catch (error) {
        console.warn("Plafond de volume indisponible sur cet appareil", error);
      }
    }
    // Lecture silencieuse dans le geste : les sons lancés plus tard (après chargement) sont autorisés.
    if (!audio.src) {
      audio.src = SILENCE;
      audio.play().then(() => { if (audio.src === SILENCE) { audio.pause(); audio.removeAttribute("src"); } }).catch(() => {});
    }
  };
  document.addEventListener("pointerdown", unlock, { capture: true });
  document.addEventListener("keydown", unlock, { capture: true });

  if (isIOS && !isStandalone) {
    const header = document.querySelector("#library-header");
    if (header) {
      const hint = document.createElement("p");
      hint.className = "ios-install";
      hint.textContent = "Sur iPhone : touchez Partager puis « Sur l’écran d’accueil » pour installer le lecteur et garder vos histoires.";
      header.append(hint);
    }
  }
  return { needsGain };
}
