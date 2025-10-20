// Utilidades
const VIDEO_EXTS = [".mp4", ".webm", ".ogg", ".ogv", ".mov", ".m4v", ".mkv"]; // MKV/MOV podem não tocar em todos navegadores
const DB_NAME = "fs-handles";
const STORE_NAME = "dir-store";
const DIR_KEY = "downloads-dir";

const el = {
  chooseDirBtn: document.getElementById("chooseDirBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  clearAccessBtn: document.getElementById("clearAccessBtn"),
  status: document.getElementById("status"),
  videoGrid: document.getElementById("videoGrid"),
  supportNotice: document.getElementById("supportNotice"),
  dirPickerWrapper: document.getElementById("dirPickerWrapper"),
  dirInput: document.getElementById("dirInput"),
};

function isVideoFile(name) {
  const lower = name.toLowerCase();
  return VIDEO_EXTS.some(ext => lower.endsWith(ext));
}

// IndexedDB helpers para guardar/reusar o handle do diretório
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function saveDirectoryHandle(handle) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(handle, DIR_KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
async function getSavedDirectoryHandle() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(DIR_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function clearSavedDirectoryHandle() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(DIR_KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

// Verificação/solicitação de permissão
async function verifyPermission(dirHandle) {
  try {
    const opts = { mode: "read" };
    const state = await dirHandle.queryPermission(opts);
    if (state === "granted") return true;
    const req = await dirHandle.requestPermission(opts);
    return req === "granted";
  } catch (e) {
    console.warn("Falha ao verificar permissão:", e);
    return false;
  }
}

// Listagem de arquivos de vídeo (apenas raiz da pasta)
async function getVideoFiles(dirHandle) {
  const files = [];
  for await (const [name, handle] of dirHandle.entries()) {
    if (handle.kind === "file" && isVideoFile(name)) {
      const file = await handle.getFile();
      files.push({ name, file });
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0, b = bytes;
  while (b >= 1024 && i < units.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(1)} ${units[i]}`;
}

function clearGrid() {
  el.videoGrid.innerHTML = "";
}

function renderVideos(files) {
  clearGrid();
  if (!files.length) {
    el.videoGrid.innerHTML = "<p>Nenhum vídeo encontrado na pasta selecionada.</p>";
    return;
  }
  for (const { name, file } of files) {
    const url = URL.createObjectURL(file);
    const card = document.createElement("article");
    card.className = "card";

    const wrap = document.createElement("div");
    wrap.className = "video-wrap";

    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata"; // não baixa tudo, apenas metadados
    video.src = url; // sem autoplay

    wrap.appendChild(video);

    const meta = document.createElement("div");
    meta.className = "meta";
    const nameEl = document.createElement("div");
    nameEl.className = "name";
    nameEl.textContent = name;
    const sizeEl = document.createElement("div");
    sizeEl.className = "size";
    sizeEl.textContent = formatSize(file.size);
    meta.appendChild(nameEl);
    meta.appendChild(sizeEl);

    card.appendChild(wrap);
    card.appendChild(meta);

    // liberar URL ao sair
    card.addEventListener("remove", () => URL.revokeObjectURL(url));

    el.videoGrid.appendChild(card);
  }
}

async function refreshFromHandle(dirHandle) {
  if (!dirHandle) return;
  const has = await verifyPermission(dirHandle);
  if (!has) {
    el.status.textContent = "Permissão negada. Selecione a pasta novamente.";
    return;
  }
  el.status.textContent = `Pasta atual: ${dirHandle.name || "(nome indisponível)"}`;
  const files = await getVideoFiles(dirHandle);
  renderVideos(files);
}

async function setup() {
  // Fallback para ambientes sem File System Access API
  const fsSupported = !!window.showDirectoryPicker;
  const secure = window.isSecureContext;

  if (!fsSupported || !secure) {
    // Mostrar aviso e seletor de diretório baseado em input
    el.supportNotice.hidden = false;
    el.dirPickerWrapper.hidden = false;
    el.chooseDirBtn.disabled = true;
    el.clearAccessBtn.disabled = true;
    el.refreshBtn.disabled = true;
    el.status.textContent = "Modo compatibilidade: selecione a pasta manualmente (sem servidor).";

    el.dirInput.addEventListener("change", async (ev) => {
      const files = Array.from(ev.target.files || [])
        .filter(f => isVideoFile(f.name))
        .map(f => ({ name: f.name, file: f }));
      renderVideos(files);
      el.status.textContent = `Pasta escolhida com ${files.length} vídeo(s).`;
    });
    return;
  }

  // Tentar reusar diretório salvo
  try {
    const saved = await getSavedDirectoryHandle();
    if (saved) {
      await navigator.storage.persist?.(); // pedir armazenamento persistente (se suportado)
      await refreshFromHandle(saved);
      // Bind ações
      el.refreshBtn.onclick = () => refreshFromHandle(saved);
      el.clearAccessBtn.onclick = async () => {
        await clearSavedDirectoryHandle();
        el.status.textContent = "Acesso apagado. Selecione a pasta novamente.";
        clearGrid();
      };
    } else {
      el.status.textContent = "Selecione sua pasta Vídeos para listar os vídeos.";
    }
  } catch (e) {
    console.warn("Erro ao restaurar pasta salva:", e);
  }

  // Botão para escolher pasta (precisa de interação do usuário)
  el.chooseDirBtn.addEventListener("click", async () => {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: "read", startIn: "videos" });
      const ok = await verifyPermission(dirHandle);
      if (!ok) {
        el.status.textContent = "Permissão não concedida.";
        return;
      }
      await saveDirectoryHandle(dirHandle);
      await navigator.storage.persist?.();
      el.status.textContent = `Pasta atual: ${dirHandle.name || "(nome indisponível)"}`;
      await refreshFromHandle(dirHandle);
      // Rebind botões com novo handle
      el.refreshBtn.onclick = () => refreshFromHandle(dirHandle);
      el.clearAccessBtn.onclick = async () => {
        await clearSavedDirectoryHandle();
        el.status.textContent = "Acesso apagado. Selecione a pasta novamente.";
        clearGrid();
      };
    } catch (e) {
      console.error("Erro ao escolher diretório:", e);
      el.status.textContent = "Não foi possível acessar a pasta. Tente novamente.";
    }
  });
}

setup();