const $=id=>document.getElementById(id), edit=$('edit'), compare=$('compare');
const context=edit.getContext('2d',{willReadFrequently:true}), cc=compare.getContext('2d');
let original, mask, reference, result, mode='auto', history=[], demo=true, drawing=false, stamp=0;
const loadImage=url=>new Promise((resolve,reject)=>{const im=new Image();if(url.startsWith("https:"))im.crossOrigin="anonymous";im.onload=()=>resolve(im);im.onerror=()=>reject(Error('Image illisible. Essayez un JPEG ou un PNG.'));im.src=url;});
function message(s){$('status').textContent=s;}
function invalidate(){currentTrial=null; cancelAI(); validatedMask=null; syncAIControls(); stamp++;result=null;$('download').removeAttribute('href');show();}
function show(){
 if(!original)return;
 const overlay=new ImageData(new Uint8ClampedArray(original.data),edit.width,edit.height);
 for(let i=0;i<mask.length;i++)if(mask[i]){overlay.data[4*i]=.5*overlay.data[4*i]+110;overlay.data[4*i+1]*=.72;overlay.data[4*i+2]*=.84;}
 context.putImageData(overlay,0,0);cc.putImageData(original,0,0);
 if(result){const x=Math.round(edit.width*Number($('split').value)/100);if(x<edit.width)cc.putImageData(result,0,0,x,0,edit.width-x,edit.height);if(x>0 && x<edit.width){cc.fillStyle='#fff';cc.fillRect(x,0,2,edit.height);}}
 $('selection').textContent=mask.reduce((a,b)=>a+b,0)+' pixels sélectionnés';
 $('save').disabled=!result; $('keep-trial').disabled=!result || !currentTrial;
}
async function openScene(url,isDemo){
 cancelAI(); validatedMask=null; syncAIControls();
 const version=++stamp,im=await loadImage(url);if(version!==stamp)return;
 const f=Math.min(1,800/im.width,650/im.height);
 edit.width=compare.width=Math.max(1,Math.round(im.width*f));edit.height=compare.height=Math.max(1,Math.round(im.height*f));
 context.drawImage(im,0,0,edit.width,edit.height);original=context.getImageData(0,0,edit.width,edit.height);
 rawSam=null; refinedSam=null; maskBase=null; validatedMask=null; currentTrial=null;
 if(mode==='sam2')setMode('sam');
 demo=isDemo;reference=null;mask=new Uint8Array(edit.width*edit.height);history=[];result=null;$('download').removeAttribute('href');
 if(isDemo){const ref=await loadImage(maskURL);if(version!==stamp)return;context.drawImage(ref,0,0);const data=context.getImageData(0,0,edit.width,edit.height).data;reference=mask.map((_,i)=>Number(data[4*i]>127));}
 syncAIControls(); aiMessage(''); show();message('Touchez une surface puis ajustez la sélection.');
}
function snapshot(){
 history.push({pixels: mask.slice(), rawSam, refinedSam, maskBase});
 if(history.length>8)history.shift();
}
function touch(e){
 const r=edit.getBoundingClientRect(),w=edit.width,h=edit.height;
 const x=Math.max(0,Math.min(w-1,Math.floor((e.clientX-r.left)*w/r.width))),y=Math.max(0,Math.min(h-1,Math.floor((e.clientY-r.top)*h/r.height)));
 if(mode==='sam' || mode==='sam2'){segmentSAM(x, y, mode==='sam2');return;}
 if(mode==='auto'){const part=selectRegion(original.data,w,h,y*w+x,Number($('tol').value));for(let i=0;i<mask.length;i++)mask[i]|=part[i];}
 else {const rad=Number($('radius').value);for(let j=Math.max(0,y-rad);j<=Math.min(h-1,y+rad);j++)for(let i=Math.max(0,x-rad);i<=Math.min(w-1,x+rad);i++)if((i-x)**2+(j-y)**2<=rad**2)mask[j*w+i]=Number(mode==='add');}
 invalidate();
}
edit.onpointerdown=e=>{
 if(!original || !e.isPrimary)return;
 edit.setPointerCapture(e.pointerId);
 drawing=mode==='add' || mode==='remove';
 if(mode!=='sam' && mode!=='sam2')snapshot();
 try{touch(e);}catch(err){drawing=false;message(err.message);}
};
edit.onpointermove=e=>{if(e.isPrimary && drawing)touch(e);};
edit.onpointerup=edit.onpointercancel=e=>{if(e.isPrimary)drawing=false;};
const modeHints = {
 auto:'Sélection locale · Touchez une zone de couleur.',
 sam:'SAM · Touchez l’objet pour placer le premier point.',
 sam2:'SAM · Touchez une autre partie du même objet pour placer le deuxième point.',
 add:'Pinceau · Glissez pour ajouter au masque.',
 remove:'Gomme · Glissez pour retirer du masque.'
};
function setMode(m){
 drawing=false;
 mode=m;
 document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===m)));
 $('active-mode').textContent=modeHints[m];
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
 cancelAI(); syncAIControls(); aiMessage(''); setMode(b.dataset.mode);
});
setMode('auto');
$('clear').onclick=()=>{snapshot();mask.fill(0);invalidate();};$('undo').onclick=()=>{
 if(!history.length)return;
 const previous=history.pop();
 mask=previous.pixels; rawSam=previous.rawSam; refinedSam=previous.refinedSam; maskBase=previous.maskBase;
 if(mode==='sam2' && !rawSam)setMode('sam');
 invalidate();
 aiMessage('Dernier geste annulé.');
};
$('score').onclick=()=>{try{$('selection').textContent=reference?'IoU par rapport au canapé annoté : '+overlap(mask,reference).toFixed(3):'La photo importée ne possède pas de masque de référence.';}catch(e){message(e.message);}};
function synthesize(){
 const rgb=$('color').value.match(/\w\w/g).map(v=>parseInt(v,16)),m=textures[$('texture').value];
 let seed=(Number($('seed').value)||1)>>>0;
 function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;}
 const w=edit.width,h=edit.height,field=new Float32Array(w*h),dst=new Uint8ClampedArray(original.data);
 for(let i=0;i<field.length;i++){let v=(random()+random()+random()+random()-2)*Math.sqrt(3)*m.noise;
  for(let j=0;j<m.weights.length;j++){const [dy,dx]=m.offsets[j];if(i%w>=dx&&Math.floor(i/w)>=dy)v+=m.weights[j]*field[i-dy*w-dx];}field[i]=Math.max(-45,Math.min(45,v));
  if(mask[i]){const k=4*i,lum=(.2126*dst[k]+.7152*dst[k+1]+.0722*dst[k+2])/128;for(let c=0;c<3;c++)dst[k+c]=rgb[c]*(.35+.65*lum)+field[i];}
 }return dst;}
