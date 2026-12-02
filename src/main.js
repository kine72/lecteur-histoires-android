import JSZip from "jszip";
import { Archive } from "libarchive.js";
import NoSleep from "nosleep.js";
import { convertLuniiArchive } from "./lunii.js";
import { registerSW } from "virtual:pwa-register";
import "./style.css";

const app = document.querySelector("#app");
const DB_NAME = "lecteur-histoires";
Archive.init({ workerUrl: `${import.meta.env.BASE_URL}libarchive/worker-bundle.js` });
const MAX_AUDIO_VOLUME = 0.5; // Limitation logicielle, non équivalente à un niveau sonore certifié en dB.
let db, pack = null, stageMap = new Map(), actionMap = new Map();
let currentStage = null, currentAction = null, selectedIndex = 0;
const audio = new Audio();
audio.volume = MAX_AUDIO_VOLUME;
let objectUrls = [], libraryObjectUrls = [], installPrompt = null, wakeLock = null;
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
    <header id="library-header">
      <div class="brand"><b>✦</b><span><small>LECTEUR AUTONOME</small><strong>Mes histoires</strong></span></div>
      <div class="header-actions">
        <label class="add-story">＋ Ajouter une histoire<input id="file" type="file" accept=".zip,.7z,application/zip,application/x-7z-compressed"></label>
        <button id="install" hidden>Installer</button>
      </div>
    </header>
    <main>
      <section id="library">
        <p id="status">Vos histoires restent sur cet appareil, même hors connexion.</p>
        <h2 class="section">MA BIBLIOTHÈQUE</h2><div id="packs" class="story-grid"></div>
      </section>
      <section id="player" hidden>
        <div class="player-topbar"><button id="back" class="back">‹ Bibliothèque</button></div>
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
  libraryObjectUrls.forEach(URL.revokeObjectURL);
  libraryObjectUrls = [];
  const rows = await listPacks(), el = document.querySelector("#packs");
  if (!rows.length) {
    el.innerHTML = '<p class="empty">Aucune histoire pour le moment. Ajoutez votre premier pack.</p>';
    return;
  }
  const cards = await Promise.all(rows.map(async p => {
    let coverBlob = p.cover || null;
    // Récupère aussi la couverture des histoires déjà importées avant cette mise à jour.
    if (!coverBlob) {
      try {
        let storedStoryText = "";
        if (p.archiveType === "zip" && p.zip) {
          const storedZip = await JSZip.loadAsync(p.zip);
          const storyFile = storedZip.file(/(^|\\/)story\\.json$/i)[0];
          if (storyFile) storedStoryText = await storyFile.async("text");
        } else if (Array.isArray(p.files)) {
          const storyFile = p.files.find(entry => entry.path.split("/").pop().toLowerCase() === "story.json");
          if (storyFile) storedStoryText = await storyFile.blob.text();
        }
        if (storedStoryText) {
          coverBlob = await findCoverBlob(JSON.parse(storedStoryText), p.zip, p.files, p.archiveType);
          if (coverBlob) {
            p.cover = coverBlob;
            await dbRequest("readwrite", store => store.put(p));
          }
        }
      } catch (error) { console.warn("Couverture non disponible pour", p.title, error); }
    }
    let coverUrl = "";
    if (coverBlob instanceof Blob) {
      coverUrl = URL.createObjectURL(coverBlob);
      libraryObjectUrls.push(coverUrl);
    }
    return `<article class="story-card">
      <button class="story-open" data-open="${esc(p.id)}" aria-label="Lire ${esc(p.title)}">
        <span class="story-cover">${coverUrl ? `<img src="${coverUrl}" alt="">` : '<span class="cover-fallback">✦</span>'}</span>
        <span class="story-title">${esc(p.title)}</span>
      </button>
      <button class="story-delete" data-delete="${esc(p.id)}" aria-label="Supprimer cette histoire">×</button>
    </article>`;
  }));
  el.innerHTML = cards.join("");
  el.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => loadPack(b.dataset.open)));
  el.querySelectorAll("[data-delete]").forEach(b => b.addEventListener("click", async () => {
    if (confirm("Supprimer cette histoire de l'appareil ?")) {
      await dbRequest("readwrite", store => store.delete(b.dataset.delete));
      await refreshLibrary();
    }
  }));
}
function normalizeArchivePath(path) {
  return String(path || "").replaceAll("\\", "/").split("/").filter(Boolean).join("/").toLowerCase();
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
async function findCoverBlob(story, zipData, files, archiveType) {
  const coverName = story.stageNodes.find(stage => stage.type === "cover")?.image;
  if (archiveType === "zip" && zipData) {
    const zip = await JSZip.loadAsync(zipData);
    const candidates = coverName ? [zip.file("assets/" + coverName)] : [];
    candidates.push(zip.file("thumbnail.png"));
    for (const candidate of candidates) if (candidate) return candidate.async("blob");
  }
  const entries = Array.isArray(files) ? files : [];
  const wanted = coverName ? ("assets/" + coverName).toLowerCase() : "";
  const found = (wanted && entries.find(entry => entry.path.toLowerCase().endsWith(wanted))) ||
    entries.find(entry => /(?:^|\/)thumbnail\.png$/i.test(entry.path));
  return found?.blob || null;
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
  const titleFromFile = file.name.replace(/\.(zip|7z)$/i, "");
  try {
    status.textContent = "Vérification et décompression du pack…";
    let files = [], zipData = null, storyText = "", archiveType = "zip";
    const is7z = /\.7z$/i.test(file.name);

    if (is7z) {
      status.textContent = "Ouverture de l'archive 7z…";
      const archive = await withTimeout(
        Archive.open(file),
        90000,
        "Le moteur 7z ne répond pas. Vérifie que le pack n'est pas protégé par mot de passe."
      );
      try {
        status.textContent = "Lecture du contenu du pack 7z…";
        const listedEntries = await withTimeout(
          archive.getFilesArray(),
          90000,
          "Le moteur 7z ne parvient pas à lire la liste des fichiers."
        );
        const entries = listedEntries.map(entry => {
          const compressedFile = entry?.file;
          const filename = String(compressedFile?.name || "").trim();
          const fullPath = String(entry?.path || "") + filename;
          const path = fullPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
          return { path, compressedFile };
        }).filter(entry => entry.path && typeof entry.compressedFile?.extract === "function");

        // Extraction globale en un seul passage : bien plus efficace avec les archives 7z
        // solides, qui peuvent sinon recalculer la décompression pour chaque fichier.
        status.textContent = "Décompression optimisée de l'archive 7z…";
        let extractedCount = 0;
        const extractedTree = await withTimeout(
          archive.extractFiles(entry => {
            extractedCount++;
            const currentPath = String(entry?.path || "") + String(entry?.file?.name || "");
            status.textContent = "Décompression 7z : " + extractedCount + "/" + entries.length +
              (currentPath ? " · " + currentPath : "");
          }),
          180000,
          "La décompression 7z est trop longue ou le moteur ne répond plus."
        );
        const extractedEntries = flattenArchive(extractedTree);
        if (!extractedEntries.length) throw new Error("Aucun fichier n'a pu être extrait de cette archive 7z.");
        files = extractedEntries;
        const extractedByPath = new Map(extractedEntries.map(entry => [
          normalizeArchivePath(entry.path), entry.blob
        ]));
        const storySource = extractedEntries.find(entry => entry.path.split("/").pop().toLowerCase() === "story.json");
        if (storySource) {
          storyText = await storySource.blob.text();
          archiveType = "7z";
        } else if (entries.some(entry => normalizeArchivePath(entry.path).split("/").pop() === "ni")) {
          status.textContent = "Conversion des ressources Lunii…";
          const converted = await convertLuniiArchive(
            entries,
            async entry => {
              if (!entry) throw new Error("Fichier absent de l'archive Lunii.");
              const normalized = normalizeArchivePath(entry.path);
              const blob = extractedByPath.get(normalized);
              if (!blob) throw new Error("Fichier extrait introuvable : " + entry.path);
              return new Uint8Array(await blob.arrayBuffer());
            },
            titleFromFile,
            (current, total, path) => {
              status.textContent = "Préparation Lunii : " + current + "/" + total + " ressources · " + path;
            }
          );
          files = converted.files;
          storyText = JSON.stringify(converted.story);
          archiveType = "lunii";
        } else {
          const names = entries.slice(0, 20).map(entry => entry.path).join(", ");
          throw new Error("Format 7z non reconnu. Aucun story.json ni index Lunii. Fichiers : " + (names || "aucun"));
        }
      } finally {
        try { await archive.close?.(); } catch (closeError) { console.warn("Fermeture du moteur 7z :", closeError); }
      }
    } else {
      const zip = await JSZip.loadAsync(file);
      const storyFile = zip.file(/(^|\/)story\.json$/i)[0];
      if (storyFile) {
        storyText = await storyFile.async("text");
        zipData = await file.arrayBuffer();
        archiveType = "zip";
      } else {
        const entries = Object.values(zip.files)
          .filter(entry => !entry.dir)
          .map(entry => ({ path: entry.name, file: entry }));
        if (!entries.some(entry => /(?:^|\/)ni$/i.test(entry.path))) {
          throw new Error("Le fichier story.json est absent et aucun index Lunii (ni) n'a été trouvé.");
        }
        status.textContent = "Archive Lunii détectée. Lecture des index…";
        const converted = await convertLuniiArchive(
          entries,
          async entry => {
            if (!entry) throw new Error("Fichier absent de l'archive Lunii.");
            return entry.file.async("uint8array");
          },
          titleFromFile,
          (current, total, path) => {
            status.textContent = "Conversion Lunii : " + current + "/" + total + " ressources · " + path;
          }
        );
        files = converted.files;
        storyText = JSON.stringify(converted.story);
        archiveType = "lunii";
      }
    }

    const story = JSON.parse(storyText);
    if (!Array.isArray(story.stageNodes) || !Array.isArray(story.actionNodes)) {
      throw new Error("Structure de pack non reconnue après conversion.");
    }
    const title = story.title || titleFromFile;
    const cover = await findCoverBlob(story, zipData, files, archiveType);
    const record = {
      id: Date.now() + "-" + title,
      title,
      importedAt: new Date().toISOString(),
      archiveType,
      zip: zipData,
      cover,
      files: archiveType === "7z" || archiveType === "lunii" ? files : null
    };
    await dbRequest("readwrite", s => s.put(record));
    status.textContent = "« " + title + " » ajouté à la bibliothèque de cet appareil.";
    await refreshLibrary();
  } catch (error) {
    console.error(error);
    status.textContent = "Import impossible : " + (error.message || "archive invalide");
  } finally {
    document.querySelector("#file").value = "";
  }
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
    if ((record.archiveType === "7z" || record.archiveType === "lunii") && Array.isArray(record.files)) {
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
