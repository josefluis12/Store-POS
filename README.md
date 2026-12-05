# Jumpspark POS

Modern desktop Point of Sale for a single register or a LAN of networked tills. Version **2.0** rebuilds the original Electron app on a secure, maintainable stack.

## Features

### Till
- Barcode scan / search (Enter to add)
- Category filter chips
- Product tiles with photos, price, and stock status
- Cart with quantity controls, discount, and tax
- Customer picker with quick-add
- Hold / resume sales
- Cash payment pad with Philippine bill shortcuts (₱20–₱1,000) plus Exact
- Card payment (exact tender)
- Change / still-due display
- Printable receipt

### Catalog
- Products and categories
- Product setup with selling price and inventory tracking; products start with zero stock
- SKU and unique barcode lookup for scanner-based checkout
- Supplier deliveries are received under Purchasing, through a purchase order or as a direct receipt; both update stock and moving-average cost
- Opening valuation, count adjustments, pull-outs, write-offs, and searchable history live under Stock adjustments
- Supplier records, purchase orders, and receiving receipts update stock and moving-average cost
- Location-level balances, location-specific tills, and linked stock transfers preserve the store-wide quantity and value
- Pull-outs record a reason and reduce quantity and inventory value at the current average cost; products with stock or any transaction history are archived instead of deleted
- Photo picker (local upload + Pexels download to a local media library)
- Multi-select removal deletes products without history and archives products with history

### Sales
- Transaction history filtered by date range, cashier, till, and status (paid / held / voided)
- Item-level returns and sale voids with reason, refund tender, cashier, and optional stock restoration; cash refunds are reconciled against the shift that pays them
- Register shifts with opening float, cash in/out, refund tender tracking, counted cash, and variance

### Reports
- Date-range profitability plus sales, register-session variance, discount/approval, returns/voids, inventory, purchasing, and customer reports
- Reports can be filtered by location, cashier, and till where those dimensions apply, and exported to CSV
- Product-specific reorder levels highlight low stock in the till and inventory report

### Customers & Team
- Customer records
- Staff accounts with separate permission flags for catalog, sales, reports, discounts, refunds, voids, and manager exception approvals
- Managers can approve a cashier's restricted discount, refund, or void with their username and password; approvals are recorded in activity history

### Settings
- Store identity (name, address, contact, logo, receipt footer)
- Automatic daily backups, manual backup downloads and restore, activity history, and CSV exports
- Currency symbol and optional tax
- Operating mode (Standalone / Network Server / Network Terminal)
- Till number
- Pexels API key for catalog photos

## Tech stack

| Layer | Technology |
|--------|------------|
| Desktop shell | Electron 33 (contextIsolation, preload bridge — no `nodeIntegration`) |
| UI | React 18 + TypeScript + Vite 6 |
| API | Express |
| Auth | JWT + bcrypt |
| Database | SQLite via **sql.js** (no native build toolchain required) |
| Installer | electron-builder (Windows NSIS, macOS DMG/ZIP) |

## Requirements

- Node.js 18+ (20 LTS recommended)
- macOS for the packaged Mac app; Windows for the packaged Windows installer (`npm run dist`)
- `npm run dev` works wherever Electron runs

## Quick start

```bash
npm install
npm run dev
```

Default login:

| Username | Password |
|----------|----------|
| `admin`  | `admin`  |

New installations use the Philippine peso symbol (**₱**). Existing installations that still have
the original `$` default are migrated to **₱** on startup; custom currency symbols are kept. On the
first startup with this update, saved product and sales amounts are converted from US dollars using
the BSP reference rate of **₱63.696 per US$1** from 20 November 2026. A backup is saved beside the
database as `pos.sqlite.pre-peso-usd-to-php-2026-11-20.bak`. [BSP reference rate](https://www.bsp.gov.ph/Statistics/sdds/sdds.aspx).

Change the admin password after first login in a production deployment.

### Till shortcuts

| Key | Action |
|-----|--------|
| **Enter** | Add scanned / searched item |
| **F2** | Open payment (charge) |
| **F4** | Held sales |
| **Esc** | Close payment modal |

## Operating modes

Configure under **Settings → Register**. Restart the app after changing mode.

| Mode | Behavior |
|------|----------|
| **Standalone** | Local API + SQLite on this PC (`127.0.0.1:8001`) |
| **Network Server** | Same database, API bound to `0.0.0.0:8001` so other tills can connect |
| **Network Terminal** | No local DB; connects to the server IP you enter |

Typical LAN setup:

1. On the back-office / main PC → **Network Server**, note the LAN IP shown in Settings.
2. On each till PC → **Network Terminal**, set **Server IP** to that address, assign a unique **Till number**.
3. Restart both apps.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Vite + Electron (development) |
| `npm run build` | Production UI build into `dist/` |
| `npm start` | Electron against an existing build / config |
| `npm run smoke` | API + LAN smoke tests |
| `npm run dist` | Build UI and create Windows installer |
| `npm run dist:mac` | Build a Mac app for the current Mac's processor, as DMG and ZIP |
| `npm run dist:mac:x64` | Build a Mac app for Intel Macs, as DMG and ZIP |
| `npm run dist:mac:arm64` | Build a Mac app for Apple silicon, as DMG and ZIP |

Installer output:

```text
release/Jumpspark POS Setup 2.0.0.exe
```

Mac build output is written to `release/`. Run the Mac build command on a Mac; it creates a `.dmg` installer and a `.zip` containing the `.app`. `dist:mac` uses the current Mac's processor architecture. The x64 and arm64 commands let you build the other architecture as needed.

Unsigned builds are suitable for local use. For distribution to other Macs without Gatekeeper warnings, sign the app with an Apple Developer ID certificate and notarize it.

## Project layout

```text
electron/          Main process + secure preload (window.pos)
server/            Express API, sql.js database, route modules
  routes/          inventory, categories, customers, users, settings,
                   transactions, media
src/               React UI
  pages/           Till, Catalog, Sales, Settings, Login
  components/      Payment pad, photo picker, customer select, …
  layout/          App shell / sidebar
  api/client.ts    HTTP client
scripts/           Smoke tests
build/             App icons for the installer
public/favicon.ico Packaged favicon
```

Data and uploads live under Electron **userData** (not in the repo), so uninstalling may leave a database folder depending on OS settings.

## API overview

Local API base (standalone): `http://127.0.0.1:8001/api`

| Area | Examples |
|------|----------|
| Auth | `POST /users/login` |
| Catalog | `/inventory/products`, `/categories/all` |
| Sales | `POST /new`, `GET /by-date`, `GET /on-hold` |
| Media | `/media/library`, `/media/pexels/search` |

Authenticated routes expect `Authorization: Bearer <token>`.

## Security notes

- Renderer has no Node integration; privileged actions go through the preload bridge.
- Change default `admin` credentials before real use.
- Prefer Network Server only on a trusted LAN; put a firewall in front for wider exposure.
- Pexels key is stored in settings on the server machine — treat it like a secret.

## Troubleshooting

| Issue | What to try |
|-------|-------------|
| Blank window / `window.pos` missing | Use Electron via `npm run dev`, not a plain browser tab |
| Terminal cannot reach server | Same LAN, correct server IP, mode = Network Server, port **8001** open |
| Sales history empty | Date filters use local time; default range is month start → end of today |
| Media library 404 after code changes | Restart Electron so the API process reloads new routes |
| Native module / SSL build errors | This project uses **sql.js** deliberately to avoid `better-sqlite3` compile issues |

## License / authorship

Desktop POS application maintained for store use. See repository history for contributors to the original and 2.0 rewrite.
