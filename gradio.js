// API HTTP publique de Gradio 5 : upload, demande en file, événements, puis PNG.
function gradioOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('Saisissez le lien HTTPS affiché dans Colab.'); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw Error('Le serveur Gradio doit avoir une adresse HTTPS.');
  }
  return url.origin;
}

async function gradioImage(server, endpoint, args, width, height, signal) {
  const base = gradioOrigin(server);
  const api = base + '/gradio_api';
  async function request(url, options = {}) {
    let reply;
    try { reply = await fetch(url, {...options, signal, credentials: 'omit'}); }
    catch (error) {
      if (signal.aborted) throw error;
      throw Error('Serveur inaccessible. Vérifiez le réseau et le lien actif dans Colab.');
    }
    if (!reply.ok) throw Error('Gradio HTTP ' + reply.status + '. Vérifiez le lien, la session et la dernière cellule de Colab.');
    return reply;
  }
  const form = new FormData();
  const images = args.filter(arg => arg instanceof Blob);
  images.forEach((blob, i) => form.append('files', blob, i === 0 ? 'photo.png' : 'masque.png'));
  const upload = await request(api + '/upload', {method: 'POST', body: form});
  if (!upload.headers.get('content-type')?.includes('json')) throw Error('Adresse Gradio expirée ou service incorrect.');
  const paths = await upload.json();
  if (!Array.isArray(paths) || paths.length !== images.length) throw Error('Téléversement incomplet.');
  let next = 0;
  const data = args.map(arg => arg instanceof Blob
    ? {path: paths[next++], meta: {_type: 'gradio.FileData'}} : arg);
  const route = api + '/call/' + endpoint;
  const submission = await request(route, {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({data})});
  const {event_id} = await submission.json();
  if (!event_id) throw Error('Gradio n’a pas confirmé la mise en file.');
  const events = await request(route + '/' + encodeURIComponent(event_id));
  // Pour une fonction non génératrice Gradio ferme le flux après complete/error.
  const blocks = (await events.text()).replace(/\r/g, '').split('\n\n');
  let file;
  for (const block of blocks) {
    if (block.startsWith('event: error')) throw Error('Échec du modèle. Consultez la cellule Colab pour le détail (GPU, mémoire ou erreur de calcul).');
    if (block.startsWith('event: complete\n')) {
      const line = block.split('\n').find(s => s.startsWith('data: '));
      if (line) file = JSON.parse(line.slice(6))?.[0];
    }
  }
  if (!file?.path) throw Error('Session interrompue avant la réception du résultat.');
  const reply = await request(api + '/file=' + file.path.split('/').map(encodeURIComponent).join('/'));
  const bitmap = await createImageBitmap(await reply.blob());
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw Error('Dimensions du résultat incompatibles avec la photo envoyée.');
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  } finally { bitmap.close(); }
}

function imageCanvas(frame) {
  const canvas = document.createElement('canvas');
  canvas.width = frame.width; canvas.height = frame.height;
  canvas.getContext('2d').putImageData(frame, 0, 0);
  return canvas;
}

function pngBlob(frame) {
  return new Promise((resolve, reject) => imageCanvas(frame).toBlob(
    blob => blob ? resolve(blob) : reject(Error('Encodage PNG impossible.')), 'image/png'));
}
