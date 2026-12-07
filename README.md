# FLOWERMAN Driver app (first version)

The phone app drivers use on the route: open a stop, check the preset flowers, count returns,
have the store employee sign, take payment, and print the receipt on the Rongta RPP300 (80mm)
Bluetooth printer. Works with no signal; everything is saved on the phone first and sent to the
office when there is signal.

## What it does
- **Route and stops**: today's route is downloaded before leaving (practice route built in). Next stop
  is highlighted; opening another stop asks first. Finished stops move to the bottom with Reprint.
- **Three kinds of stops**
  - Cash store: pays for today's delivery minus last week's returns.
  - Consignment store: pays only for last week's flowers that sold (last week's delivered − returns
    counted today). Two receipts: last week's invoice settled, and today's delivery invoice.
  - Nail salon: rose petals only, no returns, pays now.
- **Locked numbers**: delivered amounts are the preset, behind an Edit button. Amount paid is the
  full amount, behind Edit; any change (or Not Paid) needs a written reason, which prints.
- **Sign, then pay, then print.** The invoice is saved on the phone before it is printed, so a
  printer problem never loses an invoice. Reprint any time.
- **Fix an invoice**: needs a reason, the store signs again, a CORRECTED receipt prints with the same
  number. The old version is kept in the invoice history.
- **Count the money** at the end of the route: bills, coins, checks, money orders vs. receipts.
  Mismatches need a note; recounts need a reason and keep the first count.
- **Holiday colors**: Valentine's (red) and Mother's Day (purple) routes change the app color.

## Invoice numbers
Old paper invoices have 6 digits (e.g. 126197). App invoices have 7 digits starting at 1000001, so
they can never be confused. Each phone gets its own block (default 1000001–1004999). Practice
receipts use P001, P002… and never reach the office.

## Code map
- `src/domain/` business rules (pure, tested): totals, consignment, payments, corrections, money count.
- `src/print/receipt.ts` receipt layout (48 characters per line); `escpos.ts` printer commands;
  `printer.ts` Bluetooth Classic via `@e-is/capacitor-bluetooth-serial`.
- `src/data/db.ts` on-phone storage (IndexedDB via Dexie) and outbox; `sync.ts` sending to the office.
- `src/ui/` screens.
- Every invoice keeps every line (product, delivered, returned, price at that time) forever.

## Run
```
npm install
npm test          # business rules, receipt and storage checks
npm run dev       # try it in a browser (receipts show on screen)
npm run build && npx cap sync android   # then open android/ in Android Studio, or:
cd android && ./gradlew assembleDebug  # needs the Android SDK
```
`node scripts-demo.mjs out.html` makes the one-file browser practice demo. `.github/workflows/android.yml` builds the installable APK on GitHub.

## Not built yet
- Office system (routes, stores, prices, presets, reports) and the office server. The phone already
  speaks a simple sync contract, described at the top of `src/data/sync.ts`.
- Rose petal unit and price are placeholders ($15/bag) until confirmed.

## Office system (server + website)

- `server/worker.ts`: Cloudflare Worker. Phones sync invoices and money counts, download route bundles and get their own invoice-number blocks (header `x-fm-key` = phone code). The office website logs in with `OFFICE_PASSWORD`.
- `server/migrations/`: D1 (SQLite) tables. Every invoice line is kept; corrected invoices replace their lines and keep the old version in the invoice's history.
- `src/office/`: office website (Routes, Stores, Products & prices, Invoices, Money counts, Sales & profit, Phones). Built with `npm run office:build` into `dist-office/`.
- Local: put `OFFICE_PASSWORD=…` and `PHONE_KEY=…` in `.dev.vars`, run `npm run office:build && npm run server:dev`, open http://localhost:8787.
- Deploy: `.github/workflows/office.yml` on every push to main, once the repository has the secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `OFFICE_PASSWORD`. It creates the database on the first run and makes the phone code automatically.
