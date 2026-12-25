# Washbae Commercial

Commercial (hotel) laundry software: inward and outward, delivery challans, month-end GST bills, daily cash bills, ledger, collections, raw materials, salary, rent, EB, cash book, profit and GST reports. Website and Android app. Separate from the retail app, with its own database.

Built by Nithis Veerappampalayam Rajkumar.

## Putting it online (Render)
Open https://dashboard.render.com/blueprint/new?repo=https://github.com/nithisvraja-droid/washbae-commercial, allow Render to read this repository, fill in the two private values and press Apply. `render.yaml` holds the rest.

By hand: build `npm ci --omit=dev`, start `npm start`, health check `/healthz`. Environment:

| Name | What it is |
| --- | --- |
| `MONGODB_URI` | MongoDB Atlas link. The same cluster as the retail app is fine |
| `OWNER_PIN` | The owner's login, 4 to 12 digits |
| `DB_NAME` | Optional. `washbae_commercial` unless set, so it never mixes with retail records |
| `ANDROID_SHA256` | Optional. Play Store signing fingerprint |

Until the first two are set the site shows what is missing.

## How the money is worked out
All in `server/core.js`, in whole paise, with tests. Bill numbers run per financial year without gaps: `WC/26-27/0001` for GST bills, `CB/26-27/0001` for cash bills. A cancelled number stays in the records.

## Trying it on a computer
`npm install`, then `OWNER_PIN=4321 npm run dev` keeps data in memory only. `node tests/demo.mjs http://127.0.0.1:3000` fills it with made-up hotels.

## Checks
`npm test` and `npx playwright test`. GitHub runs both on a real MongoDB at every push, and rehearses restoring a backup.

## Restoring a backup
`MONGODB_URI=... DB_NAME=new_name node scripts/restore.mjs backup.json`, then point the app at that database. Labour PINs are not in backups and must be set again.
