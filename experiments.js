// Chaque essai garde ses entrées et son résultat exacts, indépendamment de la galerie JPEG.
let currentTrial = null;
let currentDiffusionCandidate = null;
let trialDatabase;

function maskFrame(values, width, height) {
  const frame = new ImageData(width, height);
  for (let i = 0; i < values.length; i++) {
    const k = 4 * i;
    frame.data[k] = frame.data[k + 1] = frame.data[k + 2] = values[i] ? 255 : 0;
    frame.data[k + 3] = 255;
  }
  return frame;
}

function trialInfo(engine, seed, prompt, seconds) {
  const base = maskBase === refinedSam && refinedSam ? 'SAM à deux points' : 'SAM à un point';
  const isRaw = maskBase && mask.every((v, i) => v === maskBase.mask[i]);
  return {
    moteur: engine, modèle: engine === 'Diffusion' ? 'stable-diffusion-v1-5/stable-diffusion-inpainting' : 'Texture autorégressive locale',
    photo: demo ? 'Salon témoin' : 'Photo importée', dimensions: [original.width, original.height],
    masque: maskBase ? (isRaw ? base + ' brut' : 'Corrigé depuis ' + base) : 'Sélection locale',
    pixels: mask.reduce((a,b) => a+b, 0), iou: reference ? overlap(mask,reference) : null,
    sam: rawSam ? {modèle: rawSam.model, point: rawSam.point, duréeAllerRetourS: rawSam.seconds, iouBrute: rawSam.iou,
      points: rawSam.points, labels: [1],
      affinage: refinedSam ? {points: refinedSam.points, labels: [1, 1],
        duréeAllerRetourS: refinedSam.seconds, iouBrute: refinedSam.iou} : null} : null,
    couleur: $('color').value, matière: $('texture').value, graine: seed, consigne: prompt,
    étapesDiffusion: engine === 'Diffusion' ? 28 : null, duréeTotaleS: seconds, date: new Date().toISOString()
  };
}

function experimentsDB() {
  if (!trialDatabase) trialDatabase = new Promise((resolve, reject) => {
    const request = indexedDB.open('atelier-matiere-essais', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('essais', {autoIncrement:true});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { trialDatabase = null; throw error; });
  return trialDatabase;
}

async function persistTrial() {
  const trial = currentTrial, source = original, output = result;
  if (!trial || !output) return;
  const selection = mask.slice();
  const candidate = currentDiffusionCandidate;
  const raw = rawSam?.mask, refined = refinedSam?.mask;
  $('keep-trial').disabled = true;
  try {
    const frame = maskFrame(selection, source.width, source.height);
    const [photo, masque, image, samBrut, samDeuxPoints, diffusionBrute] = await Promise.all([
      pngBlob(source), pngBlob(frame), pngBlob(output),
      raw ? pngBlob(maskFrame(raw, source.width, source.height)) : null,
      refined ? pngBlob(maskFrame(refined, source.width, source.height)) : null,
      candidate ? pngBlob(candidate) : null
    ]);
    const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      v => v.toString(16).padStart(2,'0')).join('');
    const [photoSHA256, masqueSHA256] = await Promise.all([digest(source.data), digest(selection)]);
    const db = await experimentsDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('essais', 'readwrite');
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
      tx.objectStore('essais').add({info:{...trial, photoSHA256, masqueSHA256}, photo, masque, image, samBrut, samDeuxPoints, diffusionBrute});
    });
    await listTrials();
    message('Essai conservé sur cet appareil avec ses images et ses paramètres.');
  } catch (error) {
    message('Enregistrement de l’essai impossible : ' + error.message);
  } finally { $('keep-trial').disabled = !currentTrial; }
}

let trialUrls = [];
let listVersion = 0;
async function listTrials() {
  const version = ++listVersion;
  const db = await experimentsDB();
  const entries = await new Promise((resolve,reject) => {
    const r = db.transaction('essais').objectStore('essais').getAll();
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
  if (version !== listVersion) return;
  const box = $('trial-list');
  box.replaceChildren();
  trialUrls.forEach(url=>URL.revokeObjectURL(url)); trialUrls = [];
  for (const entry of entries.reverse()) {
    const details = document.createElement('details'), title = document.createElement('summary');
    title.textContent = (entry.info.traitement || entry.info.moteur) + ' · ' + entry.info.masque + ' · graine ' + entry.info.graine + ' · ' + new Date(entry.info.date).toLocaleTimeString();
    details.append(title);
    for (const [label, blob] of [['Photo',entry.photo],['SAM brut · un point',entry.samBrut],['SAM brut · deux points',entry.samDeuxPoints],['Masque utilisé',entry.masque],['Proposition brute du serveur',entry.diffusionBrute],['Résultat',entry.image]]) {
      if (!blob) continue;
      const figure = document.createElement('figure'), caption = document.createElement('figcaption'), img = new Image();
      const url = URL.createObjectURL(blob); trialUrls.push(url);
      img.src = url; img.loading = 'lazy'; img.style.maxWidth = '100%'; img.alt = label; caption.textContent = label;
      figure.append(img,caption); details.append(figure);
    }
    const meta = document.createElement('pre');
    meta.textContent = JSON.stringify(entry.info, null, 2);
    meta.style.overflowWrap = 'anywhere';
    details.append(meta); box.append(details);
  }
}