function finish(raw, trial, diffusionCandidate = null){
 currentTrial=trial;
 currentDiffusionCandidate=diffusionCandidate;
 result=new ImageData(composite(original.data,raw,mask),edit.width,edit.height);
 const c=document.createElement('canvas');c.width=edit.width;c.height=edit.height;c.getContext('2d').putImageData(result,0,0);$('download').href=c.toDataURL('image/png');show();
}
$('apply').onclick=()=>{try{if(!mask.some(Boolean))throw Error('Sélectionnez une surface.');cancelAI(); syncAIControls(); const start=performance.now(); const raw=synthesize(); finish(raw,trialInfo('Local', (Number($('seed').value)||1)>>>0, null, (performance.now()-start)/1000));message('Variante locale prête. Déplacez le curseur.');}catch(e){message(e.message);}};
$('reading-room').onclick = () => {
  if(aiTask){cancelAI(); syncAIControls(); aiMessage('Préréglage modifié. Relancez le calcul.');}
  $('color').value = '#375541';
  $('texture').value = 'Velours';
  $('seed').value = '17';
  if (useMaterialFinish) updateMaterialPrompt();
  message('Salle de lecture : velours vert forêt, variation 17. Cliquez sur Générer la finition locale.');
};
$('split').oninput=show;
$('demo').onclick=()=>openScene(sceneURL,true);
$('photo').onchange=async e=>{const file=e.target.files[0];if(!file)return;const u=URL.createObjectURL(file);try{await openScene(u,false);}catch(e){message(e.message);}finally{URL.revokeObjectURL(u);}};
function gallery(){const box=$('gallery');box.replaceChildren();let entries=[];try{entries=JSON.parse(localStorage.getItem('atelier-variantes')||'[]');}catch{}for(const item of entries){const a=document.createElement('a');a.href=item;a.download='variante.jpg';const im=new Image();im.src=item;im.alt='Télécharger cette variante';a.append(im);box.append(a);}}
$('save').onclick=()=>{try{const c=document.createElement('canvas');c.width=edit.width;c.height=edit.height;c.getContext('2d').putImageData(result,0,0);const a=JSON.parse(localStorage.getItem('atelier-variantes')||'[]');localStorage.setItem('atelier-variantes',JSON.stringify([c.toDataURL('image/jpeg',.77),...a].slice(0,5)));gallery();message('Variante enregistrée sur cet appareil.');}catch{message('Stockage local indisponible. Utilisez Télécharger le résultat.');}};
$('diffuse').onclick = () => runAI('Diffusion', async (server, signal, start) => {
  const selection = validatedMask;
  if (!selection || !selection.some(Boolean)) throw Error('Validez un masque avant la diffusion.');
  const prompt = $('prompt').value.trim();
  const seed = Number($('seed').value);
  if (!prompt) throw Error('Décrivez la finition souhaitée.');
  if (!$('seed').value || !Number.isSafeInteger(seed) || seed < 1 || seed > 4294967295) throw Error('Choisissez une graine entière entre 1 et 4294967295.');
  const frame = original;
  const finishColor = useMaterialFinish ? $('color').value : null;
  const maskImage = maskFrame(selection, frame.width, frame.height);
  const [photo, region] = await Promise.all([pngBlob(frame), pngBlob(maskImage)]);
  const data = await gradioImage(server, 'retoucher', [photo, region, prompt, seed], frame.width, frame.height, signal);
  if (signal.aborted || validatedMask !== selection || original !== frame) return;
  const changed = selection.some((inside, i) => {
    const k = 4*i;
    return inside && (data.data[k] !== frame.data[k] || data.data[k+1] !== frame.data[k+1] || data.data[k+2] !== frame.data[k+2]);
  });
  if (!changed) throw Error('Aucun pixel sélectionné n’a changé. Vérifiez le masque et la consigne.');
  const pixels = finishColor
    ? applyDiffusionTexture(frame.data, data.data, selection, frame.width, finishColor)
    : data.data;
  const seconds = (performance.now()-start)/1000;
  const trial = trialInfo('Diffusion', seed, prompt, seconds);
  trial.traitement = finishColor ? 'Grain de diffusion sur la forme originale' : 'Diffusion libre';
  finish(pixels, trial, finishColor ? data : null);
  aiMessage('Diffusion terminée en ' + seconds.toFixed(1) + ' s, envoi et réception compris.');
  message(finishColor ? 'Finition prête. La forme et les ombres proviennent de la photo, le grain de la diffusion.' : 'Variante par diffusion libre prête. Comparez puis conservez l’essai.');
});
let useMaterialFinish = true;
function updateMaterialPrompt() {
  const material = {Velours:'velvet', Lin:'linen', 'Bouclé':'bouclé fabric'}[$('texture').value];
  $('prompt').value = material + ' upholstery, color ' + $('color').value + ', realistic fabric, preserve shape, lighting and shadows';
}
updateMaterialPrompt();
$('use-finish').onclick = () => {
  cancelAI(); syncAIControls();
  useMaterialFinish = true;
  updateMaterialPrompt();
  $('diffuse').textContent = 'Appliquer la matière par diffusion';
  aiMessage('La finition conserve la forme de la photo. Modifier le texte active la diffusion libre.');
};
for (const id of ['color','texture','seed','prompt']) {
  $(id).addEventListener('input', () => {
    if (id === 'prompt') {
      useMaterialFinish = false;
      $('diffuse').textContent = 'Générer par diffusion libre';
    } else if (useMaterialFinish && (id === 'color' || id === 'texture')) {
      updateMaterialPrompt();
    }
    if (aiTask) { cancelAI(); syncAIControls(); aiMessage('Paramètres modifiés. Relancez le calcul.'); }
  });
}
$('tests').onclick=()=>{const a=new Uint8ClampedArray([10,10,10,255,12,10,10,255,90,90,90,255,10,10,10,255]);const tests=[['Connexité',()=>selectRegion(a,4,1,0,5).join()==='1,1,0,0'],['Composition',()=>composite(a,new Uint8ClampedArray(16).fill(99),[0,1,0,0]).join()==='10,10,10,255,99,99,99,255,90,90,90,255,10,10,10,255'],['IoU',()=>Math.abs(overlap([1,1,0],[0,1,1])-1/3)<1e-9],['Masques vides',()=>overlap([0],[0])===1]];$('report').textContent=tests.map(([n,f])=>{try{return (f()?'OK':'À revoir')+' · '+n;}catch(e){return n+' · '+e.message;}}).join('\n');};

