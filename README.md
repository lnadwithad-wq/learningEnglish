# Mandy's Class — Advanced English (Topics 01–23)

A clean, local-first personal study web app built on the **Advanced English V4** curriculum (23 topics, 552 units). No login or backend required — all progress, exercises, 5-stage mastery, writing drafts, speaking audio recordings, spaced repetition items, notes, and study logs are stored privately in Chrome's IndexedDB and stay synced live across all open tabs.

## Publishing to GitHub Pages

1. Create a new repository on GitHub (e.g. `mandys-class`).
2. Push this project folder to the `main` branch:

```powershell
git init
git add .
git commit -m "Initial commit: Mandy's Class Advanced English"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

3. On GitHub, open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
4. The included workflow (`.github/workflows/deploy.yml`) will automatically build and publish your site to `https://<your-username>.github.io/<your-repo>/`.

## How progress saving works (no account needed)

- **Any Chrome tab on the same computer:** Your progress is saved locally in Chrome's IndexedDB under your site's URL and synced in real time across open tabs via `BroadcastChannel` — no login needed.
- **Important when moving from `localhost:5173` to GitHub Pages:** Browsers isolate storage by URL (`localhost:5173` vs `yourname.github.io`), so before switching to your GitHub Pages link, click **My Progress → Export backup** on `localhost:5173`, then click **Restore** once on your GitHub Pages link to carry over everything you've already done.
- **Different computer / phone:** Use **My Progress → Export backup** and **Restore** to transfer your `.json` snapshot anytime.

## Running locally

```powershell
npm install
npm run dev
```

Then open `http://localhost:5173`.

## Updating the curriculum bundle

```powershell
npm run sync-data -- "C:\path\to\your\updated\bundle"
```

This copies only the public-safe curriculum files (`Data/`, `Universal_Repertoire/`, `Books/Sections/`) into `public/curriculum/` and excludes `Private_Archive/`, `Editorial/`, and `Practice_Supplements/`.
