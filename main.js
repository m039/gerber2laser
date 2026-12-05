import JSZip from 'jszip';
import whatsThatGerber from 'whats-that-gerber';
import gerberToSvg from 'gerber-to-svg';
import 'bulma/css/bulma.min.css'

const DPI = 1200;
let boardLayers = [];
let baseFileName = 'pcb';

const fileNameDisplay = document.getElementById('fileNameDisplay');
const fileInput = document.getElementById('fileInput');
const layerTypeSelect = document.getElementById('layerTypeSelect');
const sideSelect = document.getElementById('sideSelect');
const mirrorCheck = document.getElementById('mirrorCheck');
const downloadBtn = document.getElementById('downloadBtn');
const statusText = document.getElementById('statusText');
const canvas = document.getElementById('outCanvas');
const ctx = canvas.getContext('2d');

layerTypeSelect.addEventListener('change', renderBoard);
sideSelect.addEventListener('change', () => {
  mirrorCheck.checked = sideSelect.value === 'bottom';
  renderBoard();
});
mirrorCheck.addEventListener('change', renderBoard);

function parseExcellonHoles(text) {
  let unit = 'mm';
  let intDigits = 3;
  let decDigits = 3;
  let zeroSuppression = 'L';
  let explicitFormat = false;
  const tools = {};
  let currentTool = null;
  const holes = [];

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith(';')) {
      const fmtMatch = line.match(/FORMAT=\{(\d+):(\d+)/);
      if (fmtMatch) {
        intDigits = parseInt(fmtMatch[1], 10);
        decDigits = parseInt(fmtMatch[2], 10);
        explicitFormat = true;
      }
      continue;
    }
    if (line.includes('INCH')) {
      unit = 'in';
      if (!explicitFormat) { intDigits = 2; decDigits = 4; }
      if (line.includes('TZ')) zeroSuppression = 'L';
      if (line.includes('LZ')) zeroSuppression = 'T';
      continue;
    }
    if (line.includes('METRIC')) {
      unit = 'mm';
      if (!explicitFormat) { intDigits = 3; decDigits = 3; }
      if (line.includes('TZ')) zeroSuppression = 'L';
      if (line.includes('LZ')) zeroSuppression = 'T';
      continue;
    }
    const toolDef = line.match(/^T0*(\d+)C([\d.]+)/);
    if (toolDef) {
      const d = parseFloat(toolDef[2]);
      tools[parseInt(toolDef[1], 10)] = unit === 'in' ? d * 25.4 : d;
      continue;
    }
    const toolSel = line.match(/^T0*(\d+)$/);
    if (toolSel) {
      currentTool = parseInt(toolSel[1], 10);
      continue;
    }
    const xy = line.match(/X([+-]?[\d.]+)Y([+-]?[\d.]+)/);
    if (xy && currentTool && tools[currentTool]) {
      const parseCoord = (raw) => {
        if (raw.includes('.')) {
          const v = parseFloat(raw);
          return unit === 'in' ? v * 25.4 : v;
        }
        let sign = 1;
        let s = raw;
        if (s.startsWith('-')) { sign = -1; s = s.slice(1); }
        else if (s.startsWith('+')) { s = s.slice(1); }
        const total = intDigits + decDigits;
        s = zeroSuppression === 'T' ? s.padEnd(total, '0') : s.padStart(total, '0');
        const val = sign * (parseInt(s, 10) / Math.pow(10, decDigits));
        return unit === 'in' ? val * 25.4 : val;
      };
      holes.push({
        x: parseCoord(xy[1]),
        y: parseCoord(xy[2]),
        dia: tools[currentTool],
      });
    }
  }
  return holes;
}