if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol))navigator.serviceWorker.register('./sw.js').catch(()=>{});

let aiTask = null;
let rawSam = null;
let refinedSam = null;
let maskBase = null; // Proposition dont dérivent les corrections du masque courant.
let validatedMask = null;

function cancelAI() {
  if (aiTask) aiTask.abort();
  aiTask = null;
}

function syncAIControls() {
  $('restore-sam').disabled = !rawSam;
  $('refine-sam').hidden = !rawSam;
  $('restore-refined').hidden = !refinedSam;
  $('validate-mask').disabled = !!aiTask || !mask?.some(Boolean);
  $('diffuse').disabled = !validatedMask || !!aiTask;
}

function aiMessage(text) {
  $('ai-status').textContent = text;
  if (text.startsWith('Diffusion')) message(text);
}

async function runAI(label, work) {
  cancelAI();
  const controller = new AbortController();
  aiTask = controller;
  syncAIControls();
  const start = performance.now();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 180000);
  try {
    const server = gradioOrigin($('server').value.trim());
    aiMessage(label + ' en cours sur le serveur…');
    await work(server, controller.signal, start);
  } catch (error) {
    if (aiTask === controller) aiMessage(label + ' — ' + (timedOut ? 'Délai de 3 min dépassé. Vérifiez le GPU et la session Colab.' : error.message));
  } finally {
    clearTimeout(timer);
    if (aiTask === controller) aiTask = null;
    syncAIControls();
  }
}

