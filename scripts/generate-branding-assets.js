/**
 * Genera splash, iconos PWA (nombres nuevos) e iconos de escritorio desde la marca Resto-FADEY.
 * Uso: node scripts/generate-branding-assets.js [ruta-imagen-origen]
 */
const fs = require('fs');
const path = require('path');
const Jimp = require('jimp');

const DEFAULT_SRC = path.join(
  __dirname,
  '..',
  'client',
  'public',
  'branding',
  'resto-fadey-source.png',
);
const PUBLIC = path.join(__dirname, '..', 'client', 'public');
const BRANDING = path.join(PUBLIC, 'branding');
const PWA_ICON_BG = 0x00050dff;

function sampleBackgroundColor(img) {
  const w = img.bitmap.width;
  const h = img.bitmap.height;
  const pts = [
    [4, 4],
    [w - 5, 4],
    [4, h - 5],
    [w - 5, h - 5],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [px, py] of pts) {
    const c = Jimp.intToRGBA(img.getPixelColor(px, py));
    r += c.r;
    g += c.g;
    b += c.b;
  }
  r = Math.round(r / pts.length);
  g = Math.round(g / pts.length);
  b = Math.round(b / pts.length);
  return { r, g, b, int: Jimp.rgbaToInt(r, g, b, 255) };
}

