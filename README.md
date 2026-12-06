# AirwayLab

[![CI](https://github.com/airwaylab-app/airwaylab/actions/workflows/ci.yml/badge.svg)](https://github.com/airwaylab-app/airwaylab/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL%203.0-blue.svg)](LICENSE)
[![Demo](https://img.shields.io/badge/Demo-airwaylab.app-brightgreen)](https://airwaylab.app)
[![Privacy](https://img.shields.io/badge/Privacy-Data%20Never%20Leaves%20Your%20Device-blueviolet)]()

Free, open-source airway analysis dashboard for PAP therapy users. See what your machine can't show you — flow limitation, breathing instability, oxygen patterns — all in your browser.

[Try the demo →](https://airwaylab.app/analyze?demo) · [Live site →](https://airwaylab.app)

## What it does

AirwayLab reads the raw flow waveform from your ResMed SD card and runs four independent analysis engines — entirely in your browser.

| Engine | What it measures |
|--------|-----------------|
| **Glasgow Index** | 9-component breath shape scoring (skew, flat top, spike, etc.) on a 0–9 scale |
| **WAT (Wobble Analysis Tool)** | FL Score, Regularity (Sample Entropy), Periodicity (FFT spectral analysis) |
| **NED Analysis** | Peak-to-mid inspiratory flow ratio with automated RERA detection |
| **Oximetry Pipeline** | 17-metric SpO2 and heart rate framework from Viatom/Checkme O2 Max CSV |

## Features

- Interactive dashboard with per-night drill-down
- Multi-night trend analysis with per-metric drill-down
- Night heatmap for visual pattern recognition
- Rule-based clinical insights with traffic light thresholds
- Export to CSV, JSON, PDF, and forum-ready text
- Built-in demo mode with realistic synthetic data
- localStorage persistence (30-day history)
- Therapy change date marker for before/after comparison

## Why AirwayLab exists

Your PAP machine collects detailed breath-by-breath data every night. Most of it goes unanalysed. Clinicians typically check AHI and move on, but AHI misses flow limitation, RERAs, and breathing pattern instability — the things that explain why you might still feel exhausted with an AHI under 5.

AirwayLab makes that data visible. It's free because we believe therapy insight should be accessible to everyone. It's open source because we believe you should be able to verify what happens with your medical data. It runs in your browser because your data is yours.

## Privacy first

- **All core analysis happens in your browser** — your sleep data never leaves your device by default
- No cookies, no fingerprinting, no tracking pixels
- Optional server features (AI insights, cloud storage, data contribution) require explicit opt-in consent
- Fully auditable open-source code (GPL-3.0)

## Supported devices

| Device | Status |
|--------|--------|
| ResMed AirSense 10 | ✅ Fully supported |
| ResMed AirCurve 10 (VPAP) | ✅ Fully supported |
| ResMed AirSense 11 | ⚠️ Experimental |

## How AirwayLab Compares

| Feature | AirwayLab | OSCAR | SleepHQ | myAir |
|---------|-----------|-------|---------|-------|
| Price | Free | Free | Free / $150yr Pro | Free |
| Platform | Web (any device) | Desktop | Web + Mobile | Mobile |
| Install required | No | Yes | No | Yes (app) |
| Data stays local | ✅ Yes | ✅ Yes | ❌ Cloud | ❌ Cloud |
| Flow limitation engines | 4 (Glasgow, WAT, NED, Oximetry) | 1 | Basic | None |
| Breath shape scoring | ✅ Glasgow Index | ❌ | ❌ | ❌ |
| RERA detection | ✅ Automated | Manual | ❌ | ❌ |
| Multi-manufacturer | ResMed only | Multi | ResMed focus | ResMed only |
| Open source | ✅ GPL-3.0 | ✅ GPL-3.0 | ❌ | ❌ |

*AirwayLab is designed to complement OSCAR, not replace it.*

## Getting started

### Hosted version

Visit [airwaylab.app](https://airwaylab.app) — no install needed.

### Local development

```bash
git clone https://github.com/airwaylab-app/airwaylab.git
cd airwaylab
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

On a standalone local install (no Supabase, PostHog, or Sentry browser configuration), Chrome or Edge can remember your ResMed OSCAR backup. In **Analyze**, choose **Connect OSCAR Backup** and select `OSCAR20_Data/Profiles/<profile>/<machine>/Backup` (older OSCAR versions use `OSCAR_Data`). Click **Refresh OSCAR Backup** after importing data in OSCAR, or enable **Refresh when Analyze opens**. If permission expires, reconnect manually. Other browsers can use **Select Folder**. Clear local data before configuring cloud features on the same origin if you want to keep those results separate.

After the first scan, refresh analyzes only new or changed therapy nights, including all sessions needed to update an existing night. Unchanged results are reused. If AirwayLab cannot safely index the backup layout, it uses a full scan.

#### Firefox and Safari: run the local OSCAR reader

For automatic refresh in developer mode, set the path to your OSCAR profile’s `Backup` folder in `.env.local`:

```dotenv
OSCAR_BACKUP_DIR="~/Documents/OSCAR20_Data/Profiles/<profile>/<machine>/Backup"
```

Restart `pnpm run dev` (or `npm run dev`) and open [Analyze](http://localhost:3000/analyze). No pairing link is needed. This setting turns on the read-only loopback reader and disables cloud and telemetry in that dev process. Use it only on a trusted machine: other software on the computer can reach the loopback server. **Disconnect** pauses the connection in that browser; remove `OSCAR_BACKUP_DIR` and restart to turn the reader off entirely.

For a production-mode standalone instance, build and start from the project root:

```bash
export NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY=
export NEXT_PUBLIC_POSTHOG_KEY= NEXT_PUBLIC_SENTRY_DSN=
export SUPABASE_URL= SUPABASE_SERVICE_ROLE_KEY=
npm run build
node scripts/oscar-reader.mjs "$HOME/Documents/OSCAR20_Data/Profiles/<profile>/<machine>/Backup"
```

Open the **private pairing link printed in your terminal**, then click **Connect OSCAR Reader**. You can now refresh manually or opt into refresh when Analyze opens. The reader listens only on `127.0.0.1:3125`, serves the selected backup read-only, and sends files only to the local browser. Keep the terminal open; after restarting the reader, use the new pairing link. **Select Folder** still works without the reader.

### Tests

```bash
npm test
```

## Tech stack

- **Framework:** Next.js 14, TypeScript (strict)
- **Styling:** Tailwind CSS + shadcn/ui (with @base-ui/react)
- **Charts:** Recharts 3.8
- **Processing:** Web Workers for non-blocking analysis
- **Testing:** Vitest + Testing Library
- **Fonts:** IBM Plex Sans + JetBrains Mono

## Contributing

Open an issue before submitting large PRs. We especially welcome help with:

- AirSense 11 parser improvements
- Philips Respironics device support
- Additional pulse oximeter formats
- Internationalisation (i18n)

## Support AirwayLab

If AirwayLab helps you understand your therapy data:

- ⭐ **Star this repo** — it helps others discover the project
- 🐛 **Report bugs** — [open an issue](https://github.com/airwaylab-app/airwaylab/issues)
- 💬 **Share your results** — post on [r/SleepApnea](https://reddit.com/r/SleepApnea) or [ApneaBoard](https://apneaboard.com)
- 🔧 **Contribute** — PRs welcome, especially for device support

## Community

- [ApneaBoard Forum](https://www.apneaboard.com/)
- [r/SleepApnea](https://www.reddit.com/r/SleepApnea/)
- [r/CPAP](https://www.reddit.com/r/CPAP/)

## License

GPL-3.0. See [LICENSE](LICENSE).

The Glasgow Index engine is based on [DaveSkvn's Glasgow Index](https://github.com/DaveSkvn/GlasgowIndex) (GPL-3.0).

## Disclaimer

AirwayLab is **not** a medical device. It is **not** FDA or CE cleared. All analysis is for **informational and educational purposes only**. Always discuss results with your sleep physician before making therapy changes.
