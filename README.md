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
| `SHOP_ADDRESS`, `SHOP_PHONE`, `SHOP_GSTIN` | Optional. Fill the business details in Settings if they are empty |
| `SETUP_ONCE` | Optional. A private JSON list of items, hotels and rates, loaded once at start. It fills only what is missing. See `server/setup.js` |
| `ANDROID_SHA256` | Optional. Play Store signing fingerprint |

Until the first two are set the site shows what is missing.

## How the money is worked out
All in `server/core.js`, in whole paise, with tests. Bill numbers run per financial year without gaps: `WC/26-27/0001` for GST bills, `CB/26-27/0001` for cash bills. A cancelled number stays in the records.

## Trying it on a computer
`npm install`, then `OWNER_PIN=4321 npm run dev` keeps data in memory only. `node tests/demo.mjs http://127.0.0.1:3000` fills it with made-up hotels.

## Checks
`npm test` and `npx playwright test`. GitHub runs both on a real MongoDB at every push, and rehearses restoring a backup.

## Backups
Every night the app copies everything, reads the copy back to check it, and keeps two weeks of nights and the first copy of each month for a year (Settings, Backup). `.github/workflows/nightly.yml` wakes the sleeping server for this. For a copy outside the database too: press Set up there, and add the key as the repository secret `BACKUP_KEY`. The encrypted copies are then under Actions, Nightly backup, for 90 days.

## Restoring a backup
For a copy from GitHub, unzip it and also give `BACKUP_KEY=...`; the file ends in `.json.gz.enc`.

`MONGODB_URI=... DB_NAME=new_name node scripts/restore.mjs backup.json`, then point the app at that database. Labour PINs are not in backups and must be set again.

## The two phone apps
`android/` makes both: `APP_KIND=staff` gives Washbae Staff (pickup and delivery), `APP_KIND=owner` gives Washbae Owner. GitHub builds them when `android/` changes and puts them on the website: `/get`, `/staff.apk`, `/owner.apk`. Each app refuses the other's PIN. With the secret `ANDROID_KEY_PASSWORD`, running "Android app" by hand also makes the two Play Store files.