fileInput.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files);
  if (!files.length) return;

  if (fileNameDisplay) {
    fileNameDisplay.textContent =
      files.length === 1 ? files[0].name : `Выбрано файлов: ${files.length}`;
  }

  baseFileName = files[0].name.replace(/\.[^/.]+$/, '') || 'pcb';

  statusText.textContent = 'Чтение и распознавание слоев...';
  downloadBtn.disabled = true;
  boardLayers = [];

  try {
    const rawFiles = [];

    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const zip = await JSZip.loadAsync(file);
        for (const [name, entry] of Object.entries(zip.files)) {
          if (!entry.dir && !name.startsWith('__MACOSX')) {
            const content = await entry.async('string');
            if (content.trim()) {
              rawFiles.push({ filename: name.split('/').pop(), content });
            }
          }
        }
      } else {
        const content = await file.text();
        if (content.trim()) {
          rawFiles.push({ filename: file.name, content });
        }
      }
    }

    const typesByFilename = whatsThatGerber(rawFiles.map((f) => f.filename));

    for (const f of rawFiles) {
      const info = typesByFilename[f.filename];
      if (!info || !info.type) continue;
      if (!['copper', 'silkscreen', 'drawing', 'outline', 'drill'].includes(info.type)) continue;

      if (info.type === 'drill') {
        const holes = parseExcellonHoles(f.content);
        if (holes.length > 0) {
          boardLayers.push({
            filename: f.filename,
            type: 'drill',
            holes,
          });
          continue;
        }
      }

      const svgStr = await new Promise((resolve, reject) => {
        const converter = gerberToSvg(f.content, {
          drill: info.type === 'drill',
          id: f.filename.replace(/[^a-zA-Z0-9]/g, '_'),
        });
        let out = '';
        converter.on('data', (chunk) => (out += chunk));
        converter.on('end', () => resolve(out));
        converter.on('error', reject);
      });

      const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml');
      const svgEl = doc.documentElement;
      const vbAttr = svgEl.getAttribute('viewBox');
      const viewBox = vbAttr ? vbAttr.split(/\s+/).map(Number) : [];

      const wAttr = svgEl.getAttribute('width') || '0';
      const units = wAttr.endsWith('in') ? 'in' : 'mm';
      const physWidth = parseFloat(wAttr);

      const toMm = units === 'in' ? 25.4 : 1;
      const mmPerVbUnit = physWidth > 0 ? (physWidth * toMm) / viewBox[2] : 1;

      boardLayers.push({
        filename: f.filename,
        type: info.type,
        side: info.side,
        svgEl,
        viewBox,
        mmBox: [
          viewBox[0] * mmPerVbUnit,
          viewBox[1] * mmPerVbUnit,
          viewBox[2] * mmPerVbUnit,
          viewBox[3] * mmPerVbUnit,
        ],
        mmPerVbUnit,
        units,
      });
    }

    renderBoard();
  } catch (err) {
    console.error(err);
    statusText.innerHTML = `<span style="color:#ff6b6b">Ошибка разбора Gerber: ${err.message}</span>`;
  }
});

// Построение маски контура платы (внутри контура alpha = 255, снаружи alpha = 0)
async function buildOutlineMaskCanvas(outlineLayer, refMinX, refMinY, pxWidth, pxHeight, pxPerMm, isMirrored) {
  const pad = 2;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = pxWidth + pad * 2;
  maskCanvas.height = pxHeight + pad * 2;
  const mCtx = maskCanvas.getContext('2d');

  if (isMirrored) {
    mCtx.translate(maskCanvas.width, 0);
    mCtx.scale(-1, 1);
  }

  const [lMinX, lMinY, lMmW, lMmH] = outlineLayer.mmBox;
  const targetW = lMmW * pxPerMm;
  const targetH = lMmH * pxPerMm;
  const offsetX = (lMinX - refMinX) * pxPerMm + pad;
  const offsetY = (lMinY - refMinY) * pxPerMm + pad;

  const clone = outlineLayer.svgEl.cloneNode(true);
  clone.setAttribute('width', Math.ceil(targetW));
  clone.setAttribute('height', Math.ceil(targetH));
  clone.style.color = '#000000';

  const strokeW = 0.06 / outlineLayer.mmPerVbUnit;
  clone.querySelectorAll('path, line, rect, circle, polyline, polygon').forEach((el) => {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', '#000000');
    el.setAttribute('stroke-width', String(strokeW));
    el.setAttribute('stroke-linecap', 'round');
  });

  const xml = new XMLSerializer().serializeToString(clone);
  await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      mCtx.drawImage(img, offsetX, offsetY, targetW, targetH);
      resolve();
    };
    img.onerror = () => resolve();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  });

  const mW = maskCanvas.width;
  const mH = maskCanvas.height;
  const mData = mCtx.getImageData(0, 0, mW, mH);
  const px = mData.data;
  const visited = new Uint8Array(mW * mH);
  const queue = new Int32Array(mW * mH);
  let head = 0, tail = 0;

  visited[0] = 1;
  queue[tail++] = 0;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % mW;
    const y = (idx - x) / mW;

    if (x > 0 && !visited[idx - 1] && px[(idx - 1) * 4 + 3] < 128) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (x < mW - 1 && !visited[idx + 1] && px[(idx + 1) * 4 + 3] < 128) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (y > 0 && !visited[idx - mW] && px[(idx - mW) * 4 + 3] < 128) {
      visited[idx - mW] = 1;
      queue[tail++] = idx - mW;
    }
    if (y < mH - 1 && !visited[idx + mW] && px[(idx + mW) * 4 + 3] < 128) {
      visited[idx + mW] = 1;
      queue[tail++] = idx + mW;
    }
  }

  for (let i = 0; i < mW * mH; i++) {
    const pIdx = i * 4;
    if (visited[i]) {
      px[pIdx] = px[pIdx + 1] = px[pIdx + 2] = px[pIdx + 3] = 0;
    } else {
      px[pIdx] = px[pIdx + 1] = px[pIdx + 2] = 0;
      px[pIdx + 3] = 255;
    }
  }
  mCtx.putImageData(mData, 0, 0);

  return { maskCanvas, pad };
}

