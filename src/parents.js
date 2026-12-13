// Espace parents : caché aux enfants derrière un appui long de 3 secondes sur l'écran.
// Réglages gardés sur le téléphone (localStorage) : luminosité et volume maximal.
import "./parents.css";

const SETTINGS_KEY = "lecteur-reglages";
const LONG_PRESS_MS = 3000;
const DEFAULTS = { maxVolume: 0.5, dim: 0 };

function readSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") }; }
  catch (_) { return { ...DEFAULTS }; }
}
let settings = readSettings();
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
}

/** Volume maximal choisi par le parent (fraction du volume du téléphone, 0,1 à 0,6). */
export function getMaxVolume() {
  const value = Number(settings.maxVolume);
  return Number.isFinite(value) ? Math.min(0.6, Math.max(0.1, value)) : DEFAULTS.maxVolume;
}

function applyDim() {
  const dimmer = document.querySelector("#dimmer");
  if (dimmer) dimmer.style.opacity = String(Math.min(0.7, Math.max(0, Number(settings.dim) || 0)));
}

/**
 * Demande au navigateur de ne jamais effacer les packs, même si le téléphone manque de place.
 * Sans cette demande, Android peut vider le stockage sans prévenir.
 */
export async function ensurePersistentStorage() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted?.()) return true;
    return await navigator.storage.persist();
  } catch (_) { return false; }
}

async function storageSummary() {
  if (!navigator.storage?.estimate) return "Espace utilisé : inconnu.";
  try {
    const [{ usage = 0, quota = 0 }, persisted] = await Promise.all([
      navigator.storage.estimate(),
      navigator.storage.persisted?.() ?? false
    ]);
    const mo = n => (n / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 0 }) + " Mo";
    return "Espace utilisé : " + mo(usage) + (quota ? " sur " + mo(quota) : "") + ". " +
      (persisted ? "Packs protégés contre l'effacement automatique."
                 : "Attention : le téléphone peut effacer les packs s'il manque de place. Garde les fichiers .zip.");
  } catch (_) { return "Espace utilisé : inconnu."; }
}

/**
 * Branche l'espace parents.
 * @param {object} hooks
 * @param {() => ({title:string}|null)} hooks.getSelectedPack pack affiché, ou null si un pack est ouvert / aucun pack
 * @param {() => Promise<void>} hooks.deleteSelectedPack
 * @param {() => void} hooks.addPack ouvre le sélecteur de fichier
 * @param {(volume:number) => void} hooks.onVolumeChange
 */
export function initParents({ getSelectedPack, deleteSelectedPack, addPack, onVolumeChange }) {
  const dimmer = document.createElement("div");
  dimmer.id = "dimmer";
  dimmer.setAttribute("aria-hidden", "true");
  document.body.append(dimmer);
  applyDim();

  const dialog = document.createElement("dialog");
  dialog.id = "parents";
  dialog.setAttribute("aria-labelledby", "parents-title");
  dialog.innerHTML =
    '<form method="dialog">' +
    '<h1 id="parents-title">Espace parents</h1>' +
    '<label class="parents-row">Luminosité de l\'écran<input id="parents-dim" type="range" min="0" max="0.7" step="0.05"><span class="parents-scale"><span>Normale</span><span>Très sombre</span></span></label>' +
    '<label class="parents-row">Volume maximal<input id="parents-volume" type="range" min="0.1" max="0.6" step="0.05"><span class="parents-scale"><span>Très bas</span><span id="parents-volume-value"></span></span></label>' +
    '<p class="parents-note">Règle aussi le volume et la luminosité du téléphone, et épingle l\'appli (« Épinglage d\'application » dans les réglages de sécurité d\'Android) pour que l\'enfant ne puisse pas en sortir. Sur iPhone : « Accès guidé » (Réglages › Accessibilité) fait la même chose et peut bloquer les boutons de volume.</p>' +
    '<div class="parents-pack" id="parents-pack"></div>' +
    '<p class="parents-note" id="parents-storage"></p>' +
    '<div class="parents-actions"><button type="button" id="parents-add">Ajouter une histoire</button><button value="close" id="parents-close">Fermer</button></div>' +
    '</form>';
  document.body.append(dialog);

  const dim = dialog.querySelector("#parents-dim");
  const volume = dialog.querySelector("#parents-volume");
  const volumeValue = dialog.querySelector("#parents-volume-value");
  const showVolume = () => { volumeValue.textContent = Math.round(getMaxVolume() * 100) + " % du téléphone"; };
  dim.addEventListener("input", () => { settings.dim = Number(dim.value); applyDim(); saveSettings(); });
  volume.addEventListener("input", () => {
    settings.maxVolume = Number(volume.value); saveSettings(); showVolume(); onVolumeChange(getMaxVolume());
  });
  dialog.querySelector("#parents-add").addEventListener("click", () => { dialog.close(); addPack(); });

  const packZone = dialog.querySelector("#parents-pack");
  let confirmArmed = false;
  function renderPackZone() {
    const selected = getSelectedPack();
    confirmArmed = false;
    if (!selected) { packZone.innerHTML = ""; return; }
    packZone.innerHTML = '<p>Pack affiché : <strong></strong></p><button type="button" class="parents-delete">Supprimer ce pack</button>';
    packZone.querySelector("strong").textContent = selected.title;
    const button = packZone.querySelector(".parents-delete");
    button.addEventListener("click", async () => {
      if (!confirmArmed) {
        confirmArmed = true;
        button.textContent = "Appuie encore pour confirmer la suppression";
        button.classList.add("armed");
        return;
      }
      button.disabled = true;
      await deleteSelectedPack();
      dialog.close();
    });
  }

  async function open() {
    if (dialog.open) return;
    dim.value = String(settings.dim);
    volume.value = String(getMaxVolume());
    showVolume();
    renderPackZone();
    dialog.querySelector("#parents-storage").textContent = "";
    dialog.showModal();
    dialog.querySelector("#parents-storage").textContent = await storageSummary();
  }

  // Appui long de 3 s sur l'écran central ou sur la zone vide autour : invisible pour un enfant.
  let timer = null;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  document.addEventListener("pointerdown", event => {
    if (dialog.open || !event.target.closest?.(".screen")) return;
    cancel();
    timer = setTimeout(() => { timer = null; open(); }, LONG_PRESS_MS);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach(type => document.addEventListener(type, cancel));
  document.addEventListener("contextmenu", event => { if (event.target.closest?.(".screen")) event.preventDefault(); });

  return { open };
}
