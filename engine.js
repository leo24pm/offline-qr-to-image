/**
 * Offline QR to Image — Merged 1-Bit WebP + Print-Safe 16-Color QR Engine
 * =======================================================================
 * Pipeline:
 *   Encode: Image -> 1-Bit WebP -> Split 16 Tiles -> Binary Pack (4 layers x 4 tiles)
 *           -> 1 Stacked 16-Color CMYK QR Code + 16-Swatch Auto-Calibration Bar
 *   Decode: Colored QR Image -> Calibration Bar + CIELAB Delta-E Classification
 *           -> 4 Binary QR Layers (jsQR binaryData) -> Unpack 16 Tiles -> Stitch Image
 */
(function (global) {
  'use strict';

  const MAX_DIM = 4096;
  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  const LAYOUTS = ['4x4', '2x8', '8x2', '1x16', '16x1'];

  // Print-safe CMYK-optimized 16-color palette (Gray-coded bit order: 0000=White .. 1111=Black)
  // Every closest color pair has 1-bit Hamming distance & <= 220% total CMYK ink coverage.
  const PALETTE_16 = [
    [255, 255, 255],  //  1 (0000): Paper White     #FFFFFF
    [193, 134, 198],  //  2 (0001): Orchid          #C186C6
    [38, 191, 240],   //  3 (0010): Process Cyan    #26BFF0
    [37, 107, 189],   //  4 (0011): Medium Blue     #256BBD
    [38, 186, 132],   //  5 (0100): Emerald Teal    #26BA84
    [235, 31, 148],   //  6 (0101): Process Magenta #EB1F94
    [37, 180, 24],    //  7 (0110): Print Green     #25B418
    [35, 23, 139],    //  8 (0111): Deep Blue       #23178B
    [242, 139, 111],  //  9 (1000): Coral Salmon    #F28B6F
    [119, 18, 52],    // 10 (1001): Burgundy        #771234
    [245, 187, 23],   // 11 (1010): Warm Yellow     #F5BB17
    [230, 29, 15],    // 12 (1011): Print Red       #E61D0F
    [129, 150, 90],   // 13 (1100): Muted Sage      #81965A
    [83, 64, 8],      // 14 (1101): Dark Espresso   #534008
    [128, 146, 16],   // 15 (1110): Olive Gold      #809210
    [0, 0, 0],        // 16 (1111): Pure Black      #000000
  ];

  const PALETTE_16_NAMES = [
    'Paper White', 'Orchid', 'Process Cyan', 'Medium Blue',
    'Emerald Teal', 'Process Magenta', 'Print Green', 'Deep Blue',
    'Coral Salmon', 'Burgundy', 'Warm Yellow', 'Print Red',
    'Muted Sage', 'Dark Espresso', 'Olive Gold', 'Pure Black',
  ];

  const LAYER_META_16 = [
    { key: 'red',   name: 'Layer 1 (Bit 3)', bit: 3, color: [230, 29, 15],  hex: '#E61D0F' },
    { key: 'green', name: 'Layer 2 (Bit 2)', bit: 2, color: [37, 180, 24],  hex: '#25B418' },
    { key: 'blue',  name: 'Layer 3 (Bit 1)', bit: 1, color: [37, 107, 189], hex: '#256BBD' },
    { key: 'black', name: 'Layer 4 (Bit 0)', bit: 0, color: [31, 41, 55],   hex: '#94A3B8' },
  ];

  // Compatible palettes for 16-color-qr-code (2, 4, 8, 16 colors) — both new CMYK & legacy sRGB
  const PALETTE_2 = [[255, 255, 255], [0, 0, 0]];
  const PALETTE_4 = [[255, 255, 255], [38, 191, 240], [235, 31, 148], [0, 0, 0]];
  const PALETTE_8 = [
    [255, 255, 255], [38, 191, 240], [235, 31, 148], [35, 23, 139],
    [245, 187, 23], [37, 180, 24], [230, 29, 15], [0, 0, 0],
  ];
  const LEGACY_PALETTE_16 = [
    [215, 0, 0], [0, 172, 199], [255, 165, 48], [0, 0, 221],
    [152, 255, 0], [108, 0, 79], [0, 253, 207], [88, 59, 0],
    [188, 183, 255], [2, 136, 0], [255, 127, 209], [0, 87, 89],
    [161, 117, 106], [140, 60, 255], [149, 181, 120], [192, 4, 185],
  ];
  const CQR_PALETTES = [
    { mode: 16, name: 'CMYK-16',   pal: PALETTE_16,                    layers: LAYER_META_16 },
    { mode: 8,  name: 'CMYK-8',    pal: PALETTE_8,                     layers: LAYER_META_16.slice(0, 3).map((m, i) => ({ ...m, bit: 2 - i })) },
    { mode: 4,  name: 'CMYK-4',    pal: PALETTE_4,                     layers: LAYER_META_16.slice(0, 2).map((m, i) => ({ ...m, bit: 1 - i })) },
    { mode: 2,  name: 'BW-2',      pal: PALETTE_2,                     layers: [{ ...LAYER_META_16[3], name: 'Layer 1 (B&W)', bit: 0 }] },
    { mode: 16, name: 'Legacy-16', pal: LEGACY_PALETTE_16,             layers: LAYER_META_16 },
    { mode: 8,  name: 'Legacy-8',  pal: LEGACY_PALETTE_16.slice(0, 8), layers: LAYER_META_16.slice(0, 3).map((m, i) => ({ ...m, bit: 2 - i })) },
    { mode: 4,  name: 'Legacy-4',  pal: LEGACY_PALETTE_16.slice(0, 4), layers: LAYER_META_16.slice(0, 2).map((m, i) => ({ ...m, bit: 1 - i })) },
  ];
  const CQR_PACK_PREFIX = 'CQR1|';
  const CQR_EMPTY = 'CQR_EMPTY';

  // Calibration bar geometry in QR-module units (below the bottom edge of the QR square)
  const CAL_GAP_MOD = 1.5;
  const CAL_H_MOD = 2.0;
  const CAL_BOTTOM_BORDER = 5.0;

  // QR alignment pattern center coordinates for versions 1..40
  const ALIGN_POSITIONS = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
    [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
    [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
  ];

  // Max byte capacity per single QR layer at V40 (with 6B stream header)
  const MAX_LAYER_BYTES = { L: 2944, M: 2322, Q: 1656, H: 1266 };

  const PRESETS = {
    balanced: { label: 'Balanced Print & Screen (15% EC • 8.8 KB)', ec: 'M', tileCap: 550, totalTarget: 8800 },
    phone:    { label: 'Phone Camera Easy (30% EC • 2.4 KB • Big Dots)', ec: 'H', tileCap: 150, totalTarget: 2400 },
    durable:  { label: 'Bad Printer / Max EC (30% EC • 4.8 KB)', ec: 'H', tileCap: 300, totalTarget: 4800 },
    detail:   { label: 'Max Detail Digital (7% EC • 11.2 KB)',     ec: 'L', tileCap: 700, totalTarget: 11200 },
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function rgbToHex(rgb) { return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }
  function medianOf(arr) {
    if (!arr.length) return 0;
    arr.sort((a, b) => a - b);
    return arr[arr.length >> 1];
  }
  function parseGrid(layoutStr) {
    const parts = String(layoutStr || '4x4').split('x');
    return { cols: parseInt(parts[0], 10) || 4, rows: parseInt(parts[1], 10) || 4 };
  }
  function detectWebP() {
    try {
      const c = document.createElement('canvas');
      c.width = 2; c.height = 2;
      return c.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    } catch (_) { return false; }
  }
  // Strip bloated ICCP/EXIF/XMP chunks (Chrome on Windows adds ~450 B ICC profile per WebP!)
  // Returns a minimal spec-compliant Simple WebP (RIFF + WEBP + VP8/VP8L) when possible.
  function stripWebPMetadata(bytes) {
    if (!bytes || bytes.length < 20) return bytes;
    // Check "RIFF" ... "WEBP"
    if (bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46) return bytes;
    if (bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50) return bytes;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 12;
    while (pos + 8 <= bytes.length) {
      const f0 = bytes[pos], f1 = bytes[pos + 1], f2 = bytes[pos + 2], f3 = bytes[pos + 3];
      const chunkSize = dv.getUint32(pos + 4, true);
      const padded = chunkSize + (chunkSize & 1);
      if (pos + 8 + chunkSize > bytes.length) break;
      // Match "VP8 " (0x56 0x50 0x38 0x20) or "VP8L" (0x56 0x50 0x38 0x4C)
      if (f0 === 0x56 && f1 === 0x50 && f2 === 0x38 && (f3 === 0x20 || f3 === 0x4C)) {
        const outLen = 12 + 8 + padded;
        if (outLen >= bytes.length) return bytes;
        const out = new Uint8Array(outLen);
        out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
        new DataView(out.buffer).setUint32(4, outLen - 8, true);
        out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
        out.set(bytes.subarray(pos, pos + 8 + chunkSize), 12);
        return out;
      }
      pos += 8 + padded;
    }
    return bytes;
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve, reject) => {
      const finalize = rawBlob => {
        if (mime !== 'image/webp') { resolve(rawBlob); return; }
        blobToBytes(rawBlob).then(bytes => {
          const clean = stripWebPMetadata(bytes);
          resolve(clean === bytes ? rawBlob : new Blob([clean], { type: 'image/webp' }));
        }).catch(() => resolve(rawBlob));
      };
      try {
        if (canvas.toBlob) {
          canvas.toBlob(b => b ? finalize(b) : reject(new Error('toBlob returned null')), mime, quality);
        } else {
          const dataUrl = canvas.toDataURL(mime, quality);
          const idx = dataUrl.indexOf(',');
          const b64 = dataUrl.slice(idx + 1);
          const bin = atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          finalize(new Blob([out], { type: mime }));
        }
      } catch (err) { reject(err); }
    });
  }
  function blobToBytes(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer().then(buf => new Uint8Array(buf));
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(new Uint8Array(fr.result));
      fr.onerror = () => reject(new Error('Failed reading blob bytes'));
      fr.readAsArrayBuffer(blob);
    });
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    });
  }
  function loadImageFromSrc(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Unsupported or corrupt image'));
      img.src = src;
    });
  }
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) { reject(new Error('No file selected')); return; }
      const fr = new FileReader();
      fr.onload = () => {
        const url = String(fr.result || '');
        loadImageFromSrc(url).then(img => resolve({ img, url }), reject);
      };
      fr.onerror = () => reject(new Error('Could not read file'));
      fr.readAsDataURL(file);
    });
  }

  // ---- PURE-JS ZIP BUILDER ----
  const Zip = {
    crcTable: (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      return t;
    })(),
    crc32(bytes) {
      let c = 0xFFFFFFFF;
      const tbl = Zip.crcTable;
      for (let i = 0; i < bytes.length; i++) c = tbl[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    },
    build(entries) {
      const enc = new TextEncoder();
      const locals = [];
      const centrals = [];
      let offset = 0;
      for (let i = 0; i < entries.length; i++) {
        const nameBytes = enc.encode(entries[i].name);
        const data = entries[i].data;
        const crc = Zip.crc32(data);
        const size = data.length;
        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lh.set(nameBytes, 30);
        locals.push(lh, data);

        const ch = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        ch.set(nameBytes, 46);
        centrals.push(ch);
        offset += lh.length + size;
      }
      let cSize = 0;
      for (let j = 0; j < centrals.length; j++) cSize += centrals[j].length;
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, cSize, true);
      ev.setUint32(16, offset, true);
      return new Blob(locals.concat(centrals, [eocd]), { type: 'application/zip' });
    },
  };

  // ---- CIELAB COLOR MATH ----
  function rgbToLab(r, g, b) {
    let sr = r / 255, sg = g / 255, sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;
    let x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    let y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750);
    let z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;
    const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }

  // ---- 1-BIT WEBP CODEC & 16-TILE SPLITTER ----
  function computeOtsu(gray) {
    const hist = new Uint32Array(256);
    const total = gray.length;
    for (let i = 0; i < total; i++) hist[gray[i]]++;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0, wB = 0, maxVar = -1, bestT = 128;
    for (let k = 0; k < 256; k++) {
      wB += hist[k];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += k * hist[k];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const diff = mB - mF;
      const v = wB * wF * diff * diff;
      if (v > maxVar) { maxVar = v; bestT = k; }
    }
    return bestT;
  }

  function render1Bit(img, scale, opts) {
    const rawW = img.naturalWidth || img.width || 1;
    const rawH = img.naturalHeight || img.height || 1;
    const clampScale = Math.min(1, MAX_DIM / Math.max(rawW, rawH));
    const w = Math.max(16, Math.round(rawW * clampScale * scale));
    const h = Math.max(16, Math.round(rawH * clampScale * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const idata = ctx.getImageData(0, 0, w, h);
    const d = idata.data;
    const n = w * h;
    const gray = new Uint8Array(n);
    const contrast = opts.contrast;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      gray[i] = clamp(Math.round((lum - 128) * contrast + 128), 0, 255);
    }

    const otsuT = computeOtsu(gray);
    const effT = opts.mode === 'otsu' ? clamp(otsuT + (opts.thresh - 128), 0, 255) : opts.thresh;
    const out = new Uint8Array(n);

    if (opts.mode === 'otsu' || opts.mode === 'threshold') {
      for (let j = 0; j < n; j++) out[j] = gray[j] >= effT ? 255 : 0;
    } else if (opts.mode === 'bayer') {
      for (let y = 0; y < h; y++) {
        const rowOff = y * w;
        const by = (y & 3) * 4;
        for (let x = 0; x < w; x++) {
          const bVal = ((BAYER4[by + (x & 3)] + 0.5) / 16 - 0.5) * 255;
          out[rowOff + x] = (gray[rowOff + x] + bVal * 0.65) >= effT ? 255 : 0;
        }
      }
    } else {
      const buf = new Float32Array(n);
      for (let m = 0; m < n; m++) buf[m] = gray[m];
      const isAtk = opts.mode === 'atkinson';
      for (let y2 = 0; y2 < h; y2++) {
        const rOff = y2 * w;
        for (let x2 = 0; x2 < w; x2++) {
          const idx = rOff + x2;
          const oldV = buf[idx];
          const newV = oldV >= effT ? 255 : 0;
          out[idx] = newV;
          const err = oldV - newV;
          if (isAtk) {
            const e8 = err * 0.125;
            if (x2 + 1 < w) buf[idx + 1] += e8;
            if (x2 + 2 < w) buf[idx + 2] += e8;
            if (y2 + 1 < h) {
              const n1 = idx + w;
              if (x2 > 0) buf[n1 - 1] += e8;
              buf[n1] += e8;
              if (x2 + 1 < w) buf[n1 + 1] += e8;
            }
            if (y2 + 2 < h) buf[idx + w * 2] += e8;
          } else {
            if (x2 + 1 < w) buf[idx + 1] += err * 0.4375;
            if (y2 + 1 < h) {
              const n2 = idx + w;
              if (x2 > 0) buf[n2 - 1] += err * 0.1875;
              buf[n2] += err * 0.3125;
              if (x2 + 1 < w) buf[n2 + 1] += err * 0.0625;
            }
          }
        }
      }
    }

    const inv = opts.invert;
    for (let k = 0, q = 0; k < n; k++, q += 4) {
      const v = inv ? (255 - out[k]) : out[k];
      d[q] = v; d[q + 1] = v; d[q + 2] = v; d[q + 3] = 255;
    }
    ctx.putImageData(idata, 0, 0);
    return { canvas: c, otsu: otsuT, effT };
  }

  async function encodeFit1Bit(img, opts, maxBytes, mime, jobCheck) {
    const full = render1Bit(img, 1.0, opts);
    const qLo = 0.08, qHi = 0.96;
    const testFullLow = await canvasToBlob(full.canvas, mime, qLo);
    if (jobCheck && !jobCheck()) return null;

    let best = null;
    if (testFullLow.size <= maxBytes) {
      best = { canvas: full.canvas, blob: testFullLow, scale: 1.0, quality: qLo, otsu: full.otsu, effT: full.effT };
      let lo = qLo, hi = qHi;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) * 0.5;
        const bm = await canvasToBlob(full.canvas, mime, mid);
        if (jobCheck && !jobCheck()) return null;
        if (bm.size <= maxBytes) {
          best = { canvas: full.canvas, blob: bm, scale: 1.0, quality: mid, otsu: full.otsu, effT: full.effT };
          lo = mid;
        } else { hi = mid; }
      }
      return best;
    }

    let sLo = 0.06, sHi = 1.0;
    const baseQ = 0.40;
    for (let step = 0; step < 8; step++) {
      const sMid = (sLo + sHi) * 0.5;
      const rm = render1Bit(img, sMid, opts);
      const bScale = await canvasToBlob(rm.canvas, mime, baseQ);
      if (jobCheck && !jobCheck()) return null;
      if (bScale.size <= maxBytes) {
        best = { canvas: rm.canvas, blob: bScale, scale: sMid, quality: baseQ, otsu: rm.otsu, effT: rm.effT };
        sLo = sMid;
      } else { sHi = sMid; }
    }
    if (!best) {
      const rMin = render1Bit(img, 0.05, opts);
      const bMin = await canvasToBlob(rMin.canvas, mime, 0.08);
      return { canvas: rMin.canvas, blob: bMin, scale: 0.05, quality: 0.08, otsu: rMin.otsu, effT: rMin.effT };
    }

    let pLo = best.quality, pHi = 0.96;
    for (let p = 0; p < 5; p++) {
      const pMid = (pLo + pHi) * 0.5;
      const bPol = await canvasToBlob(best.canvas, mime, pMid);
      if (jobCheck && !jobCheck()) return null;
      if (bPol.size <= maxBytes) {
        best.blob = bPol; best.quality = pMid; pLo = pMid;
      } else { pHi = pMid; }
    }
    return best;
  }

  async function fitTileCanvas(tileCanvas, byteLimit, mime) {
    let bestBlob = null;
    let lo = 0.05, hi = 0.96;
    const lowBlob = await canvasToBlob(tileCanvas, mime, lo);
    if (lowBlob.size <= byteLimit) {
      bestBlob = lowBlob;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) * 0.5;
        const b = await canvasToBlob(tileCanvas, mime, mid);
        if (b.size <= byteLimit) { bestBlob = b; lo = mid; }
        else { hi = mid; }
      }
      return bestBlob;
    }
    // Downscale tile if even lowest quality exceeds byteLimit
    let sLo = 0.12, sHi = 0.95;
    const w0 = tileCanvas.width, h0 = tileCanvas.height;
    for (let s = 0; s < 7; s++) {
      const sc = (sLo + sHi) * 0.5;
      const c = document.createElement('canvas');
      c.width = Math.max(4, Math.round(w0 * sc));
      c.height = Math.max(4, Math.round(h0 * sc));
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tileCanvas, 0, 0, c.width, c.height);
      const bs = await canvasToBlob(c, mime, 0.30);
      if (bs.size <= byteLimit) { bestBlob = bs; sLo = sc; }
      else { sHi = sc; }
    }
    if (bestBlob) return bestBlob;
    // Ultra-tiny fallback
    const cMin = document.createElement('canvas');
    cMin.width = Math.max(4, Math.round(w0 * 0.10));
    cMin.height = Math.max(4, Math.round(h0 * 0.10));
    const ctxMin = cMin.getContext('2d');
    ctxMin.imageSmoothingEnabled = false;
    ctxMin.drawImage(tileCanvas, 0, 0, cMin.width, cMin.height);
    return canvasToBlob(cMin, mime, 0.08);
  }

  async function splitCanvasInto16(sourceCanvas, layoutStr, tileCap, mime, jobCheck) {
    const grid = parseGrid(layoutStr);
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    const parts = [];
    let idx = 0;
    for (let r = 0; r < grid.rows; r++) {
      for (let col = 0; col < grid.cols; col++) {
        if (jobCheck && !jobCheck()) return null;
        const x0 = Math.floor((col * srcW) / grid.cols);
        const x1 = Math.floor(((col + 1) * srcW) / grid.cols);
        const y0 = Math.floor((r * srcH) / grid.rows);
        const y1 = Math.floor(((r + 1) * srcH) / grid.rows);
        const tw = Math.max(1, x1 - x0);
        const th = Math.max(1, y1 - y0);
        const tc = document.createElement('canvas');
        tc.width = tw; tc.height = th;
        const tctx = tc.getContext('2d');
        tctx.drawImage(sourceCanvas, x0, y0, tw, th, 0, 0, tw, th);
        // Keep full resolution first (high quality); greedy layer packer will only trim if a layer overflows
        const blob = await canvasToBlob(tc, mime, 0.85);
        if (jobCheck && !jobCheck()) return null;
        const bytes = await blobToBytes(blob);
        parts.push({ index: idx, canvas: tc, blob, bytes, size: bytes.length, ok: bytes.length <= tileCap });
        idx++;
      }
    }
    return parts;
  }

  // ---- COMPACT BINARY PACKER / UNPACKER (4 LAYERS x 4 TILES = 16 TILES) ----
  // Format per layer:
  //   [0..1] Magic: 0x4F, 0x51 ('OQ')
  //   [2]    Flags: bits 0..2 = layoutId (0..4), bit 3 = isPng (0=webp, 1=png), bits 4..5 = layerIdx (0..3)
  //   [3]    tileCount (4)
  //   For each tile: [tileIdx (1B), lenHi (1B), lenLo (1B), rawBytes (len B)]
  function packLayerBinary(tilesForLayer, layoutStr, mime, layerIdx) {
    const layoutId = Math.max(0, LAYOUTS.indexOf(layoutStr)) & 0x07;
    const isPng = mime === 'image/png' ? 1 : 0;
    const flags = layoutId | (isPng << 3) | ((layerIdx & 0x03) << 4);
    let totalLen = 4;
    for (let i = 0; i < tilesForLayer.length; i++) {
      totalLen += 3 + tilesForLayer[i].bytes.length;
    }
    const out = new Uint8Array(totalLen);
    out[0] = 0x4F; // 'O'
    out[1] = 0x51; // 'Q'
    out[2] = flags;
    out[3] = tilesForLayer.length;
    let pos = 4;
    for (let i = 0; i < tilesForLayer.length; i++) {
      const t = tilesForLayer[i];
      const len = t.bytes.length;
      out[pos++] = t.index & 0xFF;
      out[pos++] = (len >> 8) & 0xFF;
      out[pos++] = len & 0xFF;
      out.set(t.bytes, pos);
      pos += len;
    }
    return out;
  }

  function unpackLayerBinary(rawBytes) {
    if (!rawBytes || rawBytes.length < 7) return null;
    if (rawBytes[0] !== 0x4F || rawBytes[1] !== 0x51) return null;
    const flags = rawBytes[2];
    const layoutId = flags & 0x07;
    const isPng = (flags >> 3) & 1;
    const layerIdx = (flags >> 4) & 0x03;
    const count = rawBytes[3];
    const layout = LAYOUTS[layoutId] || '4x4';
    const mime = isPng ? 'image/png' : 'image/webp';
    const tiles = [];
    let pos = 4;
    for (let i = 0; i < count; i++) {
      if (pos + 3 > rawBytes.length) break;
      const tileIdx = rawBytes[pos++];
      const len = (rawBytes[pos++] << 8) | rawBytes[pos++];
      if (pos + len > rawBytes.length || tileIdx > 15) break;
      const slice = new Uint8Array(rawBytes.slice(pos, pos + len));
      pos += len;
      tiles.push({ index: tileIdx, bytes: slice, blob: new Blob([slice], { type: mime }), mime });
    }
    if (!tiles.length) return null;
    return { layout, mime, layerIdx, tiles };
  }

  // ---- QR STRUCTURAL GEOMETRY ----
  function structuralMaskAndBits(n) {
    const mask = new Uint8Array(n * n);
    const bits = new Uint8Array(n * n);
    const finder = [
      [1,1,1,1,1,1,1],
      [1,0,0,0,0,0,1],
      [1,0,1,1,1,0,1],
      [1,0,1,1,1,0,1],
      [1,0,1,1,1,0,1],
      [1,0,0,0,0,0,1],
      [1,1,1,1,1,1,1],
    ];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        mask[r * n + c] = 1;
        mask[r * n + (n - 8 + c)] = 1;
        mask[(n - 8 + r) * n + c] = 1;
      }
    }
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const v = finder[r][c];
        bits[r * n + c] = v;
        bits[r * n + (n - 7 + c)] = v;
        bits[(n - 7 + r) * n + c] = v;
      }
    }
    const version = Math.floor((n - 21) / 4) + 1;
    if (version >= 2 && version <= 40) {
      const align = [
        [1,1,1,1,1],
        [1,0,0,0,1],
        [1,0,1,0,1],
        [1,0,0,0,1],
        [1,1,1,1,1],
      ];
      const pos = ALIGN_POSITIONS[version] || [];
      for (const r of pos) {
        for (const c of pos) {
          if ((r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8)) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const rr = r + dr, cc = c + dc;
              mask[rr * n + cc] = 1;
              bits[rr * n + cc] = align[dr + 2][dc + 2];
            }
          }
        }
      }
    }
    for (let i = 8; i < n - 8; i++) {
      if (!mask[6 * n + i]) { mask[6 * n + i] = 1; bits[6 * n + i] = (i % 2 === 0) ? 1 : 0; }
      if (!mask[i * n + 6]) { mask[i * n + 6] = 1; bits[i * n + 6] = (i % 2 === 0) ? 1 : 0; }
    }
    mask[(n - 8) * n + 8] = 1;
    bits[(n - 8) * n + 8] = 1;
    return { mask, bits };
  }

  function finderMask(n) {
    const m = new Uint8Array(n * n);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        m[r * n + c] = 1;
        m[r * n + (n - 8 + c)] = 1;
        m[(n - 8 + r) * n + c] = 1;
      }
    }
    return m;
  }

  function patchRawBytes() {
    if (typeof global.qrcode === 'function') {
      global.qrcode.stringToBytes = function (s) {
        const arr = new Array(s.length);
        for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i) & 0xFF;
        return arr;
      };
    }
  }

  function bytesToByteString(bytes) {
    const chars = new Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) chars[i] = String.fromCharCode(bytes[i]);
    return chars.join('');
  }

  function makeBinaryQrMatrix(rawBytes, version, ecLevel) {
    if (typeof global.qrcode !== 'function') throw new Error('QR encoder library not loaded');
    patchRawBytes();
    const qr = global.qrcode(version || 0, ecLevel);
    qr.addData(bytesToByteString(rawBytes), 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const mat = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        mat[r * n + c] = qr.isDark(r, c) ? 1 : 0;
      }
    }
    return { mat, n, version: Math.floor((n - 21) / 4) + 1 };
  }

  // ---- SINGLE-STREAM 4- OR 8-LAYER PACKER / UNPACKER ('OS' = Offline Stream) ----
  // Slices 1 whole 1-bit WebP byte stream across 4 layers (1 QR) or 8 layers (2 side-by-side QRs in 1 PNG).
  // Only 6B header per layer -> full 14,976 B budget with zero duplicate WebP headers!
  function packStreamLayers(rawBytes, mime, totalChunks) {
    const isPng = mime === 'image/png' ? 1 : 0;
    const total = rawBytes.length;
    const packets = [];
    for (let l = 0; l < totalChunks; l++) {
      const start = Math.floor((l * total) / totalChunks);
      const end = Math.floor(((l + 1) * total) / totalChunks);
      const chunk = rawBytes.subarray(start, end);
      const out = new Uint8Array(6 + chunk.length);
      out[0] = 0x4F; // 'O'
      out[1] = 0x53; // 'S'
      out[2] = isPng | ((l & 0x07) << 4);
      out[3] = totalChunks & 0xFF;
      out[4] = (chunk.length >> 8) & 0xFF;
      out[5] = chunk.length & 0xFF;
      out.set(chunk, 6);
      packets.push(out);
    }
    return packets;
  }

  function unpackStreamLayer(rawBytes) {
    if (!rawBytes || rawBytes.length < 7) return null;
    if (rawBytes[0] !== 0x4F || rawBytes[1] !== 0x53) return null;
    const flags = rawBytes[2];
    const isPng = flags & 1;
    const chunkIdx = (flags >> 4) & 0x07;
    const totalChunks = rawBytes[3];
    const len = (rawBytes[4] << 8) | rawBytes[5];
    if ((totalChunks !== 4 && totalChunks !== 8) || chunkIdx >= totalChunks || 6 + len > rawBytes.length) return null;
    return {
      isStream: true,
      chunkIdx,
      totalChunks,
      mime: isPng ? 'image/png' : 'image/webp',
      bytes: new Uint8Array(rawBytes.slice(6, 6 + len)),
    };
  }

  function drawColorQrPanel(ctx, matrices, n, originX, originY, boxSize) {
    const indices = new Uint8Array(n * n);
    for (let i = 0; i < n * n; i++) {
      let idx = 0;
      for (let l = 0; l < 4; l++) {
        if (matrices[l][i]) idx |= (1 << LAYER_META_16[l].bit);
      }
      indices[i] = idx;
    }
    const { mask: structMask, bits: structBits } = structuralMaskAndBits(n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const i = r * n + c;
        const rgb = structMask[i] ? (structBits[i] ? [0, 0, 0] : [255, 255, 255]) : PALETTE_16[indices[i]];
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(originX + c * boxSize, originY + r * boxSize, boxSize, boxSize);
      }
    }
    // 16-swatch Auto-Calibration Bar below this QR panel
    const barW = n * boxSize;
    const barY = Math.round(originY + (n + CAL_GAP_MOD) * boxSize);
    const barH = Math.round(CAL_H_MOD * boxSize);
    for (let k = 0; k < 16; k++) {
      const sx0 = originX + Math.round((k * barW) / 16);
      const sx1 = originX + Math.round(((k + 1) * barW) / 16);
      const rgb = PALETTE_16[k];
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(sx0, barY, Math.max(1, sx1 - sx0), barH);
    }
  }

  // ---- STACK 16 INDEPENDENT TILES INTO 1 SINGLE 16-COLOR QR CODE ----
  // Uses greedy size-balanced layer assignment (heaviest tile -> lightest layer) so detailed
  // center tiles share budget with lightweight background tiles and NEVER get needlessly downscaled!
  async function encodeStackedColorQr(parts, layoutStr, mime, ecLevel) {
    if (!parts || parts.length !== 16) throw new Error('Expected 16 image tiles');
    const ec = ['L', 'M', 'Q', 'H'].includes(ecLevel) ? ecLevel : 'M';
    const maxLayer = MAX_LAYER_BYTES[ec];

    // Sort tiles largest -> smallest and greedily place each into the lightest layer (max 4 tiles/layer)
    const sorted = parts.slice().sort((a, b) => b.size - a.size);
    const layerBuckets = [[], [], [], []];
    const layerTotals = [0, 0, 0, 0];
    for (let i = 0; i < sorted.length; i++) {
      let bestL = -1, bestSum = 1e18;
      for (let l = 0; l < 4; l++) {
        if (layerBuckets[l].length < 4 && layerTotals[l] < bestSum) {
          bestSum = layerTotals[l];
          bestL = l;
        }
      }
      layerBuckets[bestL].push(sorted[i]);
      layerTotals[bestL] += sorted[i].size;
    }

    const layerPackets = [];
    for (let l = 0; l < 4; l++) {
      let pkt = packLayerBinary(layerBuckets[l], layoutStr, mime, l);
      if (pkt.length > maxLayer) {
        // Proportionally trim only the tiles in this overflowing layer (preserving relative detail!)
        const avail = Math.max(120, maxLayer - 20);
        const curSum = layerBuckets[l].reduce((s, t) => s + t.size, 0);
        const ratio = avail / Math.max(1, curSum);
        const refit = [];
        for (let t = 0; t < layerBuckets[l].length; t++) {
          const orig = layerBuckets[l][t];
          const targetB = Math.max(50, Math.floor(orig.size * ratio));
          const b = orig.size <= targetB ? orig.blob : await fitTileCanvas(orig.canvas, targetB, mime);
          const bytes = await blobToBytes(b);
          refit.push({ index: orig.index, canvas: orig.canvas, blob: b, bytes, size: bytes.length, ok: true });
        }
        layerBuckets[l] = refit;
        pkt = packLayerBinary(refit, layoutStr, mime, l);
        // Hard safety cap if still slightly over maxLayer
        if (pkt.length > maxLayer) {
          const strictCap = Math.max(50, Math.floor((maxLayer - 20) / 4));
          const refit2 = [];
          for (let t = 0; t < layerBuckets[l].length; t++) {
            const orig = layerBuckets[l][t];
            const b = orig.size <= strictCap ? orig.blob : await fitTileCanvas(orig.canvas, strictCap, mime);
            const bytes = await blobToBytes(b);
            refit2.push({ index: orig.index, canvas: orig.canvas, blob: b, bytes, size: bytes.length, ok: true });
          }
          layerBuckets[l] = refit2;
          pkt = packLayerBinary(refit2, layoutStr, mime, l);
        }
      }
      layerPackets.push(pkt);
    }

    // Find shared QR version across all 4 physical layers
    let maxVersion = 1;
    for (let l = 0; l < 4; l++) {
      const { version } = makeBinaryQrMatrix(layerPackets[l], 0, ec);
      if (version > maxVersion) maxVersion = version;
    }

    const matrices = layerPackets.map(pkt => makeBinaryQrMatrix(pkt, maxVersion, ec).mat);
    const n = 21 + 4 * (maxVersion - 1);

    const border = 4;
    const boxSize = Math.max(6, Math.min(14, Math.round(1150 / (n + 2 * border))));
    const totalW = (n + 2 * border) * boxSize;
    const totalH = Math.round((n + border + CAL_BOTTOM_BORDER) * boxSize);

    const canvas = document.createElement('canvas');
    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, totalW, totalH);

    drawColorQrPanel(ctx, matrices, n, border * boxSize, border * boxSize, boxSize);

    const blob = await canvasToBlob(canvas, 'image/png', 1);
    const totalPayloadBytes = layerPackets.reduce((s, p) => s + p.length, 0);
    return {
      blob,
      canvas,
      panelCount: 1,
      version: maxVersion,
      gridSize: n,
      ec,
      pxW: totalW,
      pxH: totalH,
      totalPayloadBytes,
      layerSizes: layerPackets.map(p => p.length),
    };
  }

  // ---- DECODER: COLORED QR IMAGE -> 4 BINARY LAYERS -> 16 TILES -> STITCHED IMAGE ----
  function cropAlignedQr(imageData) {
    const { data, width: w, height: h } = imageData;
    const cPts = [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]];
    const bgMins = cPts.map(([cx, cy]) => {
      const p = (clamp(cy, 0, h - 1) * w + clamp(cx, 0, w - 1)) * 4;
      return Math.min(data[p], data[p + 1], data[p + 2]);
    });
    const bgThresh = Math.max(120, medianOf(bgMins) - 28);

    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const minCh = Math.min(data[p], data[p + 1], data[p + 2]);
        if (minCh < bgThresh) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < 21 || bh < 21) return null;
    const hRatio = bh / bw;
    if (hRatio >= 1.012 && hRatio <= 1.38 && minY + bw <= h) {
      return { x: minX, y: minY, w: bw, h: bw, hasCalBar: true };
    }
    const aspect = bw / bh;
    if (aspect >= 0.88 && aspect <= 1.12) {
      return { x: minX, y: minY, w: bw, h: bh, hasCalBar: false };
    }
    return null;
  }

  function estimateGridSizeFromFinder(imgData) {
    const { data, width: w, height: h } = imgData;
    if (w < 21 || h < 21) return null;
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      dark[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) < 128 ? 1 : 0;
    }

    // Measure the exact 7-module height of the top-left finder along its solid black left edge
    // (stops immediately at the row-7 white separator, never scanning into data modules!)
    let finderH = 0;
    const probeX = Math.min(w - 1, Math.max(1, Math.floor(w * 0.004)));
    let seenDark = false;
    const maxEdgeY = Math.min(h, Math.floor(h * 0.36));
    for (let y = 0; y < maxEdgeY; y++) {
      const isD = dark[y * w + probeX] || dark[y * w];
      if (isD) { seenDark = true; finderH++; }
      else if (seenDark && finderH >= 7) { break; }
    }

    const candidates = [];
    if (finderH >= 7) {
      candidates.push(w / (finderH / 7.0));
    }

    // Scan horizontal 1:1:3:1:1 runs strictly inside the top-left finder height
    const maxY = finderH >= 7 ? Math.min(h, finderH + 2) : Math.min(h, Math.floor(h * 0.35));
    const maxX = finderH >= 7 ? Math.min(w, Math.round(finderH * 1.4) + 4) : Math.min(w, Math.floor(w * 0.45));
    const maxStartX = Math.max(3, Math.floor(w * 0.03));
    for (let y = 0; y < maxY; y++) {
      const runs = [];
      let curVal = dark[y * w], start = 0;
      for (let x = 1; x < maxX; x++) {
        const v = dark[y * w + x];
        if (v !== curVal) {
          runs.push({ start, len: x - start, val: curVal });
          curVal = v; start = x;
        }
      }
      runs.push({ start, len: maxX - start, val: curVal });
      for (let i = 0; i <= runs.length - 5; i++) {
        if (runs[i].start > maxStartX) break;
        if (runs[i].val && !runs[i + 1].val && runs[i + 2].val && !runs[i + 3].val && runs[i + 4].val) {
          const r0 = runs[i].len, r1 = runs[i + 1].len, r2 = runs[i + 2].len, r3 = runs[i + 3].len, r4 = runs[i + 4].len;
          const total = r0 + r1 + r2 + r3 + r4;
          if (total < 7) continue;
          const u = total / 7.0;
          if (
            Math.abs(r0 - u) <= 0.65 * u &&
            Math.abs(r1 - u) <= 0.65 * u &&
            Math.abs(r2 - 3 * u) <= 1.2 * u &&
            Math.abs(r3 - u) <= 0.65 * u &&
            Math.abs(r4 - u) <= 0.65 * u
          ) {
            candidates.push(w / u);
          }
        }
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a - b);
    const med = candidates[candidates.length >> 1];
    const version = clamp(Math.round((med - 21) / 4) + 1, 1, 40);
    return 21 + 4 * (version - 1);
  }

  function sampleCalibrationBar(fullCtx, fullW, fullH, qrRect, n, numColors) {
    const m = numColors || 16;
    if (!qrRect || m <= 2) return null;
    const mod = qrRect.w / n;
    const barY0 = Math.round(qrRect.y + qrRect.h + CAL_GAP_MOD * mod);
    const barY1 = Math.round(qrRect.y + qrRect.h + (CAL_GAP_MOD + CAL_H_MOD) * mod);
    if (barY0 < 0 || barY1 > fullH || barY1 - barY0 < 2) return null;
    const barH = barY1 - barY0;
    const sy0 = Math.max(0, Math.round(barY0 + 0.25 * barH));
    const sy1 = Math.min(fullH, Math.max(sy0 + 1, Math.round(barY0 + 0.75 * barH)));
    const strip = fullCtx.getImageData(qrRect.x, sy0, qrRect.w, sy1 - sy0);
    const sData = strip.data;
    const sw = strip.width, sh = strip.height;
    const measured = [];
    for (let k = 0; k < m; k++) {
      const x0 = (k * sw) / m;
      const x1 = ((k + 1) * sw) / m;
      const cx0 = Math.max(0, Math.round(x0 + 0.25 * (x1 - x0)));
      const cx1 = Math.min(sw, Math.max(cx0 + 1, Math.round(x0 + 0.75 * (x1 - x0))));
      const rs = [], gs = [], bs = [];
      for (let yy = 0; yy < sh; yy++) {
        for (let xx = cx0; xx < cx1; xx++) {
          const p = (yy * sw + xx) * 4;
          rs.push(sData[p]); gs.push(sData[p + 1]); bs.push(sData[p + 2]);
        }
      }
      measured.push([medianOf(rs), medianOf(gs), medianOf(bs)]);
    }
    const luma = rgb => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    if (luma(measured[0]) - luma(measured[m - 1]) < 35) return null;
    return measured;
  }

  // Piecewise local alignment-anchor grid refinement:
  // Locks onto every 5x5 black-on-white alignment bullseye across the rectified QR (up to 46 anchors on V40)
  // and bilinearly interpolates local (dx, dy) offsets to eliminate lens distortion & perspective drift!
  function buildAlignmentOffsetField(imgData, n) {
    const version = Math.floor((n - 21) / 4) + 1;
    if (version < 2 || version > 40) return null;
    const pos = ALIGN_POSITIONS[version];
    if (!pos || pos.length < 2) return null;

    const { data, width: w, height: h } = imgData;
    const modX = w / n, modY = h / n;
    const k = pos.length;
    const dxGrid = new Float32Array(k * k);
    const dyGrid = new Float32Array(k * k);
    const okGrid = new Uint8Array(k * k);

    const grayAt = (px, py) => {
      const ix = clamp(px | 0, 0, w - 1), iy = clamp(py | 0, 0, h - 1);
      const p = (iy * w + ix) * 4;
      return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    };

    const searchRad = Math.max(2, Math.round(modX * 2.2));
    for (let ir = 0; ir < k; ir++) {
      for (let ic = 0; ic < k; ic++) {
        const ar = pos[ir], ac = pos[ic];
        // Skip the 3 corners occupied by 7x7 finders (offset is ~0 there from homography)
        if ((ir === 0 && ic === 0) || (ir === 0 && ic === k - 1) || (ir === k - 1 && ic === 0)) {
          okGrid[ir * k + ic] = 1;
          continue;
        }
        const expX = (ac + 0.5) * modX;
        const expY = (ar + 0.5) * modY;
        let bestSc = -1e9, bestDx = 0, bestDy = 0;
        const step = Math.max(1, Math.floor(modX / 3));
        for (let oy = -searchRad; oy <= searchRad; oy += step) {
          for (let ox = -searchRad; ox <= searchRad; ox += step) {
            const cx = expX + ox, cy = expY + oy;
            // Score 5x5 bullseye: center dark, 1-mod ring light, 2-mod ring dark
            const cVal = grayAt(cx, cy);
            const r1 = (grayAt(cx - modX, cy) + grayAt(cx + modX, cy) + grayAt(cx, cy - modY) + grayAt(cx, cy + modY)) * 0.25;
            const r2 = (grayAt(cx - 2 * modX, cy) + grayAt(cx + 2 * modX, cy) + grayAt(cx, cy - 2 * modY) + grayAt(cx, cy + 2 * modY)) * 0.25;
            const sc = (r1 - cVal) + (r1 - r2) - Math.hypot(ox, oy) * 1.5;
            if (sc > bestSc) { bestSc = sc; bestDx = ox; bestDy = oy; }
          }
        }
        if (bestSc > 60) {
          dxGrid[ir * k + ic] = bestDx;
          dyGrid[ir * k + ic] = bestDy;
          okGrid[ir * k + ic] = 1;
        }
      }
    }

    return { pos, k, dxGrid, dyGrid, okGrid };
  }

  function interpAlignmentOffset(field, r, c) {
    if (!field) return [0, 0];
    const { pos, k, dxGrid, dyGrid } = field;
    let ir = 0;
    while (ir < k - 2 && r > pos[ir + 1]) ir++;
    let ic = 0;
    while (ic < k - 2 && c > pos[ic + 1]) ic++;
    const r0 = pos[ir], r1 = pos[ir + 1];
    const c0 = pos[ic], c1 = pos[ic + 1];
    const ty = clamp((r - r0) / Math.max(1, r1 - r0), 0, 1);
    const tx = clamp((c - c0) / Math.max(1, c1 - c0), 0, 1);
    const i00 = ir * k + ic, i10 = ir * k + (ic + 1);
    const i01 = (ir + 1) * k + ic, i11 = (ir + 1) * k + (ic + 1);
    const dx = (dxGrid[i00] * (1 - tx) + dxGrid[i10] * tx) * (1 - ty) + (dxGrid[i01] * (1 - tx) + dxGrid[i11] * tx) * ty;
    const dy = (dyGrid[i00] * (1 - tx) + dyGrid[i10] * tx) * (1 - ty) + (dyGrid[i01] * (1 - tx) + dyGrid[i11] * tx) * ty;
    return [dx, dy];
  }

  function sampleAndClassify(imgData, n, normalizeWb, measuredPalette, basePalette, lumaWeight, useAlignField) {
    const lW = typeof lumaWeight === 'number' ? lumaWeight : 1.0;
    const { data, width: w, height: h } = imgData;
    const alignField = useAlignField ? buildAlignmentOffsetField(imgData, n) : null;
    const sampled = new Float32Array(n * n * 3);
    const mLo = useAlignField ? 0.38 : 0.30;
    const mHi = useAlignField ? 0.62 : 0.70;
    for (let r = 0; r < n; r++) {
      const y0 = (r * h) / n, y1 = ((r + 1) * h) / n;
      for (let c = 0; c < n; c++) {
        const x0 = (c * w) / n, x1 = ((c + 1) * w) / n;
        const off = alignField ? interpAlignmentOffset(alignField, r, c) : [0, 0];
        const cy0 = clamp(Math.round(y0 + off[1] + mLo * (y1 - y0)), 0, h - 1);
        const cy1 = clamp(Math.max(cy0 + 1, Math.round(y0 + off[1] + mHi * (y1 - y0))), 1, h);
        const cx0 = clamp(Math.round(x0 + off[0] + mLo * (x1 - x0)), 0, w - 1);
        const cx1 = clamp(Math.max(cx0 + 1, Math.round(x0 + off[0] + mHi * (x1 - x0))), 1, w);
        const rs = [], gs = [], bs = [];
        for (let yy = cy0; yy < cy1; yy++) {
          for (let xx = cx0; xx < cx1; xx++) {
            const p = (yy * w + xx) * 4;
            rs.push(data[p]); gs.push(data[p + 1]); bs.push(data[p + 2]);
          }
        }
        const idx = (r * n + c) * 3;
        sampled[idx] = medianOf(rs);
        sampled[idx + 1] = medianOf(gs);
        sampled[idx + 2] = medianOf(bs);
      }
    }

    const activePalette = measuredPalette || basePalette || PALETTE_16;
    if (normalizeWb && !measuredPalette) {
      const wr = [], wg = [], wb = [];
      const corners = [[0, 0], [0, n - 7], [n - 7, 0]];
      for (const [fy, fx] of corners) {
        for (let i = 1; i <= 5; i++) {
          const pts = [[fy + 1, fx + i], [fy + 5, fx + i], [fy + i, fx + 1], [fy + i, fx + 5]];
          for (const [py, px] of pts) {
            const idx = (py * n + px) * 3;
            wr.push(sampled[idx]); wg.push(sampled[idx + 1]); wb.push(sampled[idx + 2]);
          }
        }
      }
      const sr = 255 / clamp(medianOf(wr), 80, 255);
      const sg = 255 / clamp(medianOf(wg), 80, 255);
      const sb = 255 / clamp(medianOf(wb), 80, 255);
      for (let i = 0; i < n * n; i++) {
        sampled[i * 3] = Math.min(255, sampled[i * 3] * sr);
        sampled[i * 3 + 1] = Math.min(255, sampled[i * 3 + 1] * sg);
        sampled[i * 3 + 2] = Math.min(255, sampled[i * 3 + 2] * sb);
      }
    }

    const { mask: structMask, bits: structBits } = structuralMaskAndBits(n);
    const fMask = finderMask(n);
    let fMatch = 0, fTotal = 0;
    for (let i = 0; i < n * n; i++) {
      if (!fMask[i]) continue;
      fTotal++;
      const g = 0.299 * sampled[i * 3] + 0.587 * sampled[i * 3 + 1] + 0.114 * sampled[i * 3 + 2];
      if ((g < 128 ? 1 : 0) === structBits[i]) fMatch++;
    }
    const finderScore = fMatch / Math.max(1, fTotal);

    const palLab = activePalette.map(rgb => rgbToLab(rgb[0], rgb[1], rgb[2]));
    const maxIdx = activePalette.length - 1;
    const indices = new Uint8Array(n * n);
    let errSum = 0, errCnt = 0;

    for (let i = 0; i < n * n; i++) {
      if (finderScore >= 0.80 && structMask[i]) {
        indices[i] = structBits[i] ? maxIdx : 0;
        continue;
      }
      const lab = rgbToLab(sampled[i * 3], sampled[i * 3 + 1], sampled[i * 3 + 2]);
      let bestK = 0, bestD2 = 1e18;
      for (let k = 0; k < palLab.length; k++) {
        const dL = lab[0] - palLab[k][0];
        const da = lab[1] - palLab[k][1];
        const db = lab[2] - palLab[k][2];
        const d2 = lW * dL * dL + da * da + db * db;
        if (d2 < bestD2) { bestD2 = d2; bestK = k; }
      }
      indices[i] = bestK;
      if (!structMask[i]) {
        errSum += Math.sqrt(bestD2);
        errCnt++;
      }
    }

    return { indices, meanErr: errSum / Math.max(1, errCnt), finderScore };
  }

  function decodeBinaryMatrixRaw(mat, n) {
    if (typeof global.jsQR !== 'function') throw new Error('QR decoder (jsQR) not loaded');
    const box = 6;
    const border = 4;
    const total = (n + 2 * border) * box;
    const rgba = new Uint8ClampedArray(total * total * 4);
    rgba.fill(255);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!mat[r * n + c]) continue;
        const y0 = (border + r) * box, x0 = (border + c) * box;
        for (let dy = 0; dy < box; dy++) {
          for (let dx = 0; dx < box; dx++) {
            const p = ((y0 + dy) * total + (x0 + dx)) * 4;
            rgba[p] = 0; rgba[p + 1] = 0; rgba[p + 2] = 0; rgba[p + 3] = 255;
          }
        }
      }
    }
    const res = global.jsQR(rgba, total, total, { inversionAttempts: 'dontInvert' });
    if (res && res.binaryData && res.binaryData.length) {
      return { ok: true, bytes: new Uint8Array(res.binaryData), text: typeof res.data === 'string' ? res.data : '' };
    }
    return { ok: false, bytes: null, text: '' };
  }

  function extractImageUriFromText(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return '';
    if (s.indexOf('data:image/') === 0) return s;
    const m = s.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
    if (m) return m[0];
    if (/^https?:\/\/\S+/i.test(s)) return s;
    return '';
  }

  function unpackAllCqrEntries(layerTexts) {
    const entries = [];
    const usesPack = layerTexts.some(t => t && (t.startsWith(CQR_PACK_PREFIX) || t === CQR_EMPTY));
    if (!usesPack) {
      layerTexts.forEach((t, i) => {
        const s = String(t || '').trim();
        if (s) entries.push({ index: i + 1, text: s, uri: extractImageUriFromText(s) });
      });
      return entries;
    }
    for (const t of layerTexts) {
      if (!t || t === CQR_EMPTY) continue;
      if (t.startsWith(CQR_PACK_PREFIX)) {
        const body = t.slice(CQR_PACK_PREFIX.length);
        for (const line of body.split('\n')) {
          const sep = line.indexOf(':');
          if (sep === -1) continue;
          const idx = parseInt(line.slice(0, sep), 10);
          if (isNaN(idx) || idx < 1 || idx > 16) continue;
          const val = line.slice(sep + 1).replace(/\\n/g, '\n').replace(/\\\\/g, '\\').trim();
          if (val) entries.push({ index: idx, text: val, uri: extractImageUriFromText(val) });
        }
      } else {
        const s = String(t).trim();
        if (s) entries.push({ index: entries.length + 1, text: s, uri: extractImageUriFromText(s) });
      }
    }
    entries.sort((a, b) => a.index - b.index);
    return entries;
  }

  function autoGridForCount(count) {
    if (count <= 1) return '1x1';
    if (count === 2) return '2x1';
    if (count === 3) return '3x1';
    if (count === 4) return '2x2';
    if (count <= 6) return '3x2';
    if (count <= 8) return '4x2';
    if (count === 9) return '3x3';
    if (count <= 12) return '4x3';
    return '4x4';
  }

  async function stitchUrlEntriesToImage(entries, layoutStr, outputMime) {
    const useLayout = layoutStr && layoutStr !== 'auto' ? layoutStr : autoGridForCount(entries.length);
    const grid = parseGrid(useLayout);
    const totalSlots = grid.cols * grid.rows;
    const loaded = [];
    let firstImg = null;
    for (let i = 0; i < entries.length; i++) {
      try {
        const img = await loadImageFromSrc(entries[i].uri);
        loaded.push({ slot: entries[i].index - 1, img, uri: entries[i].uri });
        if (!firstImg) firstImg = img;
      } catch (_) {}
    }
    if (!firstImg) throw new Error('Found ' + entries.length + ' URL(s) in QR, but none could be loaded as an image.');
    const tw = firstImg.naturalWidth || firstImg.width || 64;
    const th = firstImg.naturalHeight || firstImg.height || 64;
    const c = document.createElement('canvas');
    c.width = tw * grid.cols;
    c.height = th * grid.rows;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < loaded.length; i++) {
      const slot = loaded[i].slot < totalSlots ? loaded[i].slot : i;
      if (slot >= totalSlots) continue;
      const col = slot % grid.cols;
      const row = Math.floor(slot / grid.cols);
      ctx.drawImage(loaded[i].img, col * tw, row * th, tw, th);
    }
    const blob = await canvasToBlob(c, outputMime, 0.96);
    return { canvas: c, blob, width: c.width, height: c.height, layout: useLayout, loadedCount: loaded.length };
  }

  async function stitchTilesToImage(tileBlobs, layoutStr, outputMime) {
    const grid = parseGrid(layoutStr);
    const loaded = new Array(16).fill(null);
    let firstImg = null;
    for (let i = 0; i < 16; i++) {
      if (!tileBlobs[i]) continue;
      const url = URL.createObjectURL(tileBlobs[i]);
      try {
        const img = await loadImageFromSrc(url);
        loaded[i] = img;
        if (!firstImg) firstImg = img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!firstImg) throw new Error('No decodable image tiles found');

    const tw = firstImg.naturalWidth || firstImg.width || 64;
    const th = firstImg.naturalHeight || firstImg.height || 64;
    const c = document.createElement('canvas');
    c.width = tw * grid.cols;
    c.height = th * grid.rows;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, c.width, c.height);

    for (let idx = 0; idx < 16; idx++) {
      const img = loaded[idx];
      if (!img) continue;
      const col = idx % grid.cols;
      const row = Math.floor(idx / grid.cols);
      ctx.drawImage(img, col * tw, row * th, tw, th);
    }

    const blob = await canvasToBlob(c, outputMime, 0.96);
    return { canvas: c, blob, width: c.width, height: c.height };
  }

  // ---- PURE-JS PHONE CAMERA PERSPECTIVE RECTIFIER (FINDER + ALIGNMENT HOMOGRAPHY) ----
  // Finds 3 corner 7x7 finder patterns (or 6 for Dual-QR cards) under uneven lighting/shadows,
  // refines the 4th corner via the bottom-right 5x5 alignment pattern, and perspective-warps
  // both the QR square AND the bottom 16-swatch calibration bar to exact module coordinates.
  function solveHomography(srcPts, dstPts) {
    // Solve 8x8 linear system mapping dst (x,y) -> src (u,v) for inverse warping
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = dstPts[i][0], y = dstPts[i][1];
      const u = srcPts[i][0], v = srcPts[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let col = 0; col < n; col++) {
      let maxRow = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(A[r][col]) > Math.abs(A[maxRow][col])) maxRow = r;
      }
      if (Math.abs(A[maxRow][col]) < 1e-10) return null;
      const tmpA = A[col]; A[col] = A[maxRow]; A[maxRow] = tmpA;
      const tmpB = b[col]; b[col] = b[maxRow]; b[maxRow] = tmpB;
      const piv = A[col][col];
      for (let j = col; j < n; j++) A[col][j] /= piv;
      b[col] /= piv;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = A[r][col];
        for (let j = col; j < n; j++) A[r][j] -= f * A[col][j];
        b[r] -= f * b[col];
      }
    }
    return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
  }

  function applyHomography(H, x, y) {
    const d = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
  }

  function warpPerspectiveToCanvas(srcData, srcW, srcH, H, outW, outH) {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext('2d', { willReadFrequently: true });
    const outImg = octx.createImageData(outW, outH);
    const dst = outImg.data;
    const sd = srcData.data;

    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const d = H[6] * x + H[7] * y + H[8];
        const sx = (H[0] * x + H[1] * y + H[2]) / d;
        const sy = (H[3] * x + H[4] * y + H[5]) / d;
        const op = (y * outW + x) * 4;
        if (sx < 0 || sy < 0 || sx >= srcW - 1 || sy >= srcH - 1) {
          dst[op] = 255; dst[op + 1] = 255; dst[op + 2] = 255; dst[op + 3] = 255;
          continue;
        }
        const x0 = sx | 0, y0 = sy | 0;
        const fx = sx - x0, fy = sy - y0;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const p00 = (y0 * srcW + x0) * 4;
        const p10 = p00 + 4;
        const p01 = p00 + srcW * 4;
        const p11 = p01 + 4;
        dst[op]     = (sd[p00] * w00 + sd[p10] * w10 + sd[p01] * w01 + sd[p11] * w11) | 0;
        dst[op + 1] = (sd[p00 + 1] * w00 + sd[p10 + 1] * w10 + sd[p01 + 1] * w01 + sd[p11 + 1] * w11) | 0;
        dst[op + 2] = (sd[p00 + 2] * w00 + sd[p10 + 2] * w10 + sd[p01 + 2] * w01 + sd[p11 + 2] * w11) | 0;
        dst[op + 3] = 255;
      }
    }
    octx.putImageData(outImg, 0, 0);
    return { canvas: outCanvas, ctx: octx, imgData: outImg };
  }

  function adaptiveBinarize(imgData, offset) {
    const bias = typeof offset === 'number' ? offset : 10;
    const { data, width: w, height: h } = imgData;
    const gray = new Uint8Array(w * h);
    const integ = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const rOff = y * w;
      const iOff = (y + 1) * (w + 1);
      const pOff = y * (w + 1);
      for (let x = 0; x < w; x++) {
        const p = (rOff + x) * 4;
        const g = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) | 0;
        gray[rOff + x] = g;
        rowSum += g;
        integ[iOff + x + 1] = integ[pOff + x + 1] + rowSum;
      }
    }
    const rad = Math.max(8, Math.round(Math.min(w, h) / 36));
    const bin = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - rad), y1 = Math.min(h - 1, y + rad);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - rad), x1 = Math.min(w - 1, x + rad);
        const area = (y1 - y0 + 1) * (x1 - x0 + 1);
        const sum = integ[(y1 + 1) * (w + 1) + (x1 + 1)]
                  - integ[y0 * (w + 1) + (x1 + 1)]
                  - integ[(y1 + 1) * (w + 1) + x0]
                  + integ[y0 * (w + 1) + x0];
        bin[y * w + x] = gray[y * w + x] < (sum / area - bias) ? 1 : 0;
      }
    }
    return bin;
  }

  function checkFinderRatio(r0, r1, r2, r3, r4) {
    const total = r0 + r1 + r2 + r3 + r4;
    if (total < 7) return 0;
    const u = total / 7.0;
    const tol = u * 0.55;
    if (Math.abs(r0 - u) < tol && Math.abs(r1 - u) < tol &&
        Math.abs(r2 - 3 * u) < tol * 2.2 && Math.abs(r3 - u) < tol && Math.abs(r4 - u) < tol) {
      return u;
    }
    return 0;
  }

  function verifyVerticalFinder(bin, w, h, cx, cy, estU) {
    const maxLen = Math.ceil(estU * 4.5);
    let y = cy;
    while (y >= 0 && bin[y * w + cx] === 1 && cy - y < maxLen) y--;
    const top2 = y + 1;
    let r2 = 0;
    y = top2;
    while (y < h && bin[y * w + cx] === 1 && r2 < maxLen * 2) { y++; r2++; }
    let r3 = 0;
    while (y < h && bin[y * w + cx] === 0 && r3 < maxLen) { y++; r3++; }
    let r4 = 0;
    while (y < h && bin[y * w + cx] === 1 && r4 < maxLen) { y++; r4++; }

    y = top2 - 1;
    let r1 = 0;
    while (y >= 0 && bin[y * w + cx] === 0 && r1 < maxLen) { y--; r1++; }
    let r0 = 0;
    while (y >= 0 && bin[y * w + cx] === 1 && r0 < maxLen) { y--; r0++; }

    const u = checkFinderRatio(r0, r1, r2, r3, r4);
    if (!u) return null;
    return { cy: top2 + r2 * 0.5, u };
  }

  function scanFindersInBin(bin, sw, sh, scale) {
    const clusters = [];
    const stepY = Math.max(1, Math.floor(sh / 550));
    for (let y = 0; y < sh; y += stepY) {
      const runs = [];
      let cur = bin[y * sw], start = 0;
      for (let x = 1; x < sw; x++) {
        const v = bin[y * sw + x];
        if (v !== cur) { runs.push([start, x - start, cur]); cur = v; start = x; }
      }
      runs.push([start, sw - start, cur]);

      for (let i = 0; i <= runs.length - 5; i++) {
        if (!runs[i][2] || runs[i + 1][2] || !runs[i + 2][2] || runs[i + 3][2] || !runs[i + 4][2]) continue;
        const u = checkFinderRatio(runs[i][1], runs[i + 1][1], runs[i + 2][1], runs[i + 3][1], runs[i + 4][1]);
        if (!u) continue;
        const cx = Math.round(runs[i + 2][0] + runs[i + 2][1] * 0.5);
        const vRes = verifyVerticalFinder(bin, sw, sh, cx, y, u);
        if (!vRes) continue;
        const fx = runs[i + 2][0] + runs[i + 2][1] * 0.5;
        const fy = vRes.cy;
        const fu = (u + vRes.u) * 0.5;

        let merged = false;
        for (let k = 0; k < clusters.length; k++) {
          const cl = clusters[k];
          if (Math.hypot(cl.x - fx, cl.y - fy) < Math.max(10, cl.u * 3.5)) {
            cl.x = (cl.x * cl.count + fx) / (cl.count + 1);
            cl.y = (cl.y * cl.count + fy) / (cl.count + 1);
            cl.u = (cl.u * cl.count + fu) / (cl.count + 1);
            cl.count++;
            merged = true;
            break;
          }
        }
        if (!merged) clusters.push({ x: fx, y: fy, u: fu, count: 1 });
      }
    }
    return clusters
      .filter(c => c.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map(c => ({ x: c.x / scale, y: c.y / scale, u: c.u / scale, count: c.count }));
  }

  function detectFinderCenters(imgEl) {
    const origW = imgEl.naturalWidth || imgEl.width;
    const origH = imgEl.naturalHeight || imgEl.height;
    const maxSide = 1800;
    const scale = Math.min(1, maxSide / Math.max(origW, origH));
    const sw = Math.max(64, Math.round(origW * scale));
    const sh = Math.max(64, Math.round(origH * scale));

    const sc = document.createElement('canvas');
    sc.width = sw; sc.height = sh;
    const sctx = sc.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(imgEl, 0, 0, sw, sh);
    const imgData = sctx.getImageData(0, 0, sw, sh);

    let bin = adaptiveBinarize(imgData, 10);
    let strong = scanFindersInBin(bin, sw, sh, scale);
    if (strong.length < 3) {
      const bin2 = adaptiveBinarize(imgData, 2);
      const strong2 = scanFindersInBin(bin2, sw, sh, scale);
      if (strong2.length > strong.length) { bin = bin2; strong = strong2; }
    }
    return { finders: strong, bin, sw, sh, scale };
  }

  function orderFinderTriplet(p0, p1, p2) {
    const d01 = Math.hypot(p0.x - p1.x, p0.y - p1.y);
    const d12 = Math.hypot(p1.x - p2.x, p1.y - p2.y);
    const d20 = Math.hypot(p2.x - p0.x, p2.y - p0.y);
    let tl, a, b;
    if (d12 >= d01 && d12 >= d20) { tl = p0; a = p1; b = p2; }
    else if (d20 >= d01 && d20 >= d12) { tl = p1; a = p0; b = p2; }
    else { tl = p2; a = p0; b = p1; }
    // Cross product (TR - TL) x (BL - TL) > 0 in screen coords (y down)
    const cross = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x);
    return cross > 0 ? { tl, tr: a, bl: b } : { tl, tr: b, bl: a };
  }

  function findBestFinderTriplets(finders) {
    if (finders.length < 3) return [];
    const triplets = [];
    for (let i = 0; i < finders.length; i++) {
      for (let j = i + 1; j < finders.length; j++) {
        for (let k = j + 1; k < finders.length; k++) {
          const t = orderFinderTriplet(finders[i], finders[j], finders[k]);
          const dTop = Math.hypot(t.tr.x - t.tl.x, t.tr.y - t.tl.y);
          const dLeft = Math.hypot(t.bl.x - t.tl.x, t.bl.y - t.tl.y);
          const ratio = Math.min(dTop, dLeft) / Math.max(1, Math.max(dTop, dLeft));
          if (ratio < 0.72) continue;
          const dot = ((t.tr.x - t.tl.x) * (t.bl.x - t.tl.x) + (t.tr.y - t.tl.y) * (t.bl.y - t.tl.y)) / Math.max(1, dTop * dLeft);
          if (Math.abs(dot) > 0.35) continue;
          const avgU = (t.tl.u + t.tr.u + t.bl.u) / 3;
          const uSpread = Math.max(t.tl.u, t.tr.u, t.bl.u) / Math.max(0.5, Math.min(t.tl.u, t.tr.u, t.bl.u));
          if (uSpread > 1.7) continue;
          const estN = ((dTop + dLeft) * 0.5) / avgU + 7;
          if (estN < 18 || estN > 190) continue;
          const score = (t.tl.count + t.tr.count + t.bl.count) * ratio * (1 - Math.abs(dot));
          triplets.push({ ...t, avgU, dTop, dLeft, estN, score, ids: [i, j, k] });
        }
      }
    }
    triplets.sort((a, b) => b.score - a.score);
    // Pick up to 2 non-overlapping triplets (for Dual-QR Cards!)
    const picked = [];
    const used = new Set();
    for (const tr of triplets) {
      if (tr.ids.some(id => used.has(id))) continue;
      picked.push(tr);
      tr.ids.forEach(id => used.add(id));
      if (picked.length === 2) break;
    }
    picked.sort((a, b) => a.tl.x - b.tl.x);
    return picked;
  }

  function refineBottomRightAlignment(bin, sw, sh, scale, estBrX, estBrY, avgU) {
    // Search near expected bottom-right 5x5 alignment center for a 1:1:1 dark-light-dark bullseye
    const cx0 = Math.round(estBrX * scale);
    const cy0 = Math.round(estBrY * scale);
    const u = Math.max(1.5, avgU * scale);
    const rad = Math.max(6, Math.round(u * 4.5));
    let bestScore = -1, bestX = estBrX, bestY = estBrY;
    for (let y = Math.max(2, cy0 - rad); y <= Math.min(sh - 3, cy0 + rad); y++) {
      for (let x = Math.max(2, cx0 - rad); x <= Math.min(sw - 3, cx0 + rad); x++) {
        if (bin[y * sw + x] !== 1) continue;
        // Check 5x5 alignment signature: center dark, ring 1u light, ring 2u dark
        const r1 = Math.max(1, Math.round(u));
        const r2 = Math.max(2, Math.round(u * 2));
        if (x - r2 < 0 || x + r2 >= sw || y - r2 < 0 || y + r2 >= sh) continue;
        let sc = 0;
        if (bin[y * sw + (x - r1)] === 0) sc++;
        if (bin[y * sw + (x + r1)] === 0) sc++;
        if (bin[(y - r1) * sw + x] === 0) sc++;
        if (bin[(y + r1) * sw + x] === 0) sc++;
        if (bin[y * sw + (x - r2)] === 1) sc++;
        if (bin[y * sw + (x + r2)] === 1) sc++;
        if (bin[(y - r2) * sw + x] === 1) sc++;
        if (bin[(y + r2) * sw + x] === 1) sc++;
        if (sc >= 7) {
          const distPen = Math.hypot(x - cx0, y - cy0) * 0.05;
          if (sc - distPen > bestScore) {
            bestScore = sc - distPen;
            bestX = x / scale;
            bestY = y / scale;
          }
        }
      }
    }
    return bestScore >= 6.5 ? { x: bestX, y: bestY, found: true } : { x: estBrX, y: estBrY, found: false };
  }

  function rectifyTripletToPanel(srcData, srcW, srcH, triplet, bin, sw, sh, scale) {
    const version = clamp(Math.round((triplet.estN - 21) / 4) + 1, 1, 40);
    const n = 21 + 4 * (version - 1);
    const side = clamp(Math.round(n * 8), 420, 1400);
    const extH = Math.round(side * 1.28);

    // Finder centers in module coordinates: TL=(3.5, 3.5), TR=(n-3.5, 3.5), BL=(3.5, n-3.5)
    const modToPx = side / n;
    const dstTL = [3.5 * modToPx, 3.5 * modToPx];
    const dstTR = [(n - 3.5) * modToPx, 3.5 * modToPx];
    const dstBL = [3.5 * modToPx, (n - 3.5) * modToPx];

    // Expected 4th point: bottom-right alignment center at (n-6.5, n-6.5) if V2+, else parallelogram BR
    const vx = (triplet.tr.x - triplet.tl.x) / (n - 7);
    const vy = (triplet.tr.y - triplet.tl.y) / (n - 7);
    const ux = (triplet.bl.x - triplet.tl.x) / (n - 7);
    const uy = (triplet.bl.y - triplet.tl.y) / (n - 7);

    let src4, dst4;
    if (version >= 2) {
      const estAlignX = triplet.tl.x + (n - 10) * vx + (n - 10) * ux;
      const estAlignY = triplet.tl.y + (n - 10) * vy + (n - 10) * uy;
      const ref = refineBottomRightAlignment(bin, sw, sh, scale, estAlignX, estAlignY, triplet.avgU);
      src4 = [ref.x, ref.y];
      dst4 = [(n - 6.5) * modToPx, (n - 6.5) * modToPx];
    } else {
      src4 = [triplet.tr.x + triplet.bl.x - triplet.tl.x, triplet.tr.y + triplet.bl.y - triplet.tl.y];
      dst4 = [(n - 3.5) * modToPx, (n - 3.5) * modToPx];
    }

    const H = solveHomography(
      [[triplet.tl.x, triplet.tl.y], [triplet.tr.x, triplet.tr.y], src4, [triplet.bl.x, triplet.bl.y]],
      [dstTL, dstTR, dst4, dstBL]
    );
    if (!H) return null;

    const warped = warpPerspectiveToCanvas(srcData, srcW, srcH, H, side, extH);
    const qrRect = { x: 0, y: 0, w: side, h: side, hasCalBar: true };
    const qrSub = warped.ctx.getImageData(0, 0, side, side);
    return { ctx: warped.ctx, w: side, h: extH, qrSub, qrRect, estN: n };
  }

  function findBoundingBox(imageData) {
    const { data, width: w, height: h } = imageData;
    const cPts = [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]];
    const bgMins = cPts.map(([cx, cy]) => {
      const p = (clamp(cy, 0, h - 1) * w + clamp(cx, 0, w - 1)) * 4;
      return Math.min(data[p], data[p + 1], data[p + 2]);
    });
    const bgThresh = Math.max(120, medianOf(bgMins) - 28);
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        if (Math.min(data[p], data[p + 1], data[p + 2]) < bgThresh) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  function decodeSinglePanelFromCtx(ctx, fullW, fullH, regX, regW, outputMime) {
    const sliceData = ctx.getImageData(regX, 0, regW, fullH);
    const alignedLocal = cropAlignedQr(sliceData);
    const aligned = alignedLocal
      ? { x: regX + alignedLocal.x, y: alignedLocal.y, w: alignedLocal.w, h: alignedLocal.h, hasCalBar: alignedLocal.hasCalBar }
      : null;

    const attempts = [];
    if (aligned) {
      const sub = ctx.getImageData(aligned.x, aligned.y, aligned.w, aligned.h);
      if (aligned.hasCalBar) {
        attempts.push({ name: 'Calibrated Bar (CIELAB)', img: sub, wb: false, qrRect: aligned, useCal: true });
      }
      attempts.push({ name: 'Direct Aligned (CIELAB)', img: sub, wb: false, qrRect: aligned, useCal: false });
      attempts.push({ name: 'White-Balanced (CIELAB)', img: sub, wb: true, qrRect: aligned, useCal: false });
    }
    attempts.push({ name: 'Full Frame (CIELAB)', img: sliceData, wb: true, qrRect: null, useCal: false });

    let bestScore = -1e9;
    let best = null;

    for (const att of attempts) {
      const estN = estimateGridSizeFromFinder(att.img);
      const candidateNs = [];
      if (estN) {
        candidateNs.push(estN);
        if (estN - 4 >= 21) candidateNs.push(estN - 4);
        if (estN + 4 <= 177) candidateNs.push(estN + 4);
      } else {
        for (let v = 10; v <= 40; v += 2) candidateNs.push(21 + 4 * (v - 1));
      }

      for (const n of candidateNs) {
        // Fast path: 16-color OS/OQ or CQR1| on CMYK-16 first; if 0 layers decoded, try 8/4/2 & Legacy palettes
        for (let pIdx = 0; pIdx < CQR_PALETTES.length; pIdx++) {
          const palSpec = CQR_PALETTES[pIdx];
          if (att.useCal && palSpec.name.startsWith('Legacy')) continue;
          const measuredPal = att.useCal ? sampleCalibrationBar(ctx, fullW, fullH, att.qrRect, n, palSpec.mode) : null;
          if (att.useCal && !measuredPal) continue;

          const { indices, meanErr, finderScore } = sampleAndClassify(att.img, n, att.wb, measuredPal, palSpec.pal);
          if (finderScore < 0.68 && best) continue;

          const tileBlobs = new Array(16).fill(null);
          const streamChunks = {};
          const rawLayerTexts = [];
          let isStreamMode = false;
          let expectedTotalChunks = 4;
          const layerResults = [];
          let decodedLayers = 0;
          let recoveredTiles = 0;
          let detectedLayout = 'Full Stream';
          let detectedMime = outputMime;

          for (let l = 0; l < palSpec.layers.length; l++) {
            const meta = palSpec.layers[l];
            const mat = new Uint8Array(n * n);
            for (let i = 0; i < n * n; i++) mat[i] = (indices[i] >> meta.bit) & 1;
            const dec = decodeBinaryMatrixRaw(mat, n);
            const streamParsed = (palSpec.mode === 16 && dec.ok) ? unpackStreamLayer(dec.bytes) : null;
            if (streamParsed) {
              isStreamMode = true;
              decodedLayers++;
              detectedMime = streamParsed.mime;
              expectedTotalChunks = streamParsed.totalChunks;
              streamChunks[streamParsed.chunkIdx] = streamParsed.bytes;
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: 4, bytes: dec.bytes.length, chunkIdx: streamParsed.chunkIdx });
              continue;
            }
            const tileParsed = (palSpec.mode === 16 && dec.ok) ? unpackLayerBinary(dec.bytes) : null;
            if (tileParsed) {
              decodedLayers++;
              detectedLayout = tileParsed.layout;
              detectedMime = tileParsed.mime;
              for (const t of tileParsed.tiles) {
                if (!tileBlobs[t.index]) {
                  tileBlobs[t.index] = t.blob;
                  recoveredTiles++;
                }
              }
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: tileParsed.tiles.length, bytes: dec.bytes.length });
              continue;
            }
            if (dec.ok && dec.text) {
              decodedLayers++;
              rawLayerTexts.push(dec.text);
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: 1, bytes: dec.bytes.length });
            } else {
              rawLayerTexts.push('');
              layerResults.push({ name: meta.name, hex: meta.hex, ok: false, tileCount: 0, bytes: 0 });
            }
          }

          const allCqrEntries = (!isStreamMode && recoveredTiles === 0 && rawLayerTexts.some(Boolean))
            ? unpackAllCqrEntries(rawLayerTexts)
            : [];
          const urlEntries = allCqrEntries.filter(e => !!e.uri);
          const isUrlMode = allCqrEntries.length > 0;
          const totalL = palSpec.layers.length;
          const effectiveUnits = isStreamMode ? (decodedLayers * 4) : (isUrlMode ? allCqrEntries.length : recoveredTiles);
          const score = (decodedLayers / totalL) * 120 + effectiveUnits * 5 + finderScore * 15 - meanErr * 0.4;

          if (score > bestScore && (effectiveUnits > 0 || !best)) {
            bestScore = score;
            best = {
              method: att.name + ' • ' + palSpec.name,
              gridSize: n,
              version: Math.floor((n - 21) / 4) + 1,
              decodedLayers,
              totalLayers: totalL,
              recoveredTiles: effectiveUnits,
              isStreamMode,
              isUrlMode,
              allCqrEntries,
              urlEntries,
              expectedTotalChunks,
              streamChunks,
              layout: isStreamMode ? 'Full Stream' : (isUrlMode ? autoGridForCount(urlEntries.length || allCqrEntries.length) : detectedLayout),
              mime: detectedMime,
              meanErr,
              tileBlobs,
              layerResults,
              aligned,
            };
          }

          if (decodedLayers === totalL && effectiveUnits > 0 && meanErr < 15) break;
        }
        if (best && best.decodedLayers === best.totalLayers && best.recoveredTiles > 0 && best.meanErr < 15) break;
      }
      if (best && best.decodedLayers === best.totalLayers && best.recoveredTiles > 0 && best.meanErr < 15) break;
    }
    return best;
  }

  function decodePreRectifiedPanel(panel, outputMime) {
    const attempts = [
      { name: 'Camera + AlignMesh + Cal Bar (CIELAB)',      img: panel.qrSub, wb: false, qrRect: panel.qrRect, useCal: true,  lW: 1.0,  align: true },
      { name: 'Camera + AlignMesh + Cal Bar (Shadow-Safe)', img: panel.qrSub, wb: false, qrRect: panel.qrRect, useCal: true,  lW: 0.45, align: true },
      { name: 'Camera + Cal Bar (CIELAB)',                  img: panel.qrSub, wb: false, qrRect: panel.qrRect, useCal: true,  lW: 1.0,  align: false },
      { name: 'Camera + AlignMesh WB (Shadow-Safe)',        img: panel.qrSub, wb: true,  qrRect: panel.qrRect, useCal: false, lW: 0.45, align: true },
    ];
    const candidateNs = [panel.estN];
    if (panel.estN - 4 >= 21) candidateNs.push(panel.estN - 4);
    if (panel.estN + 4 <= 177) candidateNs.push(panel.estN + 4);

    let bestScore = -1e9;
    let best = null;

    for (const att of attempts) {
      for (const n of candidateNs) {
        for (let pIdx = 0; pIdx < CQR_PALETTES.length; pIdx++) {
          const palSpec = CQR_PALETTES[pIdx];
          if (att.useCal && palSpec.name.startsWith('Legacy')) continue;
          const measuredPal = att.useCal ? sampleCalibrationBar(panel.ctx, panel.w, panel.h, att.qrRect, n, palSpec.mode) : null;
          if (att.useCal && !measuredPal) continue;

          const { indices, meanErr, finderScore } = sampleAndClassify(att.img, n, att.wb, measuredPal, palSpec.pal, att.lW, att.align);
          if (finderScore < 0.65 && best) continue;

          const tileBlobs = new Array(16).fill(null);
          const streamChunks = {};
          const rawLayerTexts = [];
          let isStreamMode = false;
          let expectedTotalChunks = 4;
          const layerResults = [];
          let decodedLayers = 0;
          let recoveredTiles = 0;
          let detectedLayout = 'Full Stream';
          let detectedMime = outputMime;

          for (let l = 0; l < palSpec.layers.length; l++) {
            const meta = palSpec.layers[l];
            const mat = new Uint8Array(n * n);
            for (let i = 0; i < n * n; i++) mat[i] = (indices[i] >> meta.bit) & 1;
            const dec = decodeBinaryMatrixRaw(mat, n);
            const streamParsed = (palSpec.mode === 16 && dec.ok) ? unpackStreamLayer(dec.bytes) : null;
            if (streamParsed) {
              isStreamMode = true;
              decodedLayers++;
              detectedMime = streamParsed.mime;
              expectedTotalChunks = streamParsed.totalChunks;
              streamChunks[streamParsed.chunkIdx] = streamParsed.bytes;
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: 4, bytes: dec.bytes.length, chunkIdx: streamParsed.chunkIdx });
              continue;
            }
            const tileParsed = (palSpec.mode === 16 && dec.ok) ? unpackLayerBinary(dec.bytes) : null;
            if (tileParsed) {
              decodedLayers++;
              detectedLayout = tileParsed.layout;
              detectedMime = tileParsed.mime;
              for (const t of tileParsed.tiles) {
                if (!tileBlobs[t.index]) { tileBlobs[t.index] = t.blob; recoveredTiles++; }
              }
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: tileParsed.tiles.length, bytes: dec.bytes.length });
              continue;
            }
            if (dec.ok && dec.text) {
              decodedLayers++;
              rawLayerTexts.push(dec.text);
              layerResults.push({ name: meta.name, hex: meta.hex, ok: true, tileCount: 1, bytes: dec.bytes.length });
            } else {
              rawLayerTexts.push('');
              layerResults.push({ name: meta.name, hex: meta.hex, ok: false, tileCount: 0, bytes: 0 });
            }
          }

          const allCqrEntries = (!isStreamMode && recoveredTiles === 0 && rawLayerTexts.some(Boolean))
            ? unpackAllCqrEntries(rawLayerTexts)
            : [];
          const urlEntries = allCqrEntries.filter(e => !!e.uri);
          const isUrlMode = allCqrEntries.length > 0;
          const totalL = palSpec.layers.length;
          const effectiveUnits = isStreamMode ? (decodedLayers * 4) : (isUrlMode ? allCqrEntries.length : recoveredTiles);
          const score = (decodedLayers / totalL) * 120 + effectiveUnits * 5 + finderScore * 15 - meanErr * 0.4;

          if (score > bestScore && (effectiveUnits > 0 || !best)) {
            bestScore = score;
            best = {
              method: att.name + ' • ' + palSpec.name,
              gridSize: n,
              version: Math.floor((n - 21) / 4) + 1,
              decodedLayers,
              totalLayers: totalL,
              recoveredTiles: effectiveUnits,
              isStreamMode,
              isUrlMode,
              allCqrEntries,
              urlEntries,
              expectedTotalChunks,
              streamChunks,
              layout: isStreamMode ? 'Full Stream' : (isUrlMode ? autoGridForCount(urlEntries.length || allCqrEntries.length) : detectedLayout),
              mime: detectedMime,
              meanErr,
              tileBlobs,
              layerResults,
            };
          }
          if (decodedLayers === totalL && effectiveUnits > 0 && meanErr < 18) break;
        }
        if (best && best.decodedLayers === best.totalLayers && best.recoveredTiles > 0 && best.meanErr < 18) break;
      }
      if (best && best.decodedLayers === best.totalLayers && best.recoveredTiles > 0 && best.meanErr < 18) break;
    }
    return best;
  }

  async function decodeStackedColorQr(imgEl, outputMime) {
    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(imgEl, 0, 0);
    const fullData = ctx.getImageData(0, 0, w, h);
    const bbox = findBoundingBox(fullData);

    // 1) Fast path for clean digital Dual-QR Cards (2 side-by-side panels)
    if (bbox && (bbox.w / Math.max(1, bbox.h)) >= 1.55) {
      const midX = Math.floor(bbox.x + bbox.w / 2);
      const leftBest = decodeSinglePanelFromCtx(ctx, w, h, 0, midX, outputMime);
      const rightBest = decodeSinglePanelFromCtx(ctx, w, h, midX, w - midX, outputMime);
      const allChunks = new Array(8).fill(null);
      const allLayers = [];
      let totalDecoded = 0;
      let mime = outputMime;
      if (leftBest && leftBest.isStreamMode) {
        mime = leftBest.mime;
        Object.keys(leftBest.streamChunks).forEach(k => { allChunks[parseInt(k, 10)] = leftBest.streamChunks[k]; });
        totalDecoded += leftBest.decodedLayers;
        leftBest.layerResults.forEach(lr => allLayers.push({ ...lr, name: 'QR A • ' + lr.name }));
      }
      if (rightBest && rightBest.isStreamMode) {
        mime = rightBest.mime;
        Object.keys(rightBest.streamChunks).forEach(k => { allChunks[parseInt(k, 10)] = rightBest.streamChunks[k]; });
        totalDecoded += rightBest.decodedLayers;
        rightBest.layerResults.forEach(lr => allLayers.push({ ...lr, name: 'QR B • ' + lr.name }));
      }
      if (allChunks.every(Boolean)) {
        const totalLen = allChunks.reduce((s, c) => s + c.length, 0);
        const fullBytes = new Uint8Array(totalLen);
        let off = 0;
        for (let i = 0; i < 8; i++) { fullBytes.set(allChunks[i], off); off += allChunks[i].length; }
        const blob = new Blob([fullBytes], { type: mime });
        const u = URL.createObjectURL(blob);
        let imgW = 0, imgH = 0;
        try {
          const decImg = await loadImageFromSrc(u);
          imgW = decImg.naturalWidth || decImg.width;
          imgH = decImg.naturalHeight || decImg.height;
        } finally { URL.revokeObjectURL(u); }
        const avgErr = ((leftBest ? leftBest.meanErr : 0) + (rightBest ? rightBest.meanErr : 0)) * 0.5;
        return {
          method: (leftBest ? leftBest.method : 'Calibrated Bar (CIELAB)'),
          gridSize: leftBest ? leftBest.gridSize : 0,
          version: leftBest ? leftBest.version : 0,
          panelCount: 2, decodedLayers: totalDecoded, totalLayers: 8, recoveredTiles: 16,
          isStreamMode: true, layout: 'Dual-QR Full Stream', mime, meanErr: avgErr,
          tileBlobs: new Array(16).fill(null), layerResults: allLayers,
          imageBlob: blob, imageCanvas: null, width: imgW, height: imgH,
        };
      }
    }

    // 2) Fast path for clean digital Single-QR
    let best = decodeSinglePanelFromCtx(ctx, w, h, 0, w, outputMime);

    let rectifiedCanvas = null;
    // 3) Phone-Camera Perspective Rectifier fallback (handles 3000x4000 rotated/tilted/shadowed photos!)
    if (!best || best.recoveredTiles === 0) {
      const det = detectFinderCenters(imgEl);
      const triplets = findBestFinderTriplets(det.finders);
      if (triplets.length >= 1) {
        const panels = triplets
          .map(tr => rectifyTripletToPanel(fullData, w, h, tr, det.bin, det.sw, det.sh, det.scale))
          .filter(Boolean);
        if (panels.length >= 1) rectifiedCanvas = panels[0].ctx.canvas;
        if (panels.length === 2) {
          const leftP = decodePreRectifiedPanel(panels[0], outputMime);
          const rightP = decodePreRectifiedPanel(panels[1], outputMime);
          const allChunks = new Array(8).fill(null);
          const allLayers = [];
          let totalDecoded = 0;
          let mime = outputMime;
          if (leftP && leftP.isStreamMode) {
            mime = leftP.mime;
            Object.keys(leftP.streamChunks).forEach(k => { allChunks[parseInt(k, 10)] = leftP.streamChunks[k]; });
            totalDecoded += leftP.decodedLayers;
            leftP.layerResults.forEach(lr => allLayers.push({ ...lr, name: 'QR A • ' + lr.name }));
          }
          if (rightP && rightP.isStreamMode) {
            mime = rightP.mime;
            Object.keys(rightP.streamChunks).forEach(k => { allChunks[parseInt(k, 10)] = rightP.streamChunks[k]; });
            totalDecoded += rightP.decodedLayers;
            rightP.layerResults.forEach(lr => allLayers.push({ ...lr, name: 'QR B • ' + lr.name }));
          }
          if (allChunks.every(Boolean)) {
            const totalLen = allChunks.reduce((s, c) => s + c.length, 0);
            const fullBytes = new Uint8Array(totalLen);
            let off = 0;
            for (let i = 0; i < 8; i++) { fullBytes.set(allChunks[i], off); off += allChunks[i].length; }
            const blob = new Blob([fullBytes], { type: mime });
            const u = URL.createObjectURL(blob);
            let imgW = 0, imgH = 0;
            try {
              const decImg = await loadImageFromSrc(u);
              imgW = decImg.naturalWidth || decImg.width;
              imgH = decImg.naturalHeight || decImg.height;
            } finally { URL.revokeObjectURL(u); }
            return {
              method: leftP.method, gridSize: leftP.gridSize, version: leftP.version,
              panelCount: 2, decodedLayers: totalDecoded, totalLayers: 8, recoveredTiles: 16,
              isStreamMode: true, layout: 'Dual-QR Full Stream', mime,
              meanErr: (leftP.meanErr + rightP.meanErr) * 0.5,
              tileBlobs: new Array(16).fill(null), layerResults: allLayers,
              imageBlob: blob, imageCanvas: null, width: imgW, height: imgH,
            };
          }
          if (leftP && leftP.recoveredTiles > 0) best = leftP;
          else if (rightP && rightP.recoveredTiles > 0) best = rightP;
        } else if (panels.length === 1) {
          const pBest = decodePreRectifiedPanel(panels[0], outputMime);
          if (pBest && (pBest.recoveredTiles > 0 || !best)) best = pBest;
        }
      }
    }

    if (!best || best.recoveredTiles === 0) {
      // Never dead-end with a bare error: return the best rectified QR preview + layer diagnostics!
      const previewCanvas = rectifiedCanvas || canvas;
      const previewBlob = await canvasToBlob(previewCanvas, 'image/png', 0.92);
      return {
        method: best ? best.method : 'Camera Capture',
        gridSize: best ? best.gridSize : 0,
        version: best ? best.version : 0,
        panelCount: 1,
        decodedLayers: best ? best.decodedLayers : 0,
        totalLayers: best ? (best.totalLayers || 4) : 4,
        recoveredTiles: 0,
        isPartialFallback: true,
        isStreamMode: false,
        isUrlMode: false,
        layout: 'Unrecovered',
        mime: outputMime,
        meanErr: best ? best.meanErr : 99,
        tileBlobs: new Array(16).fill(null),
        layerResults: best ? best.layerResults : LAYER_META_16.map(m => ({ name: m.name, hex: m.hex, ok: false, tileCount: 0, bytes: 0 })),
        imageBlob: previewBlob,
        imageCanvas: previewCanvas,
        width: previewCanvas.width,
        height: previewCanvas.height,
      };
    }

    if (best.isStreamMode) {
      const chunks = [];
      for (let i = 0; i < 4; i++) {
        if (!best.streamChunks[i]) throw new Error('Incomplete single-QR stream (' + best.decodedLayers + '/4 layers decoded).');
        chunks.push(best.streamChunks[i]);
      }
      const totalLen = chunks.reduce((s, c) => s + c.length, 0);
      const fullBytes = new Uint8Array(totalLen);
      let off = 0;
      for (let i = 0; i < 4; i++) { fullBytes.set(chunks[i], off); off += chunks[i].length; }
      const blob = new Blob([fullBytes], { type: best.mime });
      const u = URL.createObjectURL(blob);
      let imgW = 0, imgH = 0;
      try {
        const decImg = await loadImageFromSrc(u);
        imgW = decImg.naturalWidth || decImg.width;
        imgH = decImg.naturalHeight || decImg.height;
      } finally {
        URL.revokeObjectURL(u);
      }
      return {
        ...best,
        panelCount: 1,
        totalLayers: 4,
        imageBlob: blob,
        imageCanvas: null,
        width: imgW,
        height: imgH,
      };
    }

    if (best.isUrlMode) {
      if (best.urlEntries && best.urlEntries.length > 0) {
        try {
          const stitchedUrl = await stitchUrlEntriesToImage(best.urlEntries, 'auto', outputMime);
          return {
            ...best,
            panelCount: 1,
            isTextOnly: false,
            layout: stitchedUrl.layout,
            imageBlob: stitchedUrl.blob,
            imageCanvas: stitchedUrl.canvas,
            width: stitchedUrl.width,
            height: stitchedUrl.height,
          };
        } catch (_) {
          // URLs are web links / text rather than image files — return decoded text entries cleanly!
        }
      }
      return {
        ...best,
        panelCount: 1,
        isTextOnly: true,
        layout: 'Text / Links',
        imageBlob: null,
        imageCanvas: null,
        width: 0,
        height: 0,
      };
    }

    const stitched = await stitchTilesToImage(best.tileBlobs, best.layout, outputMime);
    return {
      ...best,
      panelCount: 1,
      totalLayers: 4,
      imageBlob: stitched.blob,
      imageCanvas: stitched.canvas,
      width: stitched.width,
      height: stitched.height,
    };
  }

  // ---- CDN LOADER FOR QRCODE-GENERATOR & JSQR ----
  function loadScriptWithFallback(urls, checkFn) {
    if (checkFn()) return Promise.resolve(true);
    let idx = 0;
    return new Promise(resolve => {
      function next() {
        if (idx >= urls.length) { resolve(false); return; }
        const s = document.createElement('script');
        s.src = urls[idx++];
        s.async = true;
        s.onload = () => checkFn() ? resolve(true) : next();
        s.onerror = next;
        document.head.appendChild(s);
      }
      next();
    });
  }

  function loadLibraries() {
    const pEnc = loadScriptWithFallback([
      'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
      'https://unpkg.com/qrcode-generator@1.4.4/qrcode.js',
      'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
    ], () => typeof global.qrcode === 'function');
    const pDec = loadScriptWithFallback([
      'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js',
      'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js',
      'https://cdnjs.cloudflare.com/ajax/libs/jsQR/1.4.0/jsQR.min.js',
    ], () => typeof global.jsQR === 'function');
    return Promise.all([pEnc, pDec]).then(([encOk, decOk]) => {
      if (encOk) patchRawBytes();
      return { encOk, decOk };
    });
  }

  global.OfflineQRImage = {
    PALETTE_16,
    PALETTE_16_NAMES,
    LAYER_META_16,
    PRESETS,
    LAYOUTS,
    rgbToHex,
    detectWebP,
    loadLibraries,
    loadImageFromFile,
    loadImageFromSrc,
    blobToDataUrl,
    blobToBytes,
    Zip,
    encodeFit1Bit,
    splitCanvasInto16,
    encodeStackedColorQr,
    decodeStackedColorQr,
    stitchUrlEntriesToImage,
  };
})(window);
