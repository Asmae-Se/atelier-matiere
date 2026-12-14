function selectRegion(pixels, w, h, start, threshold) {
  const count = w * h;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 ||
      pixels.length !== 4 * count || !Number.isInteger(start) || start < 0 ||
      start >= count || !Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError("Image, point de départ ou tolérance invalide.");
  }
  const mask = new Uint8Array(count);
  const queue = new Uint32Array(count);
  const red = pixels[4 * start], green = pixels[4 * start + 1], blue = pixels[4 * start + 2];
  const limit = threshold * threshold;
  let head = 0, tail = 1;
  queue[0] = start;
  mask[start] = 1;

  function visit(index) {
    if (mask[index]) return;
    const offset = 4 * index;
    const dr = pixels[offset] - red;
    const dg = pixels[offset + 1] - green;
    const db = pixels[offset + 2] - blue;
    if (dr * dr + dg * dg + db * db <= limit) {
      mask[index] = 1;
      queue[tail++] = index;
    }
  }

  while (head < tail) {
    const index = queue[head++];
    const x = index % w;
    if (x > 0) visit(index - 1);
    if (x + 1 < w) visit(index + 1);
    if (index >= w) visit(index - w);
    if (index + w < count) visit(index + w);
  }
  return mask;
}

function composite(source, candidate, mask) {
  if (source.length !== 4 * mask.length || candidate.length !== source.length) {
    throw new RangeError("L’image, le candidat et le masque doivent avoir les mêmes dimensions.");
  }
  const output = new Uint8ClampedArray(source);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    const k = 4 * i;
    output[k] = candidate[k];
    output[k + 1] = candidate[k + 1];
    output[k + 2] = candidate[k + 2];
  }
  return output;
}

function overlap(predicted, expected) {
  if (predicted.length !== expected.length) {
    throw new RangeError("Les deux masques doivent avoir la même taille.");
  }
  let intersection = 0, union = 0;
  for (let i = 0; i < predicted.length; i++) {
    if (predicted[i] || expected[i]) union++;
    if (predicted[i] && expected[i]) intersection++;
  }
  return union === 0 ? 1 : intersection / union;
}

// Le relief vient de la photo. Seules les variations de texture à l'échelle
// d'un pixel sont prélevées sur la proposition générée par diffusion.
function applyDiffusionTexture(source, generated, mask, width, color) {
  const output = new Uint8ClampedArray(source);
  const rgb = color.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  const luminance = (pixels, i) =>
    0.2126 * pixels[4*i] + 0.7152 * pixels[4*i+1] + 0.0722 * pixels[4*i+2];
  let totalLight = 0, count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) { totalLight += luminance(source, i); count++; }
  }
  if (!count) return output;
  const meanLight = totalLight / count;
  const height = mask.length / width;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      let neighborhood = 0, samples = 0;
      for (let ny = Math.max(0, y-1); ny <= Math.min(height-1, y+1); ny++) {
        for (let nx = Math.max(0, x-1); nx <= Math.min(width-1, x+1); nx++) {
          const j = ny * width + nx;
          if (mask[j]) { neighborhood += luminance(generated, j); samples++; }
        }
      }
      const grain = Math.max(-4, Math.min(4, luminance(generated, i) - neighborhood / samples));
      const shade = (luminance(source, i) + 12) / (meanLight + 12);
      for (let c = 0; c < 3; c++) output[4*i+c] = rgb[c] * shade + grain;
    }
  }
  return output;
}