async function segmentSAM(x, y, refine = false) {
  const first = rawSam;
  if (refine && !first) return;
  const points = refine ? [first.point, [x, y]] : [[x, y]];
  const label = refine ? 'SAM à deux points' : 'SAM à un point';
  return runAI(label, async (server, signal, start) => {
    const frame = original;
    const data = await gradioImage(server, refine ? 'affiner' : 'segmenter',
      [await pngBlob(frame), ...points.flat()], frame.width, frame.height, signal);
    if (signal.aborted || original !== frame) return;
    const proposal = new Uint8Array(mask.length);
    for (let i = 0; i < proposal.length; i++) {
      const k = 4 * i, v = data.data[k];
      if ((v !== 0 && v !== 255) || data.data[k+1] !== v || data.data[k+2] !== v) throw Error('Le serveur a renvoyé un masque non binaire.');
      proposal[i] = v === 255 ? 1 : 0;
    }
    if (!proposal.some(Boolean)) throw Error('SAM a renvoyé un masque vide. Essayez un autre point.');
    snapshot();
    mask = proposal;
    maskBase = {mask: proposal.slice(), point: points[0], points, seconds: (performance.now()-start)/1000,
      model: 'facebook/sam-vit-base', iou: reference ? overlap(proposal,reference) : null};
    if (refine) refinedSam = maskBase;
    else { rawSam = maskBase; refinedSam = null; }
    invalidate();
    setMode('add');
    aiMessage(label + ' reçu. Corrigez le masque ou validez-le.');
  });
}

$('server').oninput = () => { cancelAI(); syncAIControls(); aiMessage('Adresse modifiée. Touchez l’objet en mode SAM.'); };
function restoreProposal(proposal, label) {
  if (!proposal) return;
  snapshot();
  maskBase = proposal; mask = proposal.mask.slice();
  invalidate(); setMode('add');
  aiMessage(label + ' restauré.');
}
$('restore-sam').onclick = () => restoreProposal(rawSam, 'Masque brut à un point');
$('restore-refined').onclick = () => restoreProposal(refinedSam, 'Masque brut à deux points');
$('validate-mask').onclick = () => {
  if (!mask.some(Boolean)) return;
  validatedMask = mask.slice();
  syncAIControls();
  aiMessage('Masque validé pour la diffusion.');
};
$('keep-trial').onclick=persistTrial;
$('experiments').ontoggle=()=>{if($('experiments').open)listTrials().catch(error=>message('Lecture des essais impossible : '+error.message));};
syncAIControls();
openScene(sceneURL,true).catch(e=>message(e.message));gallery();
