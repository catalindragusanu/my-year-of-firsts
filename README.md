# My year of firsts

A private vision board for one year: goals with photos in a 3D gallery, milestones, weekly planning, reflections, wallpapers and posters. Everything stays in your browser; there is no account and no server-side storage.

To run it on your own computer, open http://127.0.0.1:4278 in a regular browser profile. To start it, run `npm start` (or `node server.mjs`) from this folder; it serves the built `dist` folder. Opening http://localhost:4278 redirects to the same address so your board is always found. Use the same browser profile to see previous edits. Clearing site data removes local changes. Other users of that profile can read the board.

The first visit offers three starts: add your first goal, explore the sample board, or begin empty. Click a photo to open its goal page. Add, tick, reorder and remove milestones there, and keep private notes; notes save a moment after you stop typing. Use Edit on the board to change a goal's photo, words, kind, photo description and privacy. In Edit mode drag goals, use **Move by tapping** (tap a goal, then the goal whose place it takes), or focus a goal and use Alt plus Left or Right; the new position is announced. Undo and Redo (Ctrl+Z, Ctrl+Y) go back and forward up to 30 changes. Each tile shows a progress ring and its next step; a goal reaching 100% gets a one-time light sweep.

**Weekly planning.** Give milestones due dates and star one as the next action. **This week** lists what is overdue, due this week or starred, and what you finished since Monday; tick steps there directly. Each goal has a weekly check-in with a streak, and a finished milestone can keep a photo of the moment. **Earlier versions** on a goal page bring back one goal's title, photo and milestones without touching the others. If the board is open in two tabs, changes appear in both; editing the same goal in both asks which version to keep.

**Trackers.** Goal pages for jobs, fitness, family and exams have a tracker: applications with stages and interview dates, an activity log with a weekly summary (weights are optional, hidden and never shown elsewhere), outing ideas filtered by budget and weather, and exams with revision sessions and results. Dated items appear in **This week**, and **Add dates to a calendar…** there downloads a calendar file of the dates you choose; private dates are left out unless you ask. A countdown in the header shows the next exam or the end of the year.

**Reminders** (Settings, off by default) show what is due today or tomorrow in a banner, and as a notification when the tab is in the background and the browser allows it. A private goal's reminder never names it. Reminders work only while the app is open in a tab.

