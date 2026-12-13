# NamaCut

A Persian/English creator site with a local browser video editor, portable project backups, and optional Supabase accounts, community services, and private cloud backups. Persian and right-to-left layout are the defaults.

## Run locally

1. Install Node.js 22.18 or newer (Node.js 24 recommended).
2. Run `npm ci` (or `npm install` when updating dependencies).
3. Run `npm run dev` and open `http://localhost:3000/workspace` on a desktop.

The local editor works without Supabase. When Supabase is configured, `/workspace` requires a signed-in account. Phones receive a desktop-required message; the public site, account pages, and journal remain available on mobile.

## Video editor beta

- Import browser-decodable MP4/WebM files through the file picker or drag and drop. Other containers work only if the browser can decode them.
- Preview a sequential timeline, seek, split at the playhead, adjust volume, duplicate source media, remove clips, and undo/redo edits. Drag clips to reorder and drag their edges to trim, with optional **magnetic snapping** at cuts and the playhead. Numeric trim fields and Earlier/Later buttons remain available. On a focused trim handle, Left/Right changes the edge by 0.1 seconds, or 1 second with Shift; on a focused clip, Alt+Left/Right reorders. Escape cancels a pointer gesture.
- Adjust brightness, contrast and saturation, apply visual fade-in/fade-out, and add a title with position and text-color controls. Preview and export use the same compositor.
- Hold **Original picture** with the pointer, Space or Enter to compare the unedited base picture, then release to return to the edit. This is a temporary visual comparison: it does not change the saved project, audio or exported video.
- Choose **First source**, **16:9**, **9:16** or **1:1** framing. Fit the full picture with letterboxing or fill/crop the frame, then pan and zoom each main clip independently. The text-safe-area guide appears only in preview and is never burned into an export. First-source framing is the default and follows the first clip's landscape/portrait orientation.
- Import a bounded, validated **SRT** file or create subtitles manually, edit their text/times, and download SRT. Persian/multiline text, fonts, colors, size, position and style presets are supported. Subtitles are burned into video exports; cues beyond the main timeline are not exported. Imports are limited to 1 MiB, 2000 cues and 1000 characters per cue, and malformed files preserve existing cues. Generate **automatic Persian/English subtitles locally** using a multilingual Whisper model. Only an explicit Generate action downloads the model/runtime; review the draft before appending or replacing captions. Transcription is limited to a selected range of 120 seconds from a source at most 96 MiB / 20 minutes. Model/runtime download requires network access; media stays local.
- Import dedicated audio files for music or voiceover and add project video as picture-in-picture. The interface supports up to **12 secondary layers**, with individual start, trim and volume controls plus video position/size controls. Layers play over the main video; playback and export end with the main timeline.
- View actual decoded audio waveforms and set audio fade-in/fade-out independently of video fades. Mark clips/layers as **Music** or **Voice**, then enable automatic music ducking to lower music to 22% during voice activity. When analysis is available, RMS audio energy distinguishes voice activity from silence; this is not speech recognition. For unsupported analysis formats, files over 64 MiB or sources longer than 15 minutes, the whole marked Voice interval is used instead. Unanalyzable waveforms show an unavailable state; fades and ducking apply to preview and export.
- Use the **Education**, **Product** and **Vlog** presets, or save personal templates containing title font/color, an opening title, framing, subtitle style and logo. PNG/JPEG/WebP logos up to 4 MiB are resized to at most 512 pixels, retain transparency where supported, and have position/size controls. A template's opening title applies to the first main clip, including the first later import into an empty project. The personal template library is stored separately in this browser's localStorage; it is not uploaded to the cloud or included as a library in project backups.
- Keep up to **12 named versions and automatic checkpoints**, including source media, in browser history. Changed projects checkpoint at most every five minutes; restoring first saves a safety version. This is local browser storage, separate from portable/cloud backups.
- Generate optional **240p lightweight previews** in a separate removable cache. Playback, secondary video layers and transition previews can use proxies while exports and backups always use originals. Generation runs locally in real time.
- Add **Dissolve**, **Dip to black** or **Slide left** transitions between adjacent clips with crossfaded audio and direct timeline preview. Overlaps shorten the timeline, and each overlap is bounded by half of either neighbor.
- **Record voiceover** while watching playback, with microphone permission, an optional countdown, pause/resume, multiple named takes and preview. Add selected takes as Voice layers; unadded takes disappear when the project closes. Each take is limited to 5 minutes / 32 MB.
- Use the **export queue** for up to six captured versions, each with its own aspect ratio, resolution, format and optional crop. Render sequentially, cancel individual versions, and download completed files. Queue entries and undownloaded exports last only while this project stays open; each entry captures the edit at the time it was added.
- Autosave multiple projects **with their media blobs** in IndexedDB on the same browser/device. Refreshing restores the selected project. **Projects & backups** lets you create, open, duplicate and delete projects; a new project keeps earlier projects intact.
- Inspect per-project media sizes, this site's estimated storage usage/quota, and sources unused by any main clip or secondary layer. Download a full backup before cleanup, then remove unused sources with confirmation. Cleanup is undoable; browser space may not be reclaimed until autosave completes and undo history releases those blobs. Quota estimates are shared by all this site's projects and may be unavailable in some browsers.
- Download a portable **`.namacut` project backup**, including source media, layers, framing, captions/styles, audio settings, the applied logo and template defaults. Those settings also survive local autosave/restore. Restore creates a separate project with a new identity. Backups include integrity checks but are **not encrypted**; keep them somewhere safe. Backup creation/restoration requires HTTPS or localhost.
- Export actual 720p or 1080p **WebM or MP4** with audio, layers, titles, subtitles, branding, framing and color edits, combining trimmed clips in order. Available formats depend on the browser's recording/encoding support and device resources. The selected aspect ratio determines the output frame, with First source as the default; picture fit and per-clip pan/zoom are applied to the rendered image. MP4 may use **Opus audio** when AAC encoding is unavailable; some players cannot play that combination, and the editor shows a compatibility notice.
- Export progress and cancellation are available. Keep the tab visible. Rendering runs in real time; cuts are approximate rather than frame accurate. Chrome is the current test target; Edge has not been tested separately. Unsupported browsers/formats receive an error.
- Optionally upload, list, replace, restore and delete **private cloud backups** after configuring Supabase and signing in. Uploads happen only when you choose **Save cloud backup**; cloud backup is not automatic synchronization. Restoring downloads a separate local copy, including media.
- Shortcuts outside form controls: **Space** play/pause, **S** split, **Delete** remove, **Ctrl/Cmd+Z** undo, **Ctrl/Cmd+Shift+Z** redo.