function rgbaToHex({ r, g, b }) {
  const h = (n) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Recorte: emblema RF + texto RESTO FADEY (sin iconos ni pie de página). */
function buildEntrySplashCrop(img, bg) {
  const w = img.bitmap.width;
  const h = img.bitmap.height;
  const maxCropH = Math.round(h * 0.52);
  let lastRow = 0;
  const threshold = 34;

  for (let y = 0; y < maxCropH; y += 1) {
    let rowHasContent = false;
    for (let x = 0; x < w; x += 6) {
      const c = Jimp.intToRGBA(img.getPixelColor(x, y));
      const diff = Math.abs(c.r - bg.r) + Math.abs(c.g - bg.g) + Math.abs(c.b - bg.b);
      if (diff > threshold) {
        rowHasContent = true;
        break;
      }
    }
    if (rowHasContent) lastRow = y;
  }

  const pad = Math.round(h * 0.018);
  const cropH = Math.min(maxCropH, Math.max(Math.round(h * 0.44), lastRow + pad + 1));
  return img.clone().crop(0, 0, w, cropH);
}

/** Solo el círculo RF (sin “RESTO FADEY” ni eslogan debajo). */
function cropEmblemOnly(img, bg, threshold = 40) {
  const w = img.bitmap.width;
  const h = img.bitmap.height;
  const contentRows = [];
  for (let y = 0; y < h; y += 1) {
    let rowHasContent = false;
    for (let x = 0; x < w; x += 4) {
      const c = Jimp.intToRGBA(img.getPixelColor(x, y));
      const diff = Math.abs(c.r - bg.r) + Math.abs(c.g - bg.g) + Math.abs(c.b - bg.b);
      if (diff > threshold) {
        rowHasContent = true;
        break;
      }
    }
    if (rowHasContent) contentRows.push(y);
  }
  if (!contentRows.length) {
    const size = Math.round(Math.min(w, h) * 0.7);
    const x = Math.round((w - size) / 2);
    const y = Math.round(h * 0.05);
    return img.clone().crop(x, y, size, size);
  }

  const bands = [];
  let start = contentRows[0];
  let prev = contentRows[0];
  for (let i = 1; i < contentRows.length; i += 1) {
    const y = contentRows[i];
    if (y - prev > 8) {
      bands.push([start, prev]);
      start = y;
    }
    prev = y;
  }
  bands.push([start, prev]);

  const [emblemTop, emblemBottom] = bands[0];
  const emblemH = emblemBottom - emblemTop + 1;
  const pad = Math.round(emblemH * 0.06);
  let cropTop = Math.max(0, emblemTop - pad);
  let cropH = emblemBottom + pad - cropTop;
  if (bands.length > 1) {
    const textStart = bands[1][0];
    cropH = Math.min(cropH, Math.max(64, textStart - 4 - cropTop));
  }
  cropH = Math.min(cropH, w, h - cropTop);
  const cropW = cropH;
  const cropX = Math.max(0, Math.round((w - cropW) / 2));
  return img.clone().crop(cropX, cropTop, Math.min(cropW, w - cropX), cropH);
}

async function composePwaIcon(logo, size) {
  const canvas = new Jimp(size, size, PWA_ICON_BG);
  const logoSize = Math.round(size * 0.84);
  const resized = logo.clone().resize(logoSize, logoSize);
  const x = Math.round((size - logoSize) / 2);
  const y = Math.round((size - logoSize) / 2);
  canvas.composite(resized, x, y);
  return canvas;
}

async function main() {
  const src = path.resolve(process.argv[2] || DEFAULT_SRC);
  if (!fs.existsSync(src)) {
    console.error('No se encontró la imagen origen:', src);
    process.exit(1);
  }
  fs.mkdirSync(BRANDING, { recursive: true });

  const img = await Jimp.read(src);
  const w = img.bitmap.width;
  const h = img.bitmap.height;

  await img.clone().write(path.join(BRANDING, 'resto-fadey-splash.png'));
  await img.clone().write(path.join(PUBLIC, 'resto-fadey-splash.png'));

  /**
   * Logo de empresa FY para animación: resto-fadey-splash-logo(-source).png
   * NO sobrescribir salvo --force-company-splash (pedido explícito del usuario).
   */
  const forceCompanySplash = process.argv.includes('--force-company-splash');
  const splashLogoPath = path.join(BRANDING, 'resto-fadey-splash-logo.png');
  const splashLogoSourcePath = path.join(BRANDING, 'resto-fadey-splash-logo-source.png');
  if (forceCompanySplash) {
    const companyImg = fs.existsSync(splashLogoSourcePath) ? await Jimp.read(splashLogoSourcePath) : img;
    await companyImg.clone().write(splashLogoPath);
    await companyImg.clone().write(path.join(BRANDING, 'resto-fadey-splash-entry.png'));
    await companyImg.clone().write(path.join(PUBLIC, 'resto-fadey-splash-entry.png'));
    console.log('FORZADO: splash de empresa regenerado');
  } else {
    console.log('Splash empresa protegido (no se toca). Usa --force-company-splash solo si el usuario lo pide.');
  }

  const companyBg = sampleBackgroundColor(
    fs.existsSync(splashLogoPath) ? await Jimp.read(splashLogoPath) : img,
  );
  fs.writeFileSync(
    path.join(BRANDING, 'entry-splash-bg.json'),
    `${JSON.stringify({ hex: rgbaToHex(companyBg) }, null, 2)}\n`,
    'utf8',
  );

  /** Iconos de instalación: emblema sin texto (arte aparte; no usa el splash FY). */
  const installSrc = img;
  const installBg = sampleBackgroundColor(installSrc);
  const logoOnly = cropEmblemOnly(installSrc, installBg);
  await logoOnly.write(path.join(BRANDING, 'resto-fadey-logo.png'));

  /**
   * Logo nuevo (1.2.4.6): los iconos de PWA, navegador e instalador se hicieron a mano desde
   * `branding/resto-fadey-app-icon-source.jpg` y están en el repo. Si ese archivo existe no se
   * regeneran aquí: antes cada `npm run build` (instalador de PC y Render) los pisaba con el logo viejo.
   */
  const appIconSource = path.join(BRANDING, 'resto-fadey-app-icon-source.jpg');
  if (fs.existsSync(appIconSource) && !process.argv.includes('--force-icons')) {
    console.log('Iconos PWA/escritorio: se mantienen los del logo nuevo (resto-fadey-app-icon-source.jpg).');
  } else {
    const icon192 = await composePwaIcon(logoOnly, 192);
    const icon512 = await composePwaIcon(logoOnly, 512);

    await icon192.write(path.join(PUBLIC, 'pwa-icon-192.png'));
    await icon512.write(path.join(PUBLIC, 'pwa-icon-512.png'));
    await icon192.clone().resize(32, 32).write(path.join(PUBLIC, 'favicon-32.png'));
    await icon512.clone().resize(180, 180).write(path.join(PUBLIC, 'apple-touch-icon.png'));

    /** Alias legacy (Electron / bandeja) — mismo arte que pwa-icon-*. */
    await icon192.write(path.join(PUBLIC, 'icon-192.png'));
    await icon512.write(path.join(PUBLIC, 'icon-512.png'));
  }

  const legacy = ['favicon.svg'];
  legacy.forEach((name) => {
    const p = path.join(PUBLIC, name);
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      console.log('Eliminado legacy:', name);
    }
  });

  console.log('Branding generado:', {
    w,
    h,
    cropSize: logoOnly.bitmap.width,
    installIconEmblem: `${logoOnly.bitmap.width}x${logoOnly.bitmap.height}`,
    entryBg: rgbaToHex(companyBg),
    companySplashProtected: !forceCompanySplash,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