async function renderBoard() {
  if (!boardLayers.length) {
    statusText.innerHTML = '<span style="color:#ff6b6b">Подходящие слои Gerber не найдены.</span>';
    return;
  }

  const layerMode = layerTypeSelect.value; // 'copper' | 'silkscreen'
  const side = sideSelect.value; // 'top' | 'bottom'

  // Собираем ВСЕ файлы для выбранного режима и стороны
  const targetLayers = boardLayers.filter((l) => {
    if (layerMode === 'copper') {
      return l.type === 'copper' && l.side === side;
    } else {
      // Для шелкографии берем и silkscreen, и drawing (текстовые слои) этой стороны
      return (l.type === 'silkscreen' || l.type === 'drawing') && l.side === side;
    }
  });

  const outlineLayer = boardLayers.find((l) => l.type === 'outline');
  const drillLayers = boardLayers.filter((l) => l.type === 'drill');

  const refLayer = outlineLayer || targetLayers[0] || boardLayers[0];

  const [refMinX, refMinY, mmWidth, mmHeight] = refLayer.mmBox;

  if (!mmWidth || !mmHeight || mmWidth <= 0 || mmHeight <= 0) {
    statusText.innerHTML =
      '<span style="color:#ff6b6b">Не удалось определить границы платы. Проверьте наличие файла контура.</span>';
    return;
  }

  const pxWidth = Math.round((mmWidth / 25.4) * DPI);
  const pxHeight = Math.round((mmHeight / 25.4) * DPI);
  const pxPerMm = DPI / 25.4;
  if (pxWidth > 30000 || pxHeight > 30000) {
    statusText.innerHTML = `<span style="color:#ff6b6b">Слишком большой размер изображения: ${pxWidth}×${pxHeight} px (${mmWidth.toFixed(1)}×${mmHeight.toFixed(1)} мм).</span>`;
    return;
  }
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const drawLayerToContext = async (targetCtx, layerObj, color, forceStyle = false) => {
    if (!layerObj) return;
    const [lMinX, lMinY, lMmW, lMmH] = layerObj.mmBox;
    if (!lMmW || !lMmH) return;

    const targetW = lMmW * pxPerMm;
    const targetH = lMmH * pxPerMm;
    const offsetX = (lMinX - refMinX) * pxPerMm;
    const offsetY = (lMinY - refMinY) * pxPerMm;

    const clone = layerObj.svgEl.cloneNode(true);
    clone.setAttribute('width', Math.ceil(targetW));
    clone.setAttribute('height', Math.ceil(targetH));
    clone.style.color = color;

    if (forceStyle) {
      // Принудительно красим все векторные примитивы и регионы G36/G37, не трогая <mask>
      clone.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line').forEach((el) => {
        if (el.closest('mask')) return;
        const fill = el.getAttribute('fill');
        const stroke = el.getAttribute('stroke');
        if (fill && fill !== 'none') el.setAttribute('fill', color);
        if (stroke && stroke !== 'none') el.setAttribute('stroke', color);
      });
    }

    const xml = new XMLSerializer().serializeToString(clone);
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        targetCtx.drawImage(img, offsetX, offsetY, targetW, targetH);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    });
  };

  ctx.save();
  ctx.clearRect(0, 0, pxWidth, pxHeight);
  if (layerMode === 'copper') {
    // --- РЕЖИМ МЕДИ: внутри контура черный, медь белая, снаружи и отверстия — прозрачные ---
    if (outlineLayer) {
      const { maskCanvas, pad } = await buildOutlineMaskCanvas(
        outlineLayer, refMinX, refMinY, pxWidth, pxHeight, pxPerMm, mirrorCheck.checked
      );
      ctx.drawImage(maskCanvas, pad, pad, pxWidth, pxHeight, 0, 0, pxWidth, pxHeight);
    } else {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, pxWidth, pxHeight);
    }
    if (mirrorCheck.checked) {
      ctx.translate(pxWidth, 0);
      ctx.scale(-1, 1);
    }
    ctx.globalCompositeOperation = 'source-atop';
    for (const layer of targetLayers) {
      await drawLayerToContext(ctx, layer, '#ffffff');
    }
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';
    for (const drill of drillLayers) {
      if (drill.holes) {
        for (const h of drill.holes) {
          const hx = (h.x - refMinX) * pxPerMm;
          const hy = (-h.y - refMinY) * pxPerMm;
          const hr = (h.dia / 2) * pxPerMm;
          ctx.beginPath();
          ctx.arc(hx, hy, hr, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        await drawLayerToContext(ctx, drill, '#000000');
      }
    }
    ctx.restore();
    // Бинаризация режима меди
    const stripHeight = 512;
    for (let y = 0; y < pxHeight; y += stripHeight) {
      const h = Math.min(stripHeight, pxHeight - y);
      const imgData = ctx.getImageData(0, y, pxWidth, h);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 127) {
          const val = data[i] > 127 ? 255 : 0;
          data[i] = data[i + 1] = data[i + 2] = val;
          data[i + 3] = 255;
        } else {
          data[i] = data[i + 1] = data[i + 2] = 0;
          data[i + 3] = 0;
        }
      }
      ctx.putImageData(imgData, 0, y);
    }
  } else {
    // --- РЕЖИМ ШЕЛКОГРАФИИ: шелкография черная (#000000), фон белый (#FFFFFF) ---
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pxWidth, pxHeight);

    if (mirrorCheck.checked) {
      ctx.translate(pxWidth, 0);
      ctx.scale(-1, 1);
    }

    for (const layer of targetLayers) {
      await drawLayerToContext(ctx, layer, '#000000', true);
    }

    ctx.restore();

    // Бинаризация режима шелкографии (строго черный 0 или строго белый 255)
    const stripHeight = 512;
    for (let y = 0; y < pxHeight; y += stripHeight) {
      const h = Math.min(stripHeight, pxHeight - y);
      const imgData = ctx.getImageData(0, y, pxWidth, h);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const val = data[i] < 180 ? 0 : 255;
        data[i] = data[i + 1] = data[i + 2] = val;
        data[i + 3] = 255;
      }
      ctx.putImageData(imgData, 0, y);
    }
  }
  const modeLabel = layerMode === 'copper' ? 'медь' : 'шелкография';
  const layerNames = targetLayers.map((l) => l.filename).join(' + ');
  const foundInfo = [
    targetLayers.length ? `${modeLabel} (${side}: ${layerNames})` : `${modeLabel} НЕ найдена`,
    outlineLayer ? `контур (${outlineLayer.filename})` : 'контур НЕ найден',
    ...(layerMode === 'copper'
      ? [drillLayers.length ? `сверловка (${drillLayers.length})` : 'сверловка НЕ найдена']
      : []),
  ].join(', ');

  statusText.innerHTML = `Готово! Размер: <b>${mmWidth.toFixed(2)} × ${mmHeight.toFixed(2)} мм</b> | Разрешение: <b>${pxWidth} × ${pxHeight} px</b> (1200 DPI)<br>Слои: ${foundInfo}`;
  downloadBtn.disabled = false;
}