The publish workflow previews Reels, Stories, YouTube and podcast layouts before applying framing and Persian caption defaults. The export queue also offers one-click destination variants; each captures its own frame, format, resolution and caption safe-area style without changing the current edit. Transcript tools can suggest cuts for explicitly time-aligned filler words or captions made entirely of filler sounds; every suggestion can be auditioned and reviewed before applying. Visible timeline clips now show a lazily generated six-frame local filmstrip when there is room.

Editing and rendering process media locally. Media leaves the browser only when you explicitly choose to upload a cloud backup. The beta limits total media to **500 MB per project**; the browser's shared storage quota may be smaller. Storage failures are shown, and failed restores do not silently overwrite a saved project. Clearing site data, private browsing, or switching devices can remove access to local copies. Keep source files, portable backups and exports separately. Cloud backups are private but do not provide end-to-end encryption.

Not yet implemented: frame-accurate rendering, advanced effects/keyframes, automatic cloud synchronization, and collaborative editing. Secondary layers do not extend the duration of the main timeline.

## Enable accounts, the community and cloud backups

1. Create your own Supabase project, then run `npm run setup:supabase` to write its **project URL** and **publishable/anon key** to `.env.local`. Alternatively, copy `.env.example` to `.env.local` and set those public values yourself.
2. Apply `supabase/migrations/20261129000000_initial.sql`, then `supabase/migrations/20261129010000_cloud_projects.sql`, using the Supabase SQL editor or CLI. The second migration creates owner-only backup metadata and a private storage bucket for chunked archives.
3. Enable email confirmations, configure a trusted SMTP sender, and set the Supabase Auth site URL.
4. Allow `http://localhost:3000/auth/callback` and `http://localhost:3000/auth/callback?next=/reset-password` in the auth redirect configuration. Configure equivalent HTTPS URLs before deployment.
5. Restart the development server after changing environment variables, then run `npm run doctor` to check configuration and public backend endpoints. Production changes to `NEXT_PUBLIC_` settings require a rebuild.

