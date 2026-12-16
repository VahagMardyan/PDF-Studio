# PDF Studio

An offline viewer and editor for **PDFs, e-books, Office documents, data files and code**, all in one app. It runs as a native **Android app (APK)** and as a **web app** for Windows or any modern browser, both built from the same code.

Everything happens on your device: files are never uploaded, and no internet connection is needed.

Current version: **1.8**

## Features

### PDF
- **Read:** smooth scrolling, zoom (buttons, Ctrl+wheel, pinch), fit to width, selectable text, search, page thumbnails, password-protected files
- **Annotate:** add text, freehand drawing, highlights, white-out (cover printed text, then type over it), drawn signatures. Move, recolor and delete them, with full undo/redo.
- **Pages:** reorder (drag or ▲▼), rotate, delete, insert blank pages, merge other PDFs
- **Contents & links:** the *Contents* tab lists the PDF's table of contents, links on pages are clickable, and **↩ Back** returns to where you were. For PDFs without bookmarks (common from Word/LibreOffice), the list is built from the printed contents page's links, or else detected from headings by text size.
- **Pages panel as a side menu** on phones: swipe right from the left part of the screen to open it; tap outside it or swipe sideways to close it
- **Distraction-free reading** on phones and tablets: the toolbar slides away while you scroll down; tap the top edge (or press Back) to bring it back
- **Saving** writes real text and vector drawings into the PDF, so edits show in any PDF reader. The table of contents and internal links are kept, even after pages are reordered or deleted.

### E-books
- **EPUB**, **FB2** (also `.fb2.zip` / `.fbz`), **Kindle MOBI / AZW / AZW3 / PRC** (without DRM) and **CBZ** comics
- Chapters with pictures, a *Contents* button, working links and footnotes, Find and adjustable text size
- Remembers where you stopped reading each book (stored on the device only)

### Documents, data and code
| Files | Viewer |
|---|---|
| Text & code: txt, py, js, ts, cpp, java, cs, go, rs, php, sql, sh, css, xml, yaml, ini, log… (any text file) | Code editor with line numbers, syntax colors, search, undo. **Editable.** |
| CSV / TSV | Table with editable cells, or raw text. **Editable.** |
| JSON | Collapsible tree, or text with a *Format* button. **Editable.** |
| HTML, Markdown | Rendered preview (HTML scripts are blocked) or source. **Editable.** Markdown has a *Contents* button listing the `#`, `##` and `###` headings, and `[links](#heading)` jump within the document. |
| Word `.docx` | Headings, lists, tables, images (read-only) |
| Excel `.xlsx` | All sheets, with dates, percentages and merged cells (read-only) |
| PowerPoint `.pptx` | Slides with text, pictures and tables (read-only) |

### Convert to PDF
Any document, data file, code file or e-book can be turned into a PDF with one button. The PDF opens straight away, ready to annotate, sign and save. Text stays searchable, wide tables go landscape, and slides keep their size.

### Languages
- Text you add to PDFs, and text in converted PDFs, can be **English, Russian or Armenian** (any Latin, Cyrillic, Greek or Armenian script). Fonts are embedded, storing only the letters used.
- Older text files are auto-detected in **ARMSCII-8** (Armenian), **Windows-1251** (Russian/Ukrainian), KOI8-R, Windows-1252 and UTF-16. An encoding menu switches by hand, and edited files are saved as UTF-8.

## Getting the app

### Android (APK)
Install `android/PDF-Studio.apk`: open it from the phone's file manager and tap **Install** (allow "Install unknown apps" for the file manager if asked). The same APK also installs **updates** over an existing install, as long as it's signed with the same key (see below).

The Android app adds native features:
- the system file picker for **Open**;
- **Save** writes back into the opened file when Android allows it, otherwise it asks where to save;
- **Share** uses the Android share sheet;
- PDF Studio appears in **Open with** and **Share** for every supported format;
- the **Back** button closes panels and tools before leaving the app.

To make it the default PDF reader, open any PDF, pick PDF Studio and tap **Always**. If another app is the default, clear it first under *Settings → Apps → (that app) → Set as default → Clear defaults*.

### Windows and other devices (web version)
The web version is plain static files with no server code. Installing it as an app and working offline need **HTTPS**, so host it on, for example:
- **GitHub Pages:** *Settings → Pages → Deploy from a branch*. This works with a private repository only on paid GitHub plans.
- Netlify, Cloudflare Pages or Vercel: upload the folder.

Then open the site in Edge or Chrome and click **Install** in the address bar. You get a Start-menu entry, offline use, and *Open with* for supported files. On iPhone/iPad, open it in Safari and use **Share → Add to Home Screen**.

To try it locally (localhost counts as secure):

```bash
npx serve .
```

## Building the APK

The APK is built **without Gradle or Android Studio**, using the command-line tools directly (`aapt2` → `javac` → `dx` → `zipalign` → `apksigner`). The Android shell is plain Java with no libraries.

Build on Linux (Ubuntu/Debian):

```bash
sudo apt install android-sdk-build-tools apksigner zipalign default-jdk
```

