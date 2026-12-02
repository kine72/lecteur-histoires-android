const GENERIC_KEY = new Uint8Array([
  0x0a, 0x7a, 0xbd, 0x91,
  0xa9, 0x40, 0x54, 0xa7,
  0x6c, 0x9d, 0xd4, 0xbb,
  0xe3, 0xc0, 0xdc, 0xe0
]);
const DELTA = 0x9e3779b9;
const HEADER_SIZE = 0x200;
const NODE_SIZE = 0x2c;
const NODE_CHOICE = 0x10001;
const NODE_INTER = 0x10000;

function decryptLuniiBlock(input) {
  const output = input.slice();
  const length = Math.min(512, output.length);
  const usableLength = length - (length % 4);
  if (usableLength < 8) return output;

  const count = usableLength / 4;
  const dataView = new DataView(output.buffer, output.byteOffset, usableLength);
  const words = new Uint32Array(count);
  const keyView = new DataView(GENERIC_KEY.buffer);
  const key = new Uint32Array(4);

  for (let i = 0; i < count; i++) words[i] = dataView.getUint32(i * 4, true);
  for (let i = 0; i < 4; i++) key[i] = keyView.getUint32(i * 4, true);

  // Le firmware Lunii V1/V2 utilise un nombre de tours spécifique au format Lunii.
  const rounds = Math.max(1, Math.floor(1 + 52 / count));
  let sum = Math.imul(rounds, DELTA) >>> 0;

  for (let round = 0; round < rounds; round++) {
    const e = (sum >>> 2) & 3;
    let y = words[0];
    for (let p = count - 1; p > 0; p--) {
      const z = words[p - 1];
      const current = words[p];
      const mix = (
        ((((z >>> 5) ^ (y << 2)) + ((y >>> 3) ^ (z << 4))) ^
        ((sum ^ y) + (key[(p & 3) ^ e] ^ z)))
      ) >>> 0;
      y = words[p] = (current - mix) >>> 0;
    }
    const z = words[count - 1];
    const current = words[0];
    const mix = (
      ((((z >>> 5) ^ (y << 2)) + ((y >>> 3) ^ (z << 4))) ^
      ((sum ^ y) + (key[e] ^ z)))
    ) >>> 0;
    words[0] = (current - mix) >>> 0;
    sum = (sum - DELTA) >>> 0;
  }

  for (let i = 0; i < count; i++) dataView.setUint32(i * 4, words[i], true);
  return output;
}

function readIndexStrings(bytes, label) {
  const value = new TextDecoder("utf-8").decode(bytes).replace(/\0/g, "");
  const ids = [...value.matchAll(/000[\\/]([0-9a-f]{8})/gi)].map(match => match[1].toUpperCase());
  if (!ids.length) throw new Error(`Index Lunii ${label} illisible après déchiffrement.`);
  return ids;
}