// Таблица CRC32 для чанка pHYs в PNG
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function canvasToPngBlobWithDpi(canvasEl, dpi) {
  const blob = await new Promise((resolve) => canvasEl.toBlob(resolve, 'image/png'));
  const arrayBuffer = await blob.arrayBuffer();
  const src = new Uint8Array(arrayBuffer);

  const ppm = Math.ceil(dpi / 0.0254);

  const physChunk = new Uint8Array(21);
  const view = new DataView(physChunk.buffer);

  view.setUint32(0, 9);
  physChunk[4] = 0x70; // 'p'
  physChunk[5] = 0x48; // 'H'
  physChunk[6] = 0x59; // 'Y'
  physChunk[7] = 0x73; // 's'
  view.setUint32(8, ppm);
  view.setUint32(12, ppm);
  physChunk[16] = 1;

  const crc = crc32(physChunk.subarray(4, 17));
  view.setUint32(17, crc);

  const insertPos = 33;
  const out = new Uint8Array(src.length + physChunk.length);
  out.set(src.subarray(0, insertPos), 0);
  out.set(physChunk, insertPos);
  out.set(src.subarray(insertPos), insertPos + physChunk.length);

  return new Blob([out], { type: 'image/png' });
}

downloadBtn.addEventListener('click', async () => {
  downloadBtn.disabled = true;
  const oldText = downloadBtn.textContent;
  downloadBtn.textContent = 'Сохранение...';

  try {
    const pngBlob = await canvasToPngBlobWithDpi(canvas, DPI);
    const url = URL.createObjectURL(pngBlob);
    const link = document.createElement('a');
    link.download = `${baseFileName}_${layerTypeSelect.value}_${sideSelect.value}_${DPI}dpi.png`;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    downloadBtn.textContent = oldText;
    downloadBtn.disabled = false;
  }
});
