# Siena PO Feeding Overview

A lightweight, mobile-friendly static dashboard that pulls live feeding data directly from Google Sheets (`Form Responses 1`) and renders interactive charts and headline metrics for parents and the care team.

## Features
- **Live data** fetched directly from Google Sheets (`gviz` CSV endpoint) — no backend or build step required.
- **Headline KPIs:** Latest Day %PO, Latest Day % Held Down, and Projected 100% PO Date (using the same partial-day weighted linear regression as the spreadsheet).
- **Interactive mobile-first charts:** Press and slide (stock-graph style) or tap any bar to inspect exact percentages and mL breakdowns:
  - `%PO Ranges by Day` (Best / Avg / Worst + Weighted Trend)
  - `% Held Down`
  - `Emesis (mL)`
  - `%PO by Date and Time Started`
  - `%PO by Time Started and Date`
- **Date range filter:** `7D` (default for clean mobile bars) / `14D` / `All`.
- **Daily Feeding Summary table** with sticky date column and newest/oldest sort toggle.
- **Auto light & dark mode** (follows phone settings for gentle 2 AM viewing, with manual toggle).

## Local Preview

```bash
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000).

## Deploy to GitHub Pages (2 minutes)

1. Initialize git and push to a new GitHub repository:
   ```bash
   git init
   git add index.html styles.css app.js README.md
   git commit -m "Initial PO feeding dashboard"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. In your GitHub repo, go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, pick **`main`** and **`/ (root)`**, then click **Save**.
4. Your live site will be ready in ~1–2 minutes at `https://<your-username>.github.io/<your-repo>/`.
   - Tip: Open it in Safari/Chrome on your phone and tap **Share → Add to Home Screen** for one-tap access.
