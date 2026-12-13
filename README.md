<div align="center">

# Offline QR to Image — 1-Bit WebP to Single 16-Color QR Encoder & Decoder

**Turn any photo into a 1-bit WebP, split it into 16 tiles, stack all 16 tiles into a SINGLE print-safe 16-color QR code — and upload that colored QR code back to reconstruct the full image 100% offline in your browser.**

[![Try It Live](https://img.shields.io/badge/Try_It_Live-Open_Web_App-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](https://leo24pm.github.io/offline-qr-to-image/)
[![1 Stacked Color QR](https://img.shields.io/badge/Output-1_Stacked_16--Color_QR-8a63ff?style=for-the-badge)](#how-it-works)
[![100% Offline](https://img.shields.io/badge/Privacy-100%25_Client--Side-16a34a?style=for-the-badge)](#key-features)
[![License: MIT](https://img.shields.io/badge/License-MIT-00c8ff?style=for-the-badge)](LICENSE)

**[Launch Live Demo -> https://leo24pm.github.io/offline-qr-to-image/](https://leo24pm.github.io/offline-qr-to-image/)**

![Offline QR to Image Preview](og-image.png)

</div>

---

## Overview

**Offline QR to Image** merges the ultra-compact 1-bit WebP + 16-tile splitting pipeline of **[1bit-webp-multi-qr](https://github.com/leo24pm/1bit-webp-multi-qr)** with the print-safe 16-color multiplexing engine of **[16-color-qr-code](https://github.com/leo24pm/16-color-qr-code)** into one unified, zero-backend browser tool.

Instead of scanning 16 separate black-and-white QR codes, all 16 compressed image tiles are binary-packed across **4 physical QR layers** and stacked into **one single 16-color QR code** with an embedded **16-swatch CMYK auto-calibration bar**.

---

## How It Works

### Tab 1: Image -> Colored QR
1. **1-Bit WebP Compression:** Converts any uploaded, dropped, or pasted (`Ctrl+V`) image (up to `4096 px`) into crisp 1-bit monochrome using **Otsu Auto-Text**, **Threshold**, **Atkinson**, **Bayer 4×4**, or **Floyd-Steinberg** dithering with automatic byte-budget fitting.
2. **16-Tile Splitting & Binary Packing:** Splits the 1-bit image into **16 tiles** (`4×4`, `2×8`, `8×2`, `1×16`, or `16×1`) and interleaves them across **4 binary QR layers** (`4 tiles/layer`) using a compact `OQ` binary header (only `16 B` overhead per layer — saving `33%` vs Base64).
3. **1 Stacked 16-Color CMYK QR Code:** Multiplexes all 4 QR layers into a **print-safe, Gray-coded CMYK 16-color palette** (`<= 220%` total ink coverage, `0000 = Paper White` to `1111 = Pure Black`) with Pure Black-on-White structural patterns and a **16-swatch Auto-Calibration Bar** below the QR code. Default download exports the single stacked PNG (`offline_16color_qr.png`).

### Tab 2: Colored QR -> Image
1. **Auto-Calibration & CIELAB ΔE Decoding:** Detects the QR square and bottom 16-swatch calibration bar (adapting to weak/faded printer ink, warm paper, and lighting shifts) and classifies every module in perceptual **CIELAB** space.
2. **4-Layer Binary Recovery & Stitching:** Decodes all 4 physical QR layers via `jsQR` raw `binaryData`, unpacks all 16 embedded WebP/PNG tiles along with the embedded grid layout, and stitches them back into the reconstructed full image automatically.

---

## Print & Capacity Presets

| Preset | Error Correction | Target / Tile | Total Packed Image | Best For |
| :--- | :---: | :---: | :---: | :--- |
| **Balanced Print-Safe (Default)** | Level `M` (`15%`) | `~360 B` | `~5.8 KB` | Everyday printing & screen sharing |
| **Bad Printer / Max EC** | Level `H` (`30%`) | `~280 B` | `~4.5 KB` | Weak/faded inkjet printers & phone photos |
| **High Detail Digital** | Level `L` (`7%`) | `~660 B` | `~10.5 KB` | Maximum sharpness for digital transfer |

---

## Key Features

- **Single-Image Output (Default):** One click downloads the stacked 16-color QR PNG (`offline_16color_qr.png`), plus built-in **Verify in Decoder ->** for instant round-trip testing.
- **Weak-Printer Resilience:** Uses a Gray-coded CMYK-safe 16-color palette (all 8 closest color pairs differ by only 1 bit) + 16-swatch Auto-Calibration Bar + CIELAB ΔE classification.
- **Self-Describing Binary Format:** Grid layout (`4×4`, `2×8`, etc.) and image format (`webp`/`png`) are stored inside every layer's header — no manual configuration needed when decoding.
- **Optional 16-Tile Inspector & ZIP Export:** Expand the drawer to inspect all 16 split tiles, download `16_parts.zip`, or view the 16-color CMYK bit map.
- **100% Client-Side & Private:** Runs entirely in your browser with zero server uploads.

---

## Run Locally

Use the hosted version directly at **https://leo24pm.github.io/offline-qr-to-image/**, or run locally:

```bash
git clone https://github.com/leo24pm/offline-qr-to-image.git
cd offline-qr-to-image
python -m http.server 8080
```

---

## Built From (Related Projects)

- **[1-Bit WebP Multi-QR](https://github.com/leo24pm/1bit-webp-multi-qr)** — 1-bit WebP compressor, 16-tile splitter, and multi-QR generator ([Live Demo](https://leo24pm.github.io/1bit-webp-multi-qr/)).
- **[16-Color QR Code](https://github.com/leo24pm/16-color-qr-code)** — Print-safe 16-color multi-link QR generator & CIELAB scanner ([Live Demo](https://leo24pm.github.io/16-color-qr-code/)).
- **[Particle Galaxy to 2.5D](https://github.com/leo24pm/particle-galaxy-to-2.5D)** — Turn any photo into a 1.2-million-star interactive 2.5D/3D galaxy ([Live Demo](https://leo24pm.github.io/particle-galaxy-to-2.5D/)).

## License

Released under the [MIT License](LICENSE).
