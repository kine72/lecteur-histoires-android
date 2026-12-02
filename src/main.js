import JSZip from "jszip";
import { Archive } from "libarchive.js";
import NoSleep from "nosleep.js";
import { registerSW } from "virtual:pwa-register";
import "./style.css";

const app = document.querySelector("#app");
const DB_NAME = "lecteur-histoires";
Archive.init({ workerUrl: `${import.meta.env.BASE_URL}libarchive/worker-bundle.js` });
const MAX_AUDIO_VOLUME = 0.35; // Limitation logicielle, non équivalente à un niveau sonore certifié en dB.
let db, pack = null, stageMap = new Map(), actionMap = new Map();
let currentStage = null, currentAction = null, selectedIndex = 0;
const audio = new Audio();
audio.volume = MAX_AUDIO_VOLUME;
let objectUrls = [], installPrompt = null, wakeLock = null;
const noSleep = new NoSleep();
let keepAwakeWanted = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[c]));
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("packs", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function dbRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("packs", mode);
    operation(tx.objectStore("packs"));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
function listPacks() {
  return new Promise((resolve, reject) => {
    const req = db.transaction("packs").objectStore("packs").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function renderShell() {
  app.innerHTML = `
    <header id="library-header"><div class="brand"><b>✦</b><span><small>LECTEUR AUTONOME</small><strong>Mes histoires</strong></span></div><button id="install" hidden>Installer</button></header>
    <main>
      <section id="library">
        <div class="intro"><small>LA PETITE CONTEUSE DE SECOURS</small><h1>Les histoires<br><i>à portée de main.</i></h1><p>Importez un pack ZIP ou 7z créé avec Atelier d'histoires. Il sera conservé sur cet appareil pour une écoute hors connexion.</p></div>
        <label class="import">＋ Ajouter un pack ZIP ou 7z<input id="file" type="file" accept=".zip,.7z,application/zip,application/x-7z-compressed"></label>
        <p id="status">Aucun compte, aucun envoi de fichiers.</p>
        <h2 class="section">MA BIBLIOTHÈQUE</h2><div id="packs"></div>
      </section>
      <section id="player" hidden>
        <button id="back" class="back">‹ Bibliothèque</button>
        <div class="lunii-player">
          <div class="left-controls">
            <div class="arrows"><button id="left" aria-label="Précédent">‹</button><button id="right" aria-label="Suivant">›</button></div>
          </div>
          <div class="device"><div class="screen"><div id="view"></div></div></div>
          <div class="right-controls">
            <button id="home" aria-label="Accueil"><span>⌂</span><small>Accueil</small></button>
            <button id="play" aria-label="Pause"><span>Ⅱ</span><small>Pause</small></button>
            <button id="ok" class="ok"><span>OK</span><small>Valider</small></button>
          </div>
        </div>
        <p id="playing"></p>
        <p id="rotate-hint">Tournez votre appareil en mode paysage pour profiter du lecteur.</p>
      </section>
    </main>
    <footer id="library-footer" class="foot">Atelier d'histoires (by VB) · Créé le 02/12/2026</footer>`;
}
async function refreshLibrary() {
  const rows = await listPacks(), el = document.querySelector("#packs");
  el.innerHTML = rows.length ? rows.map(p => `<article><button data-open="${esc(p.id)}"><b>♫</b><span><strong>${esc(p.title)}</strong><small>Enregistré sur cet appareil</small></span>›</button><button data-delete="${esc(p.id)}" aria-label="Supprimer">×</button></article>`).join("") : '<p class="empty">Aucun pack pour le moment.</p>';
  el.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => loadPack(b.dataset.open)));
  el.querySelectorAll("[data-delete]").forEach(b => b.addEventListener("click", async () => {
    if (confirm("Supprimer ce pack de l'appareil ?")) { await dbRequest("readwrite", s => s.delete(b.dataset.delete)); refreshLibrary(); }
  }));
}
function flattenArchive(tree, prefix = "", output = []) {
  for (const [name, value] of Object.entries(tree || {})) {
    const path = prefix ? `${prefix}/${name}` : name;
    const isBlob = value instanceof Blob || (
      value && typeof value.text === "function" &&
      typeof value.arrayBuffer === "function" && Number.isFinite(value.size)
    );
    if (isBlob) output.push({ path: path.replace(/^\/+/, ""), blob: value });
    else if (value && typeof value === "object") flattenArchive(value, path, output);
  }
  return output;
}
function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })
  ]).finally(() => clearTimeout(timer));
}
async function importPack(file) {
  if (!file) return;
  const status = document.querySelector("#status");
  try {
    status.textContent = "Vérification et décompression du pack…";
    let files = [], zipData = null, storyText = "";
    const is7z = /\.7z$/i.test(file.name);
    if (is7z) {
      status.textContent = "Ouverture de l'archive 7z…";
      const archive = await withTimeout(
        Archive.open(file),
        90000,
        "Le moteur 7z ne répond pas. Vérifie que le pack n'est pas protégé par mot de passe."
      );
      status.textContent = "Lecture du contenu du pack 7z…";
      // Éviter extractFiles() sur l'archive entière : sur certains packs,
      // son callback arrive au dernier élément mais sa promesse ne se termine pas.
      // On liste puis on extrait chaque fichier séparément.
      try {
        const listedEntries = await withTimeout(
          archive.getFilesArray(),
          90000,
          "Le moteur 7z ne parvient pas à lire la liste des fichiers."
        );
        const entries = listedEntries.map(entry => {
          const compressedFile = entry?.file;
          const filename = String(compressedFile?.name || "").trim();
          const fullPath = String(entry?.path || "") + filename;
          const normalizedPath = fullPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
          return { path: normalizedPath, filename, compressedFile };
        }).filter(entry => entry.path && entry.filename && typeof entry.compressedFile?.extract === "function");
        if (!entries.length) throw new Error("Aucun fichier exploitable trouvé dans le pack 7z.");

        // Vérifier l'existence de story.json AVANT de décompresser tous les médias.
        // Cela évite d'attendre plusieurs minutes pour finalement découvrir un mauvais format.
        const storySource = entries.find(entry => entry.filename.toLowerCase() === "story.json");
        if (!storySource) {
          const names = entries.slice(0, 25).map(entry => entry.path).join(", ");
          throw new Error(`Aucun story.json dans le contenu du 7z. Fichiers listés : ${names || "aucun"}`);
        }

        const extractedEntries = [];
        const storyBlob = await withTimeout(
          storySource.compressedFile.extract(),
          90000,
          "Le fichier story.json ne répond pas pendant son extraction."
        );
        extractedEntries.push({ path: storySource.path, blob: storyBlob });
        status.textContent = `Fichier principal trouvé : ${storySource.path}. Décompression des médias…`;

        for (let index = 0; index < entries.length; index++) {
          const entry = entries[index];
          if (entry === storySource) continue;
          status.textContent = `Décompression (${index + 1}/${entries.length}) : ${entry.path}`;
          const extractedFile = await withTimeout(
            entry.compressedFile.extract(),
            90000,
            `Le fichier ne répond pas pendant son extraction : ${entry.path}`
          );
          extractedEntries.push({ path: entry.path, blob: extractedFile });
        }
        files = extractedEntries;
      } finally {
        try { await archive.close?.(); } catch (closeError) { console.warn("Fermeture du moteur 7z :", closeError); }
      }
      status.textContent = `${files.length} fichier(s) récupéré(s). Vérification du pack…`;
      if (!files.length) throw new Error("Aucun fichier n'a été récupéré par le moteur 7z. Vérifie que l'archive contient bien des fichiers.");
      const storyEntry = files.find(entry => {
        const pathName = String(entry.path || "").replace(/\\/g, "/").split("/").pop().trim().toLowerCase();
        const fileName = String(entry.blob?.name || "").trim().toLowerCase();
        return pathName === "story.json" || fileName === "story.json";
      });
      if (!storyEntry) {
        const names = files.map(entry => entry.path || entry.blob?.name || "(nom inconnu)").slice(0, 12).join(", ");
        throw new Error(`Le fichier story.json est absent de cette archive. Fichiers détectés : ${names || "aucun nom lisible"}`);
      }
      storyText = await storyEntry.blob.text();
    } else {
      const zip = await JSZip.loadAsync(file);
      const storyFile = zip.file(/(^|\/)story\.json$/i)[0];
      if (!storyFile) throw new Error("Le fichier story.json est absent.");
      storyText = await storyFile.async("text");
      zipData = await file.arrayBuffer();
    }
    const story = JSON.parse(storyText);
    if (!Array.isArray(story.stageNodes) || !Array.isArray(story.actionNodes)) throw new Error("Structure de pack non reconnue.");
    const title = story.title || file.name.replace(/\.(zip|7z)$/i, "");
    const record = {
      id: `${Date.now()}-${title}`, title, importedAt: new Date().toISOString(),
      archiveType: is7z ? "7z" : "zip", zip: zipData, files: is7z ? files : null
    };
    await dbRequest("readwrite", s => s.put(record));
    status.textContent = `« ${title} » ajouté à la bibliothèque de cet appareil.`;
    await refreshLibrary();
  } catch (error) {
    console.error(error); status.textContent = "Import impossible : " + (error.message || "archive invalide");
  } finally { document.querySelector("#file").value = ""; }
}
async function requestImmersiveMode() {
  const player = document.querySelector("#player");
  try {
    if (!document.fullscreenElement && player.requestFullscreen) await player.requestFullscreen();
  } catch (_) { /* Le mode plein écran dépend du navigateur et du mode d'installation PWA. */ }
  try { await screen.orientation?.lock?.("landscape"); } catch (_) { /* Orientation verrouillée par le manifeste sur les PWA compatibles. */ }
}
function enableKeepAwake() {
  keepAwakeWanted = true;
  try {
    const result = noSleep.enable();
    if (result?.catch) result.catch(() => {});
  } catch (_) {}
  acquireWakeLock();
}
async function acquireWakeLock() {
  if (!keepAwakeWanted || !("wakeLock" in navigator) ||
      document.visibilityState !== "visible" || wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request("screen");
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
      if (keepAwakeWanted && document.visibilityState === "visible") {
        setTimeout(acquireWakeLock, 300);
      }
    }, { once: true });
  } catch (_) { wakeLock = null; }
}
async function releaseWakeLock() {
  const lock = wakeLock;
  wakeLock = null;
  if (lock) { try { await lock.release(); } catch (_) {} }
}
async function closePack() {
  keepAwakeWanted = false;
  try { noSleep.disable(); } catch (_) {}
  audio.pause(); await releaseWakeLock();
  audio.removeAttribute("src"); audio.load();
  objectUrls.forEach(URL.revokeObjectURL); objectUrls = [];
  pack = null; currentStage = null; currentAction = null;
  document.querySelector("#player").classList.remove("story-mode");
  if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (_) {} }
  try { screen.orientation?.unlock?.(); } catch (_) {}
}
async function loadPack(id) {
  const player = document.querySelector("#player");
  document.querySelector("#library").hidden = true;
  player.hidden = false;
  // Ces appels doivent partir directement du clic utilisateur sur Android.
  const immersivePromise = requestImmersiveMode();
  enableKeepAwake();
  try {
    const record = (await listPacks()).find(p => p.id === id);
    if (!record) throw new Error("Ce pack n'existe plus dans la bibliothèque.");
    let zip = null, files = new Map();
    if (record.archiveType === "7z" && Array.isArray(record.files)) {
      files = new Map(record.files.map(entry => [entry.path, entry.blob]));
    } else {
      zip = await JSZip.loadAsync(record.zip);
    }
    const storyEntry = zip ? zip.file(/(^|\/)story\.json$/i)[0] : [...files.entries()].find(([path]) => path.split("/").pop().toLowerCase() === "story.json")?.[1];
    if (!storyEntry) throw new Error("Le fichier story.json est introuvable.");
    const story = JSON.parse(zip ? await storyEntry.async("text") : await storyEntry.text());
    pack = { record, zip, files, story };
    stageMap = new Map(story.stageNodes.map(s => [s.uuid, s]));
    actionMap = new Map(story.actionNodes.map(a => [a.id, a]));
    await immersivePromise;
    const cover = story.stageNodes.find(s => s.type === "cover");
    if (!cover) throw new Error("Écran de couverture introuvable.");
    await showStage(cover.uuid);
  } catch (error) {
    console.error(error);
    await closePack();
    document.querySelector("#player").hidden = true;
    document.querySelector("#library").hidden = false;
    document.querySelector("#status").textContent = "Ouverture impossible : " + error.message;
  }
}
async function getAssetUrl(name) {
  if (!name) return null;
  let blob = null;
  if (pack.zip) {
    const file = pack.zip.file("assets/" + name) || pack.zip.file(new RegExp("(^|/)assets/" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i"))[0];
    if (file) blob = await file.async("blob");
  } else {
    const target = "assets/" + name;
    const entry = [...pack.files.entries()].find(([path]) => path.toLowerCase().endsWith(target.toLowerCase()));
    if (entry) blob = entry[1];
  }
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrls.push(url);
  return url;
}
async function showStage(uuid, promptAudio = null) {
  const stage = stageMap.get(uuid);
  if (!stage) return;
  currentStage = stage;
  const player = document.querySelector("#player");
  player.classList.toggle("story-mode", stage.type === "story");
  const view = document.querySelector("#view");
  view.innerHTML = `${stage.image ? '<div class="art" id="art"></div>' : '<div class="art art-empty" aria-hidden="true">✦</div>'}<small>${stage.type === "cover" ? "BIENVENUE" : stage.type === "story" ? "HISTOIRE EN COURS" : stage.type === "menu.questionstage" ? "CHOISIS TON HISTOIRE" : "SÉLECTION"}</small><h2>${esc(stage.name)}</h2>`;
  if (stage.image) {
    const url = await getAssetUrl(stage.image);
    if (url && currentStage === stage) document.querySelector("#art").style.backgroundImage = `url("${url}")`;
  }
  audio.pause(); audio.removeAttribute("src"); audio.load(); audio.volume = MAX_AUDIO_VOLUME;
  const playStageAudio = async () => {
    if (!stage.audio || currentStage !== stage) return;
    const url = await getAssetUrl(stage.audio);
    if (url && currentStage === stage) {
      audio.src = url;
      audio.play().catch(() => { document.querySelector("#playing").textContent = "Touchez Lecture pour démarrer le son."; });
    }
  };
  if (promptAudio) {
    const promptUrl = await getAssetUrl(promptAudio);
    if (promptUrl && currentStage === stage) {
      audio.src = promptUrl;
      audio.onended = () => { audio.onended = null; playStageAudio(); };
      audio.play().catch(() => { document.querySelector("#playing").textContent = "Touchez Lecture pour démarrer le son."; });
    } else {
      await playStageAudio();
    }
  } else {
    audio.onended = null;
    await playStageAudio();
  }
  document.querySelector("#playing").textContent = stage.type === "story" ? "Lecture de l'histoire" : "";
  updatePlayButton();
}
function enterAction(id, optionIndex = 0) {
  let action = actionMap.get(id);
  if (!action || !action.options?.length) return;

  // Le pack exporté place un écran "Question" entre la couverture et les choix.
  // On conserve son annonce vocale, mais on affiche immédiatement le premier titre
  // avec son illustration : plus d'écran intermédiaire vide.
  let promptAudio = null;
  const firstOption = stageMap.get(action.options[0]);
  if (firstOption?.type === "menu.questionstage" && firstOption.okTransition?.actionNode) {
    promptAudio = firstOption.audio || null;
    const choicesAction = actionMap.get(firstOption.okTransition.actionNode);
    if (choicesAction?.options?.length) {
      action = choicesAction;
      optionIndex = firstOption.okTransition.optionIndex ?? optionIndex;
    }
  }

  currentAction = action;
  selectedIndex = Math.max(0, Math.min(optionIndex, action.options.length - 1));
  showStage(action.options[selectedIndex], promptAudio);
}
function moveSelection(delta) {
  if (!currentAction?.options?.length || currentStage?.type === "story") return;
  selectedIndex = (selectedIndex + delta + currentAction.options.length) % currentAction.options.length;
  showStage(currentAction.options[selectedIndex]);
}
function activate() {
  const transition = currentStage?.okTransition;
  if (!transition?.actionNode) { if (currentStage?.type === "story") goHome(); return; }
  enterAction(transition.actionNode, transition.optionIndex || 0);
}
function goHome() {
  if (!pack) return;
  currentAction = null;
  const cover = pack.story.stageNodes.find(s => s.type === "cover");
  if (cover) showStage(cover.uuid);
}
function updatePlayButton() {
  const button = document.querySelector("#play");
  if (!button) return;
  const paused = audio.paused;
  button.innerHTML = paused ? "<span>▶</span><small>Lecture</small>" : "<span>Ⅱ</span><small>Pause</small>";
}
function bind() {
  document.querySelector("#file").addEventListener("change", e => importPack(e.target.files?.[0]));
  document.querySelector("#back").addEventListener("click", async () => { await closePack(); document.querySelector("#player").hidden = true; document.querySelector("#library").hidden = false; });
  document.querySelector("#left").addEventListener("click", () => moveSelection(-1));
  document.querySelector("#right").addEventListener("click", () => moveSelection(1));
  document.querySelector("#ok").addEventListener("click", () => { enableKeepAwake(); activate(); });
  document.querySelector("#home").addEventListener("click", () => { enableKeepAwake(); goHome(); });
  document.querySelector("#play").addEventListener("click", () => {
    if (audio.paused) { enableKeepAwake(); audio.play().catch(() => {}); }
    else audio.pause();
    updatePlayButton();
  });
  audio.addEventListener("play", () => { updatePlayButton(); acquireWakeLock(); });
  audio.addEventListener("pause", updatePlayButton);
  audio.addEventListener("ended", () => {
    if (currentStage?.type === "story" && currentStage.okTransition?.actionNode) {
      const t = currentStage.okTransition; enterAction(t.actionNode, t.optionIndex || 0);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && keepAwakeWanted) acquireWakeLock();
  });
  window.addEventListener("keydown", e => {
    if (document.querySelector("#player").hidden) return;
    if (e.key === "ArrowLeft") moveSelection(-1);
    if (e.key === "ArrowRight") moveSelection(1);
    if (e.key === "Enter" || e.key === " ") activate();
    if (e.key === "Escape") goHome();
  });
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; document.querySelector("#install").hidden = false; });
async function startApplication() {
  try {
    renderShell();
    window.__lecteurBootOk?.();
    bind();
    try {
      db = await openDatabase();
      await refreshLibrary();
    } catch (error) {
      console.error("Initialisation de la bibliothèque impossible", error);
      const status = document.querySelector("#status");
      if (status) status.textContent = "La bibliothèque locale est inaccessible : " + (error.message || error);
    }
    document.querySelector("#install").addEventListener("click", async () => {
      if (!installPrompt) return;
      installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null;
      document.querySelector("#install").hidden = true;
    });
    try { registerSW({ immediate: true }); }
    catch (error) { console.error("Enregistrement hors ligne impossible", error); }
  } catch (error) {
    console.error("Erreur fatale au démarrage", error);
    const detail = error && (error.stack || error.message) || String(error);
    app.innerHTML = '<main style="max-width:680px;margin:8vh auto;padding:24px;background:white;border-radius:16px"><h1 style="color:#a12626">Erreur au démarrage</h1><p>' + esc(detail) + '</p></main>';
  }
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startApplication, { once: true });
} else {
  startApplication();
}