```bash
curl -L -o ~/android-34.jar https://raw.githubusercontent.com/Sable/android-platforms/master/android-34/android.jar
```

```bash
VERSION_CODE=7 VERSION_NAME=1.6 ANDROID_JAR=~/android-34.jar android/build.sh
```

The result is `android/PDF-Studio.apk`.

- **Raise `VERSION_CODE` for every update.** Android only installs an update with a higher number (1.5 is version code 6).
- **Signing key:** `android/release.keystore` signs the app. Android only installs an update over the existing app if it's signed with the **same key**, so keep a safe backup. If the key is missing, `build.sh` creates a new one, and that build won't install over the old app. The key's password is set in `build.sh`.
- API 34 is used because Ubuntu's `aapt2` can't read newer platform files. The app targets Android 14 and runs on Android 7.0 and later.

## Project layout

| Path | Purpose |
|---|---|
| `index.html`, `style.css` | Interface and layout (desktop toolbar, phone-friendly panels) |
| `app.js` | PDF viewer, annotation tools, page operations, undo/redo, saving, Android bridge |
| `docs.js` | Viewers/editors for non-PDF files, text encodings, e-book reader UI |
| `books.js` | E-book parsers: EPUB, FB2, MOBI/AZW/AZW3, CBZ |
| `topdf.js` | Convert to PDF: copies the browser's layout (words, borders, backgrounds, pictures) into a PDF |
| `sw.js`, `manifest.webmanifest` | Web version: offline cache, install info, Windows file associations, share target |
| `icons/` | App icons |
| `vendor/` | Third-party libraries and fonts (see below) |
| `android/AndroidManifest.xml` | App ID, file types for *Open with* / *Share* |
| `android/src/…/MainActivity.java` | WebView host: serves the bundled files, file pickers, saving, sharing, Back button |
| `android/src/…/ShareProvider.java` | Gives other apps read access to the file being shared |
| `android/res/` | App name, theme, launcher icons |
| `android/build.sh` | Builds and signs the APK |

## Known limitations

- **PDF:** existing text can't be retyped in place (use White-out + Text). Form fields aren't editable as fields (type over them). Saving some encrypted PDFs may fail. Added text supports Latin, Cyrillic, Greek and Armenian; other scripts (Arabic, Chinese…) become `?`.
- **Office files** are view-only, with simplified layout rather than an exact copy of Office. Old `.doc` / `.xls` / `.ppt` files aren't supported.
- **E-books:** DRM-protected books can't be opened (only the store's own app can). DjVu, CBR and KFX aren't supported, nor Kindle books with HUFF/CDIC compression (convert those to EPUB with Calibre).
- **Convert to PDF** is close to the on-screen view but not identical to Office's own PDF export.
- On Android, PDF Studio also registers for unknown file types, because many phones label e-books that way. For files it can't read, it shows a "not supported" message.

## Keyboard shortcuts

`Ctrl+O` open · `Ctrl+S` save · `Ctrl+Shift+S` save as · `Ctrl+Z` / `Ctrl+Y` undo / redo · `Ctrl+F` find · `Ctrl + / −` zoom · `V T D H W S` select / text / draw / highlight / white-out / sign · `Del` delete selection · `Esc` deselect · `PgUp / PgDn` pages · `Alt+←` back after following a link

## Third-party components

All bundled in `vendor/`, so no network is needed:

| Component | Used for | License |
|---|---|---|
| [pdf.js](https://github.com/mozilla/pdf.js) | Rendering PDFs | Apache-2.0 |
| [pdf-lib](https://github.com/Hopding/pdf-lib) + [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) | Writing PDFs, embedding fonts | MIT |
| [CodeMirror 6](https://codemirror.net) | Text/code editor | MIT |
| [mammoth.js](https://github.com/mwilliamson/mammoth.js) | Word documents | BSD-2-Clause |
| [JSZip](https://stuk.github.io/jszip/) | Reading Office files, EPUB, CBZ | MIT or GPL-3.0 |
| [marked](https://marked.js.org) | Markdown | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Making HTML from documents safe to show | Apache-2.0 or MPL-2.0 |
| DejaVu Sans / Sans Mono (`text-font*.ttf`) | Fonts for Latin, Cyrillic and Armenian | Free license, see `vendor/DejaVu-LICENSE.txt` |

## Version history

- **1.8:** swipe to open and close the pages panel on phones, with a dimmed background you can tap to close it; a newly opened file always starts with the toolbar showing
- **1.7.1:** fixed the toolbar flickering on documents only slightly taller than the screen
- **1.7:** Markdown contents (headings list) and working `#heading` links; toolbar stays visible while you edit
- **1.6:** auto-hiding toolbar while reading; contents for PDFs without bookmarks
- **1.5:** e-books (EPUB, FB2, Kindle, CBZ) with contents and remembered position
- **1.4:** Convert to PDF
- **1.3:** Word, Excel, PowerPoint, CSV, JSON, HTML, Markdown, code and text files; Armenian/Russian support (fonts, old encodings)
- **1.2:** PDF table of contents and clickable links
- **1.1:** reorganized toolbar
- **1.0:** PDF reader and editor
