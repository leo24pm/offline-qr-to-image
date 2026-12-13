<div align="center">

# Offline QR to Image — Convert Any Photo into a 16-Color QR Code & Decode Offline

**Store an entire photo or screenshot inside 1 single print-safe 16-color QR code (up to `11,760 B`) with zero internet, zero cloud hosting, and zero servers — then decode it pixel-for-pixel back into an image in your browser.**

[![Try It Live](https://img.shields.io/badge/Try_It_Live-Open_Web_App-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](https://leo24pm.github.io/offline-qr-to-image/)
[![Capacity: 11,760 B](https://img.shields.io/badge/Capacity-Up_to_11%2C760_B-8a63ff?style=for-the-badge)](#capacity--print-presets)
[![Print-Safe CMYK](https://img.shields.io/badge/Print--Safe-16--Color_CMYK_+_Cal_Bar-ec4899?style=for-the-badge)](#how-it-works)
[![100% Offline & Private](https://img.shields.io/badge/Privacy-100%25_Client--Side-16a34a?style=for-the-badge)](#key-features)
[![License: MIT](https://img.shields.io/badge/License-MIT-00c8ff?style=for-the-badge)](LICENSE)

**[Launch Live Web App -> https://leo24pm.github.io/offline-qr-to-image/](https://leo24pm.github.io/offline-qr-to-image/)**

![Offline QR to Image Preview](og-image.png)

</div>

---

## Why Offline QR to Image?

Normal "image QR codes" don't actually store an image — they store a link to a cloud server that breaks offline or expires. **Offline QR to Image** embeds the **actual compressed image bytes** directly inside a **print-safe 16-color QR code**, so the image lives on paper or screen forever and decodes back cleanly with **no Wi-Fi, no Bluetooth, and no backend**.

Built by unifying the 1-bit WebP compression engine of **[1-Bit WebP Multi-QR](https://github.com/leo24pm/1bit-webp-multi-qr)** with the print-safe CMYK 16-color multiplexing engine of **[16-Color QR Code](https://github.com/leo24pm/16-color-qr-code)**.

---

## How It Works

### Tab 1: Image -> Colored QR
1. **1-Bit WebP Compression (Metadata-Stripped):** Converts any uploaded, dropped, or clipboard-pasted (`Ctrl+V`) photo or screenshot (up to `4096 px`) into crisp 1-bit monochrome using **Otsu Auto-Text** (default threshold `137`, contrast `0.20`, with direct numeric input and `←`/`→` ±1 steppers), **Threshold**, **Atkinson**, **Bayer 4×4**, or **Floyd-Steinberg** dithering. Strips bloated browser `ICCP` color profiles to reclaim ~7 KB of pure image detail.
2. **Full-Stream Binary Packing:** Packs the exact 1-bit WebP stream across **4 CMYK layers** (`11,760 B` — 99.8% of the ISO V40-L ceiling) with only `6 B` header overhead per layer — zero tile seams, zero Base64 bloat, and **100% pixel-for-pixel identical reconstruction**.
3. **Print-Safe 16-Color CMYK + Auto-Calibration Bar:** Uses a **Gray-coded CMYK-safe 16-color palette** (`<= 220%` total ink coverage, where all 8 closest color pairs differ by only 1 bit) with Pure Black-on-White structural patterns and an embedded **16-swatch Auto-Calibration Bar** below each QR panel.

### Tab 2: Colored QR -> Image
1. **Auto-Calibration & CIELAB ΔE Classification:** Measures the actual printed ink swatches from the calibration bar (adapting to faded ink, warm paper, and lighting shifts) and classifies every module in perceptual **CIELAB** space.
2. **Universal Color QR Decoder:** Automatically decodes:
   - **14,976 B Dual-Stack 16-Color QR Cards** (8 layers) -> full reconstructed image
   - **11,740 B Single 16-Color QRs** (4 layers) -> full reconstructed image
   - **2, 4, 8, and 16-Color QRs from [16-Color QR Code](https://leo24pm.github.io/16-color-qr-code/)** -> stitches **1–16 image Data-URIs/URLs** into 1 single image (with live grid layout switcher) or lists decoded web/text links cleanly.

---

## Capacity & Print Presets

| Preset | Budget | Error Correction | Output PNG | Best For |
| :--- | :---: | :---: | :--- | :--- |
| **Max Capacity Single QR (Default)** | `11,760 B` | Level `L` (`7%`) | 1 Single 16-Color QR PNG | Maximum sharpness & full ISO V40-L capacity |
| **Balanced Print & Screen** | `9,280 B` | Level `M` (`15%`) | 1 Single 16-Color QR PNG | Everyday printing & screen sharing |
| **Bad Printer / Max EC** | `5,050 B` | Level `H` (`30%`) | 1 Single 16-Color QR PNG | Weak/faded inkjet printers |
| **Phone Camera Easy** | `2,400 B` | Level `H` (`30%`) | 1 Single 16-Color QR PNG (Big Dots) | Handheld phone-camera photos of screens/prints |

---

## Use Cases

- **Air-Gapped Device Transfer:** Move screenshots, diagrams, or receipts between offline computers and phones with zero network or USB cables.
- **Paper Backups & Physical Archives:** Print an image directly onto paper as a self-contained, scannable visual backup that never suffers link rot.
- **Privacy-First Image Sharing:** 100% client-side in your browser — images never touch any server, CDN, or cloud storage.
- **Classroom, Research & Field Work:** Share high-contrast schematics, notes, or maps on printed handouts that decode offline in remote areas.

---

## Key Features

- **One-Click Single PNG Download:** Exports `offline_16color_qr.png` by default, plus **Share** and **Verify in Decoder ->** for instant round-trip checking.
- **Precision 1-Bit Tuning:** Otsu Auto-Text + 4 dithering modes, Threshold slider + direct number input + `←`/`→` ±1 steppers, Contrast, Invert, and **Hold Original** before/after preview.
- **Optional 16-Tile ZIP Export:** Expand the inspector drawer to view all 16 split tiles, download `16_parts.zip`, or inspect the 16-color CMYK Gray-coded bit map.
- **Zero Backend / Single Static Deployment:** Pure HTML5 Canvas + JavaScript. Clone and open locally or host anywhere for free.

---

## Run Locally

Use the hosted web app at **https://leo24pm.github.io/offline-qr-to-image/**, or run locally:

```bash
git clone https://github.com/leo24pm/offline-qr-to-image.git
cd offline-qr-to-image
python -m http.server 8080
```

---

## FAQ

- **Do my images ever leave my device?** No — everything runs 100% client-side in your browser.
- **Why does it use 16 colors instead of standard black-and-white?** Standard B&W QR codes store 1 bit per module. Multiplexing 4 binary layers into a print-safe 16-color CMYK palette stores **4 bits per module (4× data density)** in the same area.
- **Can it decode QR codes made with `16-color-qr-code`?** Yes — Tab 2 supports 2, 4, 8, and 16-color QR codes (both new CMYK and legacy palettes), stitching 1–16 image Data-URIs into a single image or displaying decoded links cleanly.

---

## Ecosystem & Related Projects

- **[1-Bit WebP Multi-QR](https://github.com/leo24pm/1bit-webp-multi-qr)** — 1-bit WebP compressor, 16-tile splitter, and 16-QR offline reconstructor ([Live Demo](https://leo24pm.github.io/1bit-webp-multi-qr/)).
- **[16-Color QR Code](https://github.com/leo24pm/16-color-qr-code)** — Print-safe 16-color multi-link QR generator & CIELAB scanner ([Live Demo](https://leo24pm.github.io/16-color-qr-code/)).
- **[Particle Galaxy to 2.5D](https://github.com/leo24pm/particle-galaxy-to-2.5D)** — Turn any photo into a **1.2-million-star interactive 2.5D/3D galaxy** with client-side AI depth ([Live Demo](https://leo24pm.github.io/particle-galaxy-to-2.5D/)).

If you find this project useful, consider giving it a **Star** on GitHub!

## License

Released under the [MIT License](LICENSE).