See [setup and deployment](docs/DEPLOYMENT.md) for the full migration order, cloud storage limits, local Supabase option, container deployment, and signed-in verification steps. `npm run doctor -- --offline --allow-unconfigured` explicitly checks local-only operation without contacting a backend.

Accounts include signup, login, confirmation, password recovery/reset, profile updates, and logout. The journal supports category-filtered pagination, full-post expansion, publishing, and vote toggling with feedback. Profile **My stories** lists the signed-in user's posts, with pagination, editing, and confirmed deletion.

Do not put a Supabase service-role/secret key in `NEXT_PUBLIC_` variables or browser code. The migrations define row-level security for private profiles, author-owned edits, and owner-only cloud backups; country and age range are private, while usernames and posts are public. Live email/auth/database/cloud-storage behavior still needs verification against a configured Supabase project, including isolation between two different accounts.

## Routes

- `/` — bilingual marketing page
- `/workspace` — desktop editor; local mode without Supabase, authenticated when configured
- `/blog` — creator journal and optional community feed
- `/about` — product story
- `/login`, `/register` — email/password authentication
- `/forgot-password`, `/reset-password`, `/auth/callback` — recovery and confirmation
- `/profile` — private profile and My stories
- `/terms`, `/privacy` — bilingual beta notices

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Unit tests cover timeline gestures/snapping and validation, framing and appearance/compositing, subtitle parsing/rendering, template storage/application, audio analysis/gains, unused-media cleanup, portable archive integrity, cloud transfer behavior with a test client, and setup validation. These checks do not verify a hosted Supabase project.

To install the test browser and run the committed end-to-end checks:

```sh
npm run test:browser:install
npm run test:browser
```

Playwright starts the local development server at `http://127.0.0.1:3031` by default. Set `PLAYWRIGHT_BASE_URL` to use an already running local-only instance, or `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use a compatible installed Chrome/Chromium executable instead of the downloaded browser. Run these checks without production Supabase settings: the test editor is local-only and uses disposable browser storage. The suite covers editing, timeline gestures/keyboard alternatives, waveforms and audio controls, SRT import/edit/export, template/logo persistence, framing/comparison, cleanup, playback, portable backup restoration, public pages and the phone gate. Export-engine checks decode actual WebM/MP4 picture and audio and inspect rendered edits, duration/dimensions, progress, cancellation and resource cleanup. MP4 checks explicitly skip when the browser has no working MP4 encoder; verify that format with your intended playback applications too. The GitHub Actions workflow installs Chromium and runs browser checks after the production build when this directory is hosted in a GitHub repository. The advanced suite also covers history restore safety, actual proxy switching with source-blob integrity checks, transition preview/export, microphone take lifecycle, subtitle drafts/cancellation/real worker failure recovery, and sequential multi-aspect output/cancellation. Whisper inference is opt-in: set `NAMACUT_REAL_ASR_AUDIO` to a speech file, `NAMACUT_REAL_ASR_LANGUAGE` to `fa` or `en`, and optionally `NAMACUT_REAL_ASR_EXPECT` to expected text before running `tests/browser/automatic-subtitles.spec.ts`; this downloads the real model and may take several minutes. Real account/community/cloud flows need a configured Supabase test project.

## Before accepting public users

Configure the production database region, SMTP, auth redirects, hosting/domain/HTTPS, database/storage backups, quotas, and abuse/moderation controls. Review the beta notices against the actual operator and deployment, and complete the live checks in [setup and deployment](docs/DEPLOYMENT.md). Account deletion, reporting/moderation tools, and automated live auth integration tests remain future work.