function readInt32Array(bytes, label) {
  if (!bytes.length || bytes.length % 4 !== 0) {
    throw new Error(`Index Lunii ${label} invalide (taille non multiple de 4).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.byteLength / 4 }, (_, index) => view.getInt32(index * 4, true));
}

function findPath(entries, suffix) {
  const normalizedSuffix = suffix.toLowerCase();
  return entries.find(entry => entry.path.toLowerCase() === normalizedSuffix ||
    entry.path.toLowerCase().endsWith("/" + normalizedSuffix));
}

export async function convertLuniiArchive(entries, readEntry, title, onProgress = () => {}) {
  const niEntry = entries.find(entry => /(?:^|\/)ni$/i.test(entry.path));
  if (!niEntry) throw new Error("Cette archive ne contient pas d'index Lunii (ni).");

  const root = niEntry.path.replace(/\\/g, "/").replace(/\/ni$/i, "");
  const liEntry = findPath(entries, `${root}/li`);
  const riEntry = findPath(entries, `${root}/ri`);
  const siEntry = findPath(entries, `${root}/si`);
  if (!liEntry || !riEntry || !siEntry) {
    throw new Error("Le pack Lunii est incomplet : un index li, ri ou si manque.");
  }
  // Une extraction à la fois : le worker 7z est partagé par toutes les ressources.
  const niBytes = await readEntry(niEntry);
  const liCiphered = await readEntry(liEntry);
  const riCiphered = await readEntry(riEntry);
  const siCiphered = await readEntry(siEntry);

  const li = readInt32Array(decryptLuniiBlock(liCiphered), "li");
  const resources = readIndexStrings(decryptLuniiBlock(riCiphered), "ri");
  const audios = readIndexStrings(decryptLuniiBlock(siCiphered), "si");

  if (niBytes.byteLength < HEADER_SIZE + NODE_SIZE) {
    throw new Error("Index Lunii ni trop court pour contenir les étapes.");
  }
  const niView = new DataView(niBytes.buffer, niBytes.byteOffset, niBytes.byteLength);
  const headerSize = niView.getUint32(4, true);
  const nodeSize = niView.getUint32(8, true);
  const nodeCount = niView.getUint32(12, true);
  const actualHeaderSize = headerSize === HEADER_SIZE ? headerSize : HEADER_SIZE;
  const actualNodeSize = nodeSize === NODE_SIZE ? nodeSize : NODE_SIZE;

  if (!nodeCount || nodeCount > 5000 ||
      niBytes.byteLength < actualHeaderSize + nodeCount * actualNodeSize) {
    throw new Error("L'index Lunii ni ne contient pas un nombre d'étapes cohérent.");
  }

  const nodes = [];
  const referenced = new Set();
  for (let i = 0; i < nodeCount; i++) {
    const offset = actualHeaderSize + i * actualNodeSize;
    const imageIndex = niView.getInt32(offset, true);
    const audioIndex = niView.getInt32(offset + 4, true);
    const nextStart = niView.getInt32(offset + 8, true);
    const nextCount = niView.getInt32(offset + 12, true);
    const optionIndex = niView.getInt32(offset + 16, true);
    const homeStart = niView.getInt32(offset + 20, true);
    const homeCount = niView.getInt32(offset + 24, true);
    const homeOptionIndex = niView.getInt32(offset + 28, true);
    const nodeType = niView.getUint32(offset + 32, true);

    if (nextCount > 0) {
      if (nextStart < 0 || nextStart + nextCount > li.length) {
        throw new Error(`L'étape ${i + 1} contient un renvoi Lunii invalide.`);
      }
      for (const target of li.slice(nextStart, nextStart + nextCount)) {
        if (target < 0 || target >= nodeCount) throw new Error("Un choix Lunii pointe vers une étape inexistante.");
        referenced.add(target);
      }
    }
    nodes.push({ imageIndex, audioIndex, nextStart, nextCount, optionIndex, homeStart, homeCount, homeOptionIndex, nodeType });
  }

  const stageIds = nodes.map((_, index) => `lunii-stage-${index}`);
  const actionNodes = [];
  const stageNodes = nodes.map((node, index) => {
    const id = stageIds[index];
    const actionId = `lunii-action-${index}`;
    const imageId = node.imageIndex >= 0 ? resources[node.imageIndex] : null;
    const audioId = node.audioIndex >= 0 ? audios[node.audioIndex] : null;
    const isChoice = node.nodeType === NODE_CHOICE ||
      (node.nodeType !== NODE_INTER && index !== 0 && referenced.has(index));
    const stage = {
      uuid: id,
      type: index === 0 ? "cover" : isChoice ? "menu.optionstage" : "story",
      name: index === 0 ? title : isChoice ? `Choix ${index}` : `Étape ${index}`,
      image: imageId ? `${imageId}.bmp` : null,
      audio: audioId ? `${audioId}.mp3` : null
    };

    if (node.nextCount > 0) {
      const options = li.slice(node.nextStart, node.nextStart + node.nextCount).map(target => stageIds[target]);
      actionNodes.push({ id: actionId, options });
      stage.okTransition = {
        actionNode: actionId,
        optionIndex: Math.max(0, Math.min(node.optionIndex, options.length - 1))
      };
    }
    if (node.homeCount > 0 && node.homeStart >= 0 && node.homeStart + node.homeCount <= li.length) {
      const homeOptions = li.slice(node.homeStart, node.homeStart + node.homeCount)
        .filter(target => target >= 0 && target < nodeCount).map(target => stageIds[target]);
      if (homeOptions.length) {
        const homeId = `lunii-home-${index}`;
        actionNodes.push({ id: homeId, options: homeOptions });
        stage.homeTransition = {
          actionNode: homeId,
          optionIndex: Math.max(0, Math.min(node.homeOptionIndex, homeOptions.length - 1))
        };
      }
    }
    return stage;
  });

  if (!stageNodes.length || !stageNodes[0].audio && !stageNodes[0].image) {
    throw new Error("L'index Lunii ne contient pas de couverture exploitable.");
  }

  const assets = [];
  const imageIds = new Set(nodes.map(node => node.imageIndex >= 0 ? resources[node.imageIndex] : null).filter(Boolean));
  const audioIds = new Set(nodes.map(node => node.audioIndex >= 0 ? audios[node.audioIndex] : null).filter(Boolean));
  const needed = [
    ...[...imageIds].map(id => ({ id, image: true })),
    ...[...audioIds].map(id => ({ id, image: false }))
  ];

  for (let i = 0; i < needed.length; i++) {
    const { id, image } = needed[i];
    const folder = image ? "rf/000" : "sf/000";
    const extension = image ? ".bmp" : ".mp3";
    const entry = findPath(entries, `${root}/${folder}/${id}`);
    if (!entry) throw new Error(`Ressource Lunii introuvable : ${id}`);
    onProgress(i + 1, needed.length, entry.path);
    const raw = await readEntry(entry);
    const plain = decryptLuniiBlock(raw);
    assets.push({
      path: `assets/${id}${extension}`,
      blob: new Blob([plain], { type: image ? "image/bmp" : "audio/mpeg" })
    });
  }

  const story = {
    format: "v1",
    version: 1,
    title,
    description: "Histoire importée depuis un pack Lunii.",
    nightModeAvailable: false,
    stageNodes,
    actionNodes
  };
  assets.push({
    path: "story.json",
    blob: new Blob([JSON.stringify(story)], { type: "application/json" })
  });
  return { story, files: assets, root };
}
