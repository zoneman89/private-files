#!/bin/sh
# copy browser builds of the libraries into public/vendor/ (served by us, never from a third-party CDN)
set -e
cd "$(dirname "$0")"
mkdir -p public/vendor/libarchive public/vendor/qpdf public/vendor/heic
cp node_modules/pdf-lib/dist/pdf-lib.min.js public/vendor/
cp node_modules/fflate/umd/index.js public/vendor/fflate.js
cp node_modules/libarchive.js/dist/libarchive.js node_modules/libarchive.js/dist/worker-bundle.js node_modules/libarchive.js/dist/libarchive.wasm public/vendor/libarchive/
cp node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.js node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm public/vendor/qpdf/
node scripts/heic-worker.mjs   # the library + its worker as a file of ours
# mediabunny helper workers as a file of ours (the CSP blocks blob: workers)
cp node_modules/mediabunny/dist/bundles/mediabunny.worker.js public/vendor/
# Hebrew in PDF forms: fontkit (font embedding for pdf-lib) + Noto Sans Hebrew (OFL)
cp node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js public/vendor/
mkdir -p public/vendor/fonts && cp node_modules/@expo-google-fonts/noto-sans-hebrew/400Regular/NotoSansHebrew_400Regular.ttf public/vendor/fonts/NotoSansHebrew-Regular.ttf
cp node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf public/vendor/fonts/NotoSans-Regular.ttf                       # Cyrillic, Greek, accented Latin
cp node_modules/@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf public/vendor/fonts/NotoSansArabic-Regular.ttf
echo "vendor ready"
# pdf.js (render pages: PDF->JPG, thumbnails, previews)
rm -rf public/vendor/pdfjs && mkdir -p public/vendor/pdfjs
cp node_modules/pdfjs-dist/build/pdf.min.mjs node_modules/pdfjs-dist/build/pdf.worker.min.mjs public/vendor/pdfjs/
cp -r node_modules/pdfjs-dist/wasm node_modules/pdfjs-dist/standard_fonts node_modules/pdfjs-dist/cmaps node_modules/pdfjs-dist/iccs public/vendor/pdfjs/
rm -f public/vendor/pdfjs/wasm/quickjs-eval.* public/vendor/pdfjs/wasm/LICENSE_*QUICKJS   # JS sandbox for PDF scripts: not needed
# ---- heavy engines: downloaded only when a tool needs them (lazy), then kept offline. Version in the path = clean updates.
ver() { node -p "require('./node_modules/$1/package.json').version"; }
rm -rf public/vendor/ocr-* public/vendor/office-*
# OCR: tesseract.js worker + LSTM-only cores (plain / SIMD / relaxed-SIMD) + compact Hebrew and English models
OCR=public/vendor/ocr-$(ver tesseract.js); mkdir -p $OCR/core $OCR/lang
cp node_modules/tesseract.js/dist/worker.min.js $OCR/
cp node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js $OCR/core/
cp node_modules/@tesseract.js-data/heb/4.0.0_best_int/heb.traineddata.gz node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz $OCR/lang/
# Office -> PDF: LibreOffice compiled to WebAssembly (MPL-2.0)
OFF=public/vendor/office-$(ver @matbee/libreoffice-converter); mkdir -p $OFF
cp node_modules/@matbee/libreoffice-converter/wasm/soffice.js node_modules/@matbee/libreoffice-converter/wasm/soffice.wasm node_modules/@matbee/libreoffice-converter/wasm/soffice.data node_modules/@matbee/libreoffice-converter/wasm/soffice.worker.js $OFF/
cp node_modules/@matbee/libreoffice-converter/dist/browser.worker.global.js $OFF/
echo "engines: $OCR $OFF"
