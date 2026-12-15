import JSZip from "jszip";
import { initParents, ensurePersistentStorage, getMaxVolume } from "./parents.js";
import { Archive } from "libarchive.js";
import NoSleep from "nosleep.js";
import { registerSW } from "virtual:pwa-register";
import "./style.css";
import "./boite.css";
import { initVeille } from "./veille.js";
import { initIOS, setVolumeCap } from "./ios.js";
import { normalizeStory } from "./story.js";

const app = document.querySelector("#app");
const DB_NAME = "lecteur-histoires";
Archive.init({ workerUrl: `${import.meta.env.BASE_URL}libarchive/worker-bundle.js` });
let db, pack = null, stageMap = new Map(), actionMap = new Map();
let availablePacks = [], selectedPackIndex = 0;
let currentStage = null, currentAction = null, selectedIndex = 0;
const audio = new Audio();
audio.volume = getMaxVolume(); // Limitation logicielle, relative au volume du téléphone.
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
    const fail = () => reject(tx.error || new Error("La mémoire du navigateur a refusé l'enregistrement (navigation privée ?)."));
    tx.oncomplete = resolve;
    tx.onerror = fail;
    tx.onabort = fail;
    try { operation(tx.objectStore("packs")); } catch (error) { reject(error); }
  });
}
// Safari (iPhone) enregistre mal les Blob dans IndexedDB : on stocke des octets bruts.
async function toStored(blob) {
  return blob ? { data: await blob.arrayBuffer(), type: blob.type || "" } : null;
}
function toBlob(value) {
  if (!value) return null;
  if (value instanceof Blob) return value;
  return value.data ? new Blob([value.data], { type: value.type || "" }) : null;
}
function listPacks() {
  return new Promise((resolve, reject) => {
    const req = db.transaction("packs").objectStore("packs").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function renderShell() {
  app.innerHTML = '<header id="library-header">' +
    '<label class="add-story" id="add-story"><span class="add-symbol">＋</span><span>AJOUTER UNE HISTOIRE</span><span class="progress-ring" id="progress-ring" aria-hidden="true"></span><input id="file" type="file" accept=".zip,.7z,application/zip,application/x-7z-compressed"></label>' +
    '<button id="install" hidden>Installer</button></header>' +
    '<main><section id="player"><div class="box-player">' +
    '<div class="left-controls"><div class="arrows"><button id="left" aria-label="Précédent">‹</button><button id="right" aria-label="Suivant">›</button></div></div>' +
    '<div class="device"><div class="screen"><div id="view"></div></div></div>' +
    '<div class="right-controls"><button id="home" aria-label="Accueil"><span>⌂</span><small>Accueil</small></button><button id="play" aria-label="Pause"><span>Ⅱ</span><small>Pause</small></button><button id="ok" class="ok"><span>OK</span><small>Valider</small></button></div>' +
    '</div><p id="playing"></p><p id="rotate-hint">Tournez votre appareil en mode paysage pour profiter du lecteur.</p></section><p id="status" role="status" aria-live="polite"></p></main>' +
    '<footer id="library-footer" class="foot">Atelier d\'histoires (by VB) · Créé le 02/12/2026</footer>';
}
// Son du titre du pack (couverture), mis en cache dans l'enregistrement après la première lecture.
async function getPackTitleAudio(record) {
  if (record.titleAudio) return toBlob(record.titleAudio);
  try {
    let zip = null, files = null;
    if (Array.isArray(record.files)) files = new Map(record.files.map(entry => [entry.path, toBlob(entry.blob)]));
    else if (record.zip) zip = await JSZip.loadAsync(record.zip);
    else return null;
    const storyEntry = zip ? zip.file(/(^|\/)story\.json$/i)[0]
      : [...files.entries()].find(([path]) => path.split("/").pop().toLowerCase() === "story.json")?.[1];
    if (!storyEntry) return null;
    const story = normalizeStory(JSON.parse(zip ? await storyEntry.async("text") : await storyEntry.text()));
    const name = story.stageNodes?.find(stage => stage.type === "cover")?.audio;
    if (!name) return null;
    let blob = null;
    if (zip) {
      const file = zip.file("assets/" + name);
      if (file) blob = new Blob([await file.async("arraybuffer")], { type: "audio/mpeg" });
    } else {
      blob = [...files.entries()].find(([path]) => path.toLowerCase().endsWith(("assets/" + name).toLowerCase()))?.[1] || null;
    }
    if (blob) { record.titleAudio = await toStored(blob); dbRequest("readwrite", s => s.put(record)).catch(() => {}); }
    return blob;
  } catch (error) {
    console.warn("Son du titre du pack illisible", error);
    return null;
  }
}
let selectorToken = 0;
async function renderPackSelector(announce = false) {
  const token = ++selectorToken;
  const rows = await listPacks();
  availablePacks = rows;
  if (selectedPackIndex >= rows.length) selectedPackIndex = Math.max(0, rows.length - 1);
  const view = document.querySelector("#view");
  document.querySelector("#player").classList.remove("story-mode");
  document.querySelector("#playing").textContent = "";
  audio.pause(); audio.removeAttribute("src"); audio.load();
  if (!rows.length) {
    view.innerHTML = '<div class="art art-empty" aria-hidden="true">✦</div><small>BIENVENUE</small><h2>Ajoute une histoire</h2><p class="device-hint">Appuie sur « Ajouter une histoire » en haut de l\'écran</p>';
    document.querySelector("#left").disabled = true;
    document.querySelector("#right").disabled = true;
    document.querySelector("#ok").disabled = true;
    return;
  }
  document.querySelector("#left").disabled = false;
  document.querySelector("#right").disabled = false;
  document.querySelector("#ok").disabled = false;
  const selected = rows[selectedPackIndex];
  const coverBlob = toBlob(selected.cover);
  const coverUrl = coverBlob ? URL.createObjectURL(coverBlob) : null;
  if (coverUrl) objectUrls.push(coverUrl);
  view.innerHTML = (coverUrl ? '<div class="art" id="selector-art"></div>' : '<div class="art art-empty" aria-hidden="true">✦</div>') +
    '<small>CHOISIS TON HISTOIRE · ' + (selectedPackIndex + 1) + ' / ' + rows.length + '</small><h2>' + esc(selected.title) + '</h2><p class="device-hint">‹  › pour choisir · OK pour écouter</p>';
  if (coverUrl) document.querySelector("#selector-art").style.backgroundImage = 'url("' + coverUrl + '")';
  if (!announce) return;
  // Comme la boîte : le titre du pack est annoncé à voix haute à chaque changement.
  const titleAudio = await getPackTitleAudio(selected);
  if (!titleAudio || token !== selectorToken || pack) return;
  const url = URL.createObjectURL(titleAudio);
  objectUrls.push(url);
  audio.onended = null;
  audio.src = url;
  audio.play().catch(() => {});
}
async function deleteSelectedPack() {
  const selected = availablePacks[selectedPackIndex];
  if (!selected) return;
  await dbRequest("readwrite", s => s.delete(selected.id));
  selectedPackIndex = Math.max(0, selectedPackIndex - 1);
  await renderPackSelector();
  setImportStatus("« " + selected.title + " » supprimé.");
}
function movePackSelection(delta) {
  if (!availablePacks.length) return;
  selectedPackIndex = (selectedPackIndex + delta + availablePacks.length) % availablePacks.length;
  renderPackSelector(true);
}
function setImportStatus(message) {
  const status = document.querySelector("#status");
  if (status) status.textContent = message;
  const ring = document.querySelector("#progress-ring");
  if (!ring) return;
  const match = String(message).match(/(?:Décompression 7z)\s*:\s*(\d+)\s*\/\s*(\d+)/i);
  if (match && Number(match[2]) > 0) {
    ring.classList.remove("indeterminate");
    ring.style.setProperty("--progress", (Math.min(1, Number(match[1]) / Number(match[2])) * 360) + "deg");
  } else {
    ring.classList.add("indeterminate");
  }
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
    document.querySelector("#add-story")?.classList.add("is-importing");
    setImportStatus("Vérification et décompression du pack…");
    let files = [], zipData = null, storyText = "", archiveType = "zip";
    const is7z = /\.7z$/i.test(file.name);

    if (is7z) {
      setImportStatus("Ouverture de l'archive 7z…");
      const archive = await withTimeout(
        Archive.open(file),
        90000,
        "Le moteur 7z ne répond pas. Vérifie que le pack n'est pas protégé par mot de passe."
      );
      try {
        setImportStatus("Lecture du contenu du pack 7z…");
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
        setImportStatus("Décompression optimisée de l'archive 7z…");
        let extractedCount = 0;
        const extractedTree = await withTimeout(
          archive.extractFiles(entry => {
            extractedCount++;
            const currentPath = String(entry?.path || "") + String(entry?.file?.name || "");
            setImportStatus("Décompression 7z : " + extractedCount + "/" + entries.length +
              (currentPath ? " · " + currentPath : ""));
          }),
          180000,
          "La décompression 7z est trop longue ou le moteur ne répond plus."
        );
        const extractedEntries = flattenArchive(extractedTree);
        if (!extractedEntries.length) throw new Error("Aucun fichier n'a pu être extrait de cette archive 7z.");
        files = extractedEntries;
        const storySource = extractedEntries.find(entry => entry.path.split("/").pop().toLowerCase() === "story.json");
        if (storySource) {
          storyText = await storySource.blob.text();
          archiveType = "7z";
        } else {
          const names = entries.slice(0, 20).map(entry => entry.path).join(", ");
          throw new Error("Format 7z non reconnu : aucun story.json. Fichiers : " + (names || "aucun"));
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
        throw new Error("Le fichier story.json est absent : ce n'est pas un pack exporté par Atelier d'histoires.");
      }
    }

    const story = normalizeStory(JSON.parse(storyText));
    if (!Array.isArray(story.stageNodes) || !Array.isArray(story.actionNodes)) {
      throw new Error("Structure de pack non reconnue après conversion.");
    }
    const title = story.title || titleFromFile;
    const cover = await findCoverBlob(story, zipData, files, archiveType);
    // Identifiant stable écrit par l'éditeur sur la couverture : un pack réimporté remplace l'ancien.
    const packKey = story.stageNodes.find(stage => stage.type === "cover")?.uuid || null;
    const existing = (await listPacks()).find(row =>
      (packKey && row.packKey === packKey) || (!row.packKey && row.title === title));
    const record = {
      id: existing?.id || Date.now() + "-" + title,
      title,
      packKey,
      version: Number(story.version) || 1,
      importedAt: new Date().toISOString(),
      archiveType,
      zip: zipData,
      cover: await toStored(cover),
      files: archiveType === "7z"
        ? await Promise.all(files.map(async entry => ({ path: entry.path, blob: await toStored(entry.blob) })))
        : null
    };
    await dbRequest("readwrite", s => s.put(record));
    const persisted = await ensurePersistentStorage();
    setImportStatus("« " + title + " » " + (existing ? "mis à jour (version " + record.version + ")." : "ajouté.") +
      (persisted ? "" : " Garde le fichier sur le téléphone : il pourrait être effacé si la mémoire est pleine."));
    selectedPackIndex = Math.max(0, (await listPacks()).findIndex(row => row.id === record.id));
    await renderPackSelector();
  } catch (error) {
    console.error(error);
    setImportStatus("Import impossible : " + (error?.message || "archive invalide"));
  } finally {
    document.querySelector("#add-story")?.classList.remove("is-importing");
    document.querySelector("#progress-ring")?.classList.remove("indeterminate");
    document.querySelector("#progress-ring")?.style.setProperty("--progress", "0deg");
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
  player.hidden = false;
  // Ces appels doivent partir directement du clic utilisateur sur Android.
  const immersivePromise = requestImmersiveMode();
  enableKeepAwake();
  try {
    const record = (await listPacks()).find(p => p.id === id);
    if (!record) throw new Error("Ce pack n'existe plus dans la bibliothèque.");
    let zip = null, files = new Map();
    if (Array.isArray(record.files)) {
      files = new Map(record.files.map(entry => [entry.path, toBlob(entry.blob)]));
    } else {
      zip = await JSZip.loadAsync(record.zip);
    }
    const storyEntry = zip ? zip.file(/(^|\/)story\.json$/i)[0] : [...files.entries()].find(([path]) => path.split("/").pop().toLowerCase() === "story.json")?.[1];
    if (!storyEntry) throw new Error("Le fichier story.json est introuvable.");
    const story = normalizeStory(JSON.parse(zip ? await storyEntry.async("text") : await storyEntry.text()));
    pack = { record, zip, files, story };
    stageMap = new Map(story.stageNodes.map(s => [s.uuid, s]));
    actionMap = new Map(story.actionNodes.map(a => [a.id, a]));
    await immersivePromise;
    const cover = story.stageNodes.find(s => s.type === "cover");
    if (!cover) throw new Error("Écran de couverture introuvable.");
    // Comme la boîte : OK sur un pack ouvre directement son menu.
    if (cover.okTransition?.actionNode && actionMap.has(cover.okTransition.actionNode)) {
      currentStage = cover;
      enterAction(cover.okTransition.actionNode, cover.okTransition.optionIndex || 0);
    } else {
      await showStage(cover.uuid);
    }
  } catch (error) {
    console.error(error);
    await closePack();
    await renderPackSelector();
    document.querySelector("#status").textContent = "Ouverture impossible : " + (error?.message || error);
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
  // Comme la boîte : OK et les flèches suivent les réglages écrits dans le pack (OK inactif pendant l'histoire).
  const controls = stage.controlSettings || {};
  document.querySelector("#ok").disabled = !(controls.ok ?? stage.type !== "story");
  const image = stage.image || (stage.type === "story" ? storyImage(stage) : null);
  const view = document.querySelector("#view");
  view.innerHTML = `${image ? '<div class="art" id="art"></div>' : '<div class="art art-empty" aria-hidden="true">✦</div>'}<small>${stage.type === "cover" ? "BIENVENUE" : stage.type === "story" ? "HISTOIRE EN COURS" : stage.type === "menu.questionstage" ? "CHOISIS TON HISTOIRE" : "SÉLECTION"}</small><h2>${esc(stage.name)}</h2>`;
  if (image) {
    const url = await getAssetUrl(image);
    if (url && currentStage === stage) document.querySelector("#art").style.backgroundImage = `url("${url}")`;
  }
  audio.pause(); audio.removeAttribute("src"); audio.load(); audio.volume = getMaxVolume();
  const playStageAudio = async () => {
    if (!stage.audio || currentStage !== stage) return;
    const url = await getAssetUrl(stage.audio);
    if (url && currentStage === stage) {
      audio.src = url;
      audio.play().catch(() => { document.querySelector("#playing").textContent = "Touchez Lecture pour démarrer le son."; });
    } else if (!url && currentStage === stage) {
      document.querySelector("#playing").textContent = "Son introuvable dans ce pack : appuie sur Maison pour revenir.";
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
// L'éditeur met l'image sur le titre : pendant l'histoire, on reprend l'image du titre choisi.
function storyImage(story) {
  const action = [...actionMap.values()].find(a => a.options?.includes(story.uuid));
  if (!action) return null;
  return [...stageMap.values()].find(s => s.okTransition?.actionNode === action.id && s.image)?.image || null;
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
  if (document.querySelector("#ok").disabled) return;
  const transition = currentStage?.okTransition;
  if (!transition?.actionNode) { if (currentStage?.type === "story") goHome(); return; }
  enterAction(transition.actionNode, transition.optionIndex || 0);
}
async function goHome() {
  if (pack) await closePack();
  await renderPackSelector(true);
}
// Comme la boîte : Maison remonte d'un cran (histoire → son menu, sous-menu → menu parent),
// et revient au choix des packs depuis le menu principal.
function pressHome() {
  const transition = pack && currentStage?.homeTransition;
  if (transition?.actionNode && actionMap.has(transition.actionNode)) {
    enterAction(transition.actionNode, transition.optionIndex || 0);
  } else {
    goHome();
  }
}
function updatePlayButton() {
  const button = document.querySelector("#play");
  if (!button) return;
  const paused = audio.paused;
  button.innerHTML = paused ? '<span aria-hidden="true">▶</span><small>Lecture</small>' : '<span aria-hidden="true">Ⅱ</span><small>Pause</small>';
  button.setAttribute("aria-label", paused ? "Lecture" : "Pause");
}
function bind() {
  document.querySelector("#file").addEventListener("change", e => importPack(e.target.files?.[0]));
  const hideAddBanner = () => document.querySelector("#add-story")?.classList.add("banner-hidden");
  document.querySelector("#left").addEventListener("click", () => { hideAddBanner(); if (pack) moveSelection(-1); else movePackSelection(-1); });
  document.querySelector("#right").addEventListener("click", () => { hideAddBanner(); if (pack) moveSelection(1); else movePackSelection(1); });
  document.querySelector("#ok").addEventListener("click", () => { hideAddBanner(); enableKeepAwake(); if (pack) activate(); else if (availablePacks[selectedPackIndex]) loadPack(availablePacks[selectedPackIndex].id); });
  document.querySelector("#home").addEventListener("click", () => { hideAddBanner(); enableKeepAwake(); pressHome(); });
  document.querySelector("#play").addEventListener("click", () => {
    hideAddBanner();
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
    // Entrée ou Espace sur un bouton déclenche déjà son clic : ne pas agir deux fois.
    if ((e.key === "Enter" || e.key === " ") && e.target.closest?.("button, input, label, dialog")) return;
    if (e.key === "ArrowLeft") { if (pack) moveSelection(-1); else movePackSelection(-1); }
    if (e.key === "ArrowRight") { if (pack) moveSelection(1); else movePackSelection(1); }
    if (e.key === "Enter" || e.key === " ") { if (pack) activate(); else if (availablePacks[selectedPackIndex]) loadPack(availablePacks[selectedPackIndex].id); }
    if (e.key === "Escape") pressHome();
  });
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; document.querySelector("#install").hidden = false; });
async function startApplication() {
  try {
    initMediaSession(audio, () => ({
      title: currentStage?.name || availablePacks[selectedPackIndex]?.title,
      album: pack?.story?.title || "",
      artwork: document.querySelector("#art, #selector-art")?.style.backgroundImage.match(/url\("(.+)"\)/)?.[1]
    }));
    renderShell();
    app.removeAttribute("style"); // styles du message de démarrage, sinon marges claires autour du lecteur
    initIOS(audio, getMaxVolume);
    window.__lecteurBootOk?.();
    bind();
    initVeille(audio, () => {
      keepAwakeWanted = false;
      try { noSleep.disable(); } catch (_) {}
      releaseWakeLock();
    });
    try {
      db = await openDatabase();
      await renderPackSelector();
      if (availablePacks.length) ensurePersistentStorage();
      initParents({
        getSelectedPack: () => (pack ? null : availablePacks[selectedPackIndex] || null),
        deleteSelectedPack,
        addPack: () => document.querySelector("#file").click(),
        onVolumeChange: volume => { audio.volume = volume; setVolumeCap(volume); }
      });
    } catch (error) {
      console.error("Initialisation de la bibliothèque impossible", error);
      const status = document.querySelector("#status");
      if (status) status.textContent = "La bibliothèque locale est inaccessible : " + (error?.message || error);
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
import { initMediaSession } from "./media.js";