**More** opens **Monthly reflections** (a highlight, a win, what's next and a photo per month, on a timeline with the steps you finished), **Templates** (ready-made goals you can add as separate copies), **Search** (goals, steps, unlocked notes, trackers, captions, reflections and archives, with filters), **My boards and archives** and **Focus on one goal**. Archiving keeps a read-only copy of the board with its own photos, but not notes, and starts the next board with the goals you carry over. Finishing steps and check-ins earns badges, shown in This week.

**Progress and your day.** **More → Progress** shows a year heatmap of what you did each day (use the arrow keys to move by day or week), an optional mood and energy log (skip any day, delete any entry, hidden in public mode), monthly snapshots of your progress (one each month you open the board; missed months stay empty; the newest 24 are kept; Delete all lasts for the month) and a gallery for each season built from them. Each goal page has a **focus session** timer: pausing, reloading or closing the tab never counts a session twice. When a goal's last step is ticked, its page offers one **celebration wallpaper**, made only when you click. Settings can show a daily affirmation in your own words and a weekly reminder to make a fresh wallpaper; the app never changes your device wallpaper. **Share a progress update…** in More lets you choose goals and copy or download a short summary; nothing is sent, private goals start unticked and their steps are never included, and notes, moods and weights are never in it. The career tracker has a **portfolio** of projects with links, downloadable as text. A family goal's album is a photo wall, and every album can be reordered with captions kept.

**Your year and your devices.** **More → Year in review** lists the steps you finished and your monthly reflections for a year; tick the moments to keep (private goals start unticked, notes are never included). Watch them as a recap with Play, Pause, Previous and Next (the words of each slide are shown under the picture), download it as a video, or download a printable A4 **yearbook** PDF; all three hold only the ticked moments. A reflection can have a **voice note**: recording starts only when you press Record, the recording stays on this device and is not in backups or sync files, and you type what you said yourself (no speech service is used). **More → Sync between devices** keeps your board the same on two or more devices without an account or server: start on one device to get a sync code, join with it on the others, then make an encrypted sync file on one device and open it on another, carrying it any way you like. Only devices with the code can read the file; opening one shows what it would change, and a goal changed on both devices asks which version to keep. Notes, voice recordings, archives and settings stay on each device. Removing a device makes a new code that your other devices join again with; until they do, they still accept files made with the old one. A new code is kept only after you confirm you saved it. Whoever stores your sync files can tell they belong together, but cannot read them. Settings can also add **Draft with an assistant** to goal pages: it writes a prompt from only the parts of the goal you tick (never notes or photos), you copy it into an assistant you choose and paste the reply back, and nothing is saved until you pick which suggestions to keep. The app itself sends nothing.

**Display.** Settings offers four themes (Gallery Night, Sunrise, Paper Journal, Minimal Light) or following the device's light or dark mode, a movement switch, and Lite mode, which never starts the 3D room. On phones the main buttons sit in a bar at the bottom and you can swipe between goals (Settings can turn this off). Settings can also show the board as a plain list without photos or as a **collage** (in Edit mode drag a goal, use the arrow keys with Shift to resize, or the sliders in the goal editor; narrow screens show the usual grid), colour captions from each photo while keeping them readable, light the room by season (northern or southern hemisphere, or always one season), play a quiet ambient sound in the gallery (off by default; it starts after a click and stops when you leave the gallery or mute it in More), write dates and numbers for another locale, and turn on **public mode**, which shows each private goal's public wording (or "Private goal") everywhere, including searches, exports and announcements. Press **?** for every keyboard shortcut. **Ctrl+Shift+H** hides everything at once, for a screen share, and gives the tab a neutral title; the same keys bring it back.

Export defaults to phone wallpaper. Choose Desktop for 1920 × 1080 or 3840 × 2160 PNGs, or **A3 / A2 poster** for a PDF drawn at 150 dpi; photos too small for print are named. A goal can have its title in up to four other languages (in the goal editor), and the export dialog can use one of them; the app's own words stay in English. Each social format starts empty so you choose what appears, and **What this image shares** lists exactly the goals, photos and milestones it will contain. Goals marked private are left out of every image and text download unless you tick them for that one download. Notes are never exported. Previews are drawn small and fast; the download is drawn full size with the same layout. Goal wallpapers offer large print (at most four milestones per image, numbered) and a written Done / To do beside each mark; phone formats can show where the clock and app icons go, in the preview only. Wallpapers offer bold, serif or handwritten lettering and an optional countdown line. A goal page can compare your vision with a real photo (drag the divider), keep an album of your own captioned photos for wallpapers, and make a **goal and memory wallpaper** that puts both side by side, with or without the date. In the export dialog, **Cover a face or name…** hides part of a photo for one download; the stored photo is unchanged. Uploaded photos are re-encoded in the background and checked so that location and camera details are removed.

**Passphrase lock** (Settings → Privacy) can encrypt your notes, lock the screen when the board opens and after a time away, or both. Notes are encrypted on this device with a key that only your passphrase or the recovery code shown once at set-up can open; without either, nobody can read them, this app included. Backups keep encrypted notes encrypted. Goals, photos and milestones are not encrypted. A backup can also be protected with its own passphrase (at least 12 characters): the whole file is then encrypted, and without the passphrase nothing in it can be read.

**Install and offline.** In Chrome or Edge, use Install app in the address bar. Once opened, the board, goal pages and exports work without a connection. Only the app's own files are kept for offline use; your board stays in the browser's storage and downloads are never cached. When a new version is ready a bar offers **Update now**; it saves your work first, and nothing reloads until you choose it.

**Settings and privacy** (the sun icon) has themes, high contrast, larger text, movement, Lite mode, the passphrase lock, how much space the board uses and whether the browser may clear it, backup and restore, and Delete all data. A backup is a `.vision` file holding every goal, milestone, note and photo; restoring checks the whole file first and changes nothing if any part is damaged.

If saving fails, for example because the device is full, a bar says so, retries, and offers **Download a copy** (a backup file). If a saved board can no longer be read, the app opens a recovery screen instead of overwriting it: download the rescue file first. It contains your private notes and photos.

## Development

Requires Node 22 or newer and Chrome for the browser tests.

| Command | What it does |
|---|---|
| `npm ci` | Install exactly the locked dependencies |
| `npm run dev` | Vite dev server with hot reload on http://127.0.0.1:5173, a separate origin, so experiments never touch your real board |
| `npm run build` | Type check, then build hashed assets into `dist` |
| `npm start` | Serve `dist` on http://127.0.0.1:4278 |
| `npm run lint` | Strict type checks and unused code |
| `npm test` | Vitest unit tests (validation, migration, backups, milestones, metadata checks, templates, word wrapping, every export size, the journal, collage, caption colours, posters, seasons, sync encryption and merging, the assistant and the yearbook) |
| `npm run test:e2e` | Browser suites; starts the server if it is not running |
| `npm run verify` | Everything above, as CI runs it |

### Deploying to Netlify

`netlify.toml` holds everything Netlify needs: it runs `npm run build` on Node 24, publishes `dist`, and sends the same security headers as `server.mjs` (including the content security policy and the microphone permission for voice notes). In Netlify choose **Add new site → Import an existing project**, pick this GitHub repository and keep the settings it reads from the file. No environment variables or secrets are needed.

A board is stored per web address. A board made on http://127.0.0.1:4278 does not appear on the Netlify site: move it with **Settings → Backup** and **Restore**, or with **More → Sync between devices**. The Netlify address serves over HTTPS, so the app can be installed on a phone from there.

### Code map

- `src/main.ts`: wiring, board state, undo and redo, routing and page transitions, other-tab sync, swipes, tap-to-move, focus mode, the More menu, archiving, onboarding and recovery flow.
- `src/trackers.ts`, `src/tracker-view.ts`: the four trackers, countdowns and dated items (pure logic unit tested). `src/reminders.ts`, `src/reminder-view.ts`: reminders. `src/ics.ts`: calendar files. `src/badges.ts`: badges.
- `src/reflections-view.ts`, `src/templates-view.ts`, `src/search-view.ts`, `src/boards-view.ts`: the pages in the More menu. `src/updates.ts`: the update bar. `src/photo-worker.ts`: photo encoding off the main thread.
- `src/db.ts`: IndexedDB (database version 4), archives, the upgrade from version 1, single-transaction writes, earlier versions, the lock record, backup restore and wipe.
- `src/store.ts`: the save queue. Each change writes only the records it touches, "saved" is reported after commit, and failures are retried with the newest values. A `prepare` hook seals notes before each write.
- `src/vault.ts`: the passphrase lock's cryptography (PBKDF2, AES-KW, AES-GCM), pure and unit tested. `src/lock.ts`: lock state, idle relock and the lock dialogs.
- `src/planner.ts`: next actions, this week's plan, check-ins and streaks (pure, unit tested). `src/planner-view.ts`: the This week page.
- `src/journal.ts`: moods, focus sessions, monthly snapshots, celebrations, the heatmap and seasons (pure, unit tested). `src/progress-view.ts`, `src/prompts-view.ts`, `src/focus-session.ts`, `src/celebrate.ts`, `src/share-update.ts`, `src/ambient.ts`: their screens. `src/collage.ts`, `src/colour.ts`, `src/poster.ts`, `src/locale.ts`: collage geometry, caption contrast, PDF posters and locale formatting.
- `src/highlights.ts`, `src/year-view.ts`: Year in review, its recap video and the yearbook. `src/sync.ts` (pairing codes, encryption and the three-way merge, pure and unit tested), `src/sync-view.ts`: device sync. `src/assistant.ts`, `src/assistant-view.ts`: the copy-and-paste assistant. `src/voice.ts`: voice notes.
- `src/overlays.ts`: the keyboard shortcut guide and the privacy curtain. `src/title.ts`: the tab title, kept neutral while the board is covered.
- `sw/sw.js`, `sw/plugin.mjs`: the offline service worker; the build writes in this version's file list.
- `src/schema.ts`: record types, the version 1 migration and goal ↔ record conversion (pure, unit tested).
- `src/backup.ts`: `.vision` backup files and their validation.
- `src/templates.json`, `src/templates.ts`, `src/content.ts`: category copy, suggested milestones and photos, validated at load. Add a category by adding an entry; image paths must be bare file names in `public/`.
- `src/gallery.ts`, `src/goal-page.ts`, `src/editor.ts`, `src/export.ts`, `src/settings.ts`, `src/onboarding.ts`, `src/recovery.ts`: the screens.
- `src/validate.ts`, `src/ops.ts`, `src/layout.ts` (export geometry, shared by preview and download), `src/text.ts`, `src/image.ts`: pure logic, unit tested.
- `src/photos.ts`: uploaded photos as Blobs and their object URLs.
- `src/tokens.css`: design tokens and the theme packs. `src/theme.ts` gives the same values to canvas exports.
- `src/room.ts`: the Three.js gallery background, loaded only when the gallery is shown; pauses behind pages and dialogs, and draws less on slow devices.
- `tests/unit`: Vitest. `tests/e2e`: journey, storage and recovery, Wave 2 features, weekly workflow, display and interaction, export, lock, offline, Wave 4 features, Wave 5 features, Wave 6 features (the voice notes run against a second copy of the server on port 4279 with the browser's fake microphone), and visual integrity (every state at four widths, with a text-contrast check). `tests/fixtures`: synthetic data.

### Data format

IndexedDB database `vision-2027`, version 4 (record format 2):

| Store | Key | Holds |
|---|---|---|
| `goals` | `id` | title, public wording, titles in other languages (`captions`), category, photo reference, crop, collage place, photo description, private flag, starred next action, weekly check-ins, tracker entries and portfolio projects (`log`), album, chosen real photo (`after`), created and edited times |
| `milestones` | `id` (indexed by `goalId`) | text, done, completion time, due date, journal photo, order |
| `notes` | `goalId` | private notes; with the lock's note encryption, `sealed` (AES-GCM) and an empty `text` |
| `photos` | `id` | uploaded photos as JPEG Blobs; unused ones are removed at start-up |
| `history` | `id` (indexed by `goalId`) | earlier versions of a goal (title, photo, crop, milestones), at most 20 per goal |
| `meta` | name | `schema`, `order`, `settings`, `onboarded`, `reflections`, `badges`, `journal` (moods, focus sessions, monthly snapshots, celebrations offered, last wallpaper), `lock` (salts and wrapped keys only, never a passphrase), `sync` (this device's sync key as a non-extractable CryptoKey, the devices heard from, and each goal's fingerprint at the last sync) and `voice:<id>` (voice note recordings) |
| `archives` | `id` | archived boards (at most 10): goals without notes, reflections, and their own photo copies |
| `board` | `current` | the version 1 board, kept unchanged after the upgrade as a rescue copy |

Times are milliseconds since 1970, or `null` when unknown (anything created before version 2).

### Verification

CI (`.github/workflows/ci.yml`) runs the dependency audit, type checks, unit tests, build and all browser suites on every change, and reviews new dependencies on pull requests. Tests use synthetic data and the bundled sample images only. Never add personal photos, notes, backups or exported boards to the repository.

Still to check by hand: fit, touch and swipes on a physical phone, installing the app on a phone (which needs the app served over HTTPS), a screen reader pass, download failures, notifications actually arriving, importing a calendar file into real calendar apps, printing an A3 or A2 poster, listening to the ambient sound on real speakers, printing a yearbook, playing a recap video on a phone, syncing between a real phone and computer, and recording a voice note on a phone. After updating, restart `npm start` so the server sends the new headers that allow the microphone for this site only.

## Licence

MIT, see [LICENSE](LICENSE). The sample photos in `public/` were generated for this project and show fictional people.
