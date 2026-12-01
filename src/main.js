import JSZip from "jszip";
import { registerSW } from "virtual:pwa-register";
import "./style.css";

const app = document.querySelector("#app");
const DB_NAME = "lecteur-histoires";
let db, pack = null, stageMap = new Map(), actionMap = new Map();
let currentStage = null, currentAction = null, selectedIndex = 0;
const audio = new Audio();
let objectUrls = [];
let installPrompt = null;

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
    <header><div class="brand"><b>✦</b><span><small>LECTEUR AUTONOME</small><strong>Mes histoires</strong></span></div><button id="install" hidden>Installer</button></header>
    <main>
      <section id="library">
        <div class="intro"><small>LA PETITE CONTEUSE DE SECOURS</small><h1>Les histoires<br><i>à portée de main.</i></h1><p>Importez un pack ZIP créé avec Atelier d'histoires. Il sera conservé sur cet appareil pour une écoute hors connexion.</p></div>
        <label class="import">＋ Ajouter un pack ZIP<input id="file" type="file" accept=".zip,application/zip"></label>
        <p id="status">Aucun compte, aucun envoi de fichiers.</p>
        <h2 class="section">MA BIBLIOTHÈQUE</h2><div id="packs"></div>
      </section>
      <section id="player" hidden>
        <button id="back" class="back">‹ Bibliothèque</button>
        <div class="device"><div class="screen"><small>MES HISTOIRES</small><div id="view"></div><footer>MOLETTE POUR NAVIGUER · OK POUR CHOISIR</footer></div></div>
        <div class="controls"><div><button id="left" aria-label="Précédent">‹</button><button id="ok" class="ok">OK</button><button id="right" aria-label="Suivant">›</button></div><div class="transport"><button id="home">⌂ Accueil</button><button id="play">Ⅱ Pause</button></div></div>
        <p id="playing"></p>
      </section>
    </main>
    <footer class="foot">LECTEUR D'HISTOIRES · VERSION 0.1 · MODE HORS LIGNE</footer>`;
}
async function refreshLibrary() {
  const rows = await listPacks(), el = document.querySelector("#packs");
  el.innerHTML = rows.length ? rows.map(p => `<article><button data-open="${esc(p.id)}"><b>♫</b><span><strong>${esc(p.title)}</strong><small>Enregistré sur cet appareil</small></span>›</button><button data-delete="${esc(p.id)}" aria-label="Supprimer">×</button></article>`).join("") : '<p class="empty">Aucun pack pour le moment.</p>';
  el.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => loadPack(b.dataset.open)));
  el.querySelectorAll("[data-delete]").forEach(b => b.addEventListener("click", async () => {
    if (confirm("Supprimer ce pack de l'appareil ?")) { await dbRequest("readwrite", s => s.delete(b.dataset.delete)); refreshLibrary(); }
  }));
}
async function importPack(file) {
  if (!file) return;
  const status = document.querySelector("#status");
  try {
    status.textContent = "Vérification du pack…";
    const zip = await JSZip.loadAsync(file), storyFile = zip.file("story.json");
    if (!storyFile) throw new Error("Le fichier story.json est absent.");
    const story = JSON.parse(await storyFile.async("text"));
    if (!Array.isArray(story.stageNodes) || !Array.isArray(story.actionNodes)) throw new Error("Structure de pack non reconnue.");
    const title = story.title || file.name.replace(/\.zip$/i, "");
    const record = { id: `${Date.now()}-${title}`, title, importedAt: new Date().toISOString(), zip: await file.arrayBuffer() };
    await dbRequest("readwrite", s => s.put(record));
    status.textContent = `« ${title} » ajouté à la bibliothèque de cet appareil.`;
    await refreshLibrary();
  } catch (error) {
    console.error(error); status.textContent = "Import impossible : " + (error.message || "archive invalide");
  } finally { document.querySelector("#file").value = ""; }
}
async function closePack() {
  audio.pause(); audio.removeAttribute("src"); audio.load();
  objectUrls.forEach(URL.revokeObjectURL); objectUrls = [];
  pack = null; currentStage = null; currentAction = null;
}
async function loadPack(id) {
  const record = (await listPacks()).find(p => p.id === id);
  if (!record) return;
  try {
    await closePack();
    const zip = await JSZip.loadAsync(record.zip);
    const story = JSON.parse(await zip.file("story.json").async("text"));
    pack = { record, zip, story };
    stageMap = new Map(story.stageNodes.map(s => [s.uuid, s]));
    actionMap = new Map(story.actionNodes.map(a => [a.id, a]));
    document.querySelector("#library").hidden = true;
    document.querySelector("#player").hidden = false;
    const cover = story.stageNodes.find(s => s.type === "cover");
    if (!cover) throw new Error("Écran de couverture introuvable.");
    await showStage(cover.uuid);
  } catch (error) {
    console.error(error);
    document.querySelector("#player").hidden = true;
    document.querySelector("#library").hidden = false;
    document.querySelector("#status").textContent = "Ouverture impossible : " + error.message;
  }
}
async function getAssetUrl(name) {
  if (!name) return null;
  const file = pack.zip.file("assets/" + name);
  if (!file) return null;
  const url = URL.createObjectURL(await file.async("blob"));
  objectUrls.push(url);
  return url;
}
async function showStage(uuid) {
  const stage = stageMap.get(uuid);
  if (!stage) return;
  currentStage = stage;
  const view = document.querySelector("#view");
  view.innerHTML = `${stage.image ? '<div class="art" id="art"></div>' : ''}<small>${stage.type === "cover" ? "BIENVENUE" : stage.type === "story" ? "HISTOIRE" : stage.type === "menu.questionstage" ? "CHOISIS TON HISTOIRE" : "SÉLECTION"}</small><h2>${esc(stage.name)}</h2>${stage.type === "story" ? '<p>Bonne écoute !</p>' : ''}`;
  if (stage.image) {
    const url = await getAssetUrl(stage.image);
    if (url && currentStage === stage) document.querySelector("#art").style.backgroundImage = `url("${url}")`;
  }
  audio.pause(); audio.removeAttribute("src"); audio.load();
  if (stage.audio) {
    const url = await getAssetUrl(stage.audio);
    if (url && currentStage === stage) {
      audio.src = url;
      audio.play().catch(() => { document.querySelector("#playing").textContent = "Touchez Lecture pour démarrer le son."; });
    }
  }
  document.querySelector("#playing").textContent = stage.type === "story" ? "Lecture de l'histoire" : "";
  updatePlayButton();
}
function enterAction(id, optionIndex = 0) {
  const action = actionMap.get(id);
  if (!action || !action.options?.length) return;
  currentAction = action;
  selectedIndex = Math.max(0, Math.min(optionIndex, action.options.length - 1));
  showStage(action.options[selectedIndex]);
}
function moveSelection(delta) {
  if (!currentAction?.options?.length) return;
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
  if (button) button.innerHTML = audio.paused ? "▶ Lecture" : "Ⅱ Pause";
}
function bind() {
  document.querySelector("#file").addEventListener("change", e => importPack(e.target.files?.[0]));
  document.querySelector("#back").addEventListener("click", async () => { await closePack(); document.querySelector("#player").hidden = true; document.querySelector("#library").hidden = false; });
  document.querySelector("#left").addEventListener("click", () => moveSelection(-1));
  document.querySelector("#right").addEventListener("click", () => moveSelection(1));
  document.querySelector("#ok").addEventListener("click", activate);
  document.querySelector("#home").addEventListener("click", goHome);
  document.querySelector("#play").addEventListener("click", () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); updatePlayButton(); });
  audio.addEventListener("play", updatePlayButton);
  audio.addEventListener("pause", updatePlayButton);
  audio.addEventListener("ended", () => {
    if (currentStage?.type === "story" && currentStage.okTransition?.actionNode) {
      const t = currentStage.okTransition; enterAction(t.actionNode, t.optionIndex || 0);
    }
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
document.addEventListener("DOMContentLoaded", async () => {
  renderShell(); db = await openDatabase(); bind(); await refreshLibrary();
  document.querySelector("#install").addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null;
    document.querySelector("#install").hidden = true;
  });
  registerSW({ immediate: true });
});