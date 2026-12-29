# Apex

Your road to race day: a training plan, a countdown and a journal. Plain HTML, CSS and ES modules, with no build step.

- **Plan:** load your training plan as a CSV (one row per day, or per session on days with more than one). The app shows today's sessions, a month calendar coloured by type of day, and every day's details: targets, fueling, strength, Plan B and coach notes. When the plan changes, load the new file; it replaces the old one and journal entries are kept. To change only some days, use **Update dates** with a CSV of just those dates.
- **Today:** a countdown to the goal race, today's sessions (each one numbered, with the break between them), the next few days, this week, and today's journal.
- **Journal:** how the body is (sleep, energy, legs), how each workout felt, headspace for the next race, and notes, with a trend line.
- **Journey:** the whole season drawn as a route (planned hours per week, coloured by phase, flags for races), the phases in order and the key days ahead.

- **Fuel:** a sister app for meals, groceries and recipes. The yellow **Fuel** switch grows it out of the button; **Train** goes back. Today's meals with calories and macros against the day's target, the grocery list for each shopping trip by aisle, the recipes (search, scale servings, tick off steps, next batch cook), and the whole plan as a calendar, all from a nutrition CSV. Shopping days are the dates the CSV puts grocery rows on, so the interval is whatever you asked for when generating the plan. Format, template and a prompt to generate one: [`docs/nutrition-plan.md`](docs/nutrition-plan.md).

Guests can use Today and Fuel with everything saved in the browser. Signing in (email magic link via Supabase) syncs the plan and journal across devices and opens the other pages.

## Plan CSV

Needs `Date` (YYYY-MM-DD) and `Workout`. The app also reads, when present: `Week`, `Week_Start`, `Phase`, `Week_Type`, `Day_Type`, `Venue`, `Hrs_Outdoor`, `Hrs_Indoor`, `Intensity`, `Fueling`, `Strength`, `Alt_If_Recovery_Lacking`, `Bad_Weather_Indoor_Plan`, `Coach_Comments` (sections like `WHAT: ... | FOCUS: ...`) and `Notes`.

### More than one session a day

A day can hold several sessions, listed in order, each logged on its own in the journal:

- **Rows that share a date** are that day's sessions, in file order. An optional `Session` column orders them (a number) or names them (`Ride`, `Gym`), and an optional `Time` column (`AM`, `6:00`) is shown next to each.
- **A lift in `Strength`** (text starting `LIFT`, `DELOAD LIFT`, `Strength`, `Gym` or `Weights`) becomes its own session after the ride, e.g. `LIFT A - Lower (about 50 min, AFTER the bike, >=4 h later): squat 3x8; ...`. The parenthesis gives its length and the break before it; `LIFT:` coach notes move to it. Anything else in `Strength` (e.g. `No lifting this week`) stays a note on the ride.
- **A workout written in parts** (`Part 1 ... Part 2 ...`, `Session 1 ... Session 2 ...` or `AM: ... PM: ...`) becomes one session per part. `..., then <break>, Part 2` is shown as the break between them, `Fueling` segments starting `Part 2:` go to that part, and Plan B, bad weather and coach notes are shown once for every part.

Hours are the day's total riding. On those days the journal saves a feel and a note per session in `journal.sessions`, plus the day's average feel in `workout_feel`. Projects set up before this need `supabase/schema.sql` run again (it adds the column); until then the app saves without it.

### Changing only some dates

**Update dates** (on the Plan page, next to **Load new plan**) takes a CSV with just the days that change, in the same format (`Date` and `Workout` needed). Every date in that file replaces all of the plan's rows for that date, so a day can go from one session to two or back. Dates the plan doesn't have yet are added, and every other day stays as it was. Columns that are only in the update are added to the plan. If the update leaves out `Week`, `Week_Start`, `Phase` or `Week_Type`, the changed days keep the plan's values. A date past the end of the plan takes the phase before it. The toast lists what changed and has an **Undo**.

`Day_Type` sets the colour (rest, easy, endurance, threshold, intervals, test, rehearsal, race, strength); on a day with several sessions the hardest one sets it. The goal race is the `NATIONALS` day, or otherwise the last race.

## Workouts on MyWhoosh (via Intervals.icu)

Every ride in the plan is sent to your Intervals.icu calendar as a structured workout, and Intervals.icu sends the next 7 days to MyWhoosh (and Zwift, Garmin, Wahoo) ready to ride with one click. Once connected it runs by itself: loading a plan, **Update dates** and **Undo** all resend the rides from today on; changed days are updated and days no longer in the plan are removed. Only events Apex created are touched.

Setup (once):

1. Run `supabase/schema.sql` again (adds `intervals_links`) and deploy the function: `supabase functions deploy intervals-sync --no-verify-jwt` (the function checks the sign-in itself).
2. In MyWhoosh (5.2.0 or later): Profile → Connections → Intervals.icu → Connect, then authorise MyWhoosh in Intervals.icu. Set the same FTP in Intervals.icu and MyWhoosh: targets go as % of FTP.
3. In Apex: Profile → Intervals.icu → MyWhoosh, paste the API key (Intervals.icu → Settings → Developer Settings) and **Connect**. The plan goes out straight away.

What is sent: rides only. Rest, lift/gym and race days (`Race`, `Nationals`, `Gran Fondo`, `E-Fondo`, or `Venue` `Event`) are not. Each ride is fitted to `Hrs_Indoor`, the trainer time.

The converter reads the `Workout` text as plans already write it. [`samples/training-plan-template.csv`](apex-athlete/samples/training-plan-template.csv) (the **Template** button on the Plan page) has a row for each rule, explained in its `Notes` column:

- Blocks are separated by ` · `. `WU` starts the warm-up and `CD` the cool-down.
- A block is a length, `@`, then a target with % of FTP in brackets: `2h35 @ 180-228 W (56-71%)`, `60 min @ <176 W (55%)`. Lengths: `45 min`, `30 s`, `2h`, `1h30`, `50-65 min` (the middle). Text after the first comma (`climbs ≤239 W`, `flat`, `incl. …`) is not sent.
- Repeats: `3×20 min @ … (89-94%), 5 min @ … (50%) between` (also `3 min easy between`, `full recovery between`). Sets: `4×(13×30 s @ … (115-121%) / 15 s @ … (50-60%)), 3 min @ … between`.
- Ramps: `building 148→223 W (46→70%)`. Efforts inside a block: `… with 3×1 min @ … (105-120%)`, `…, last 10 min 3×1 min @ ~318 W (100%)`.
- `to 2h30 total` runs until that time from the start; `(2h on the trainer)` after it wins. `optional …` blocks are left out.
- Watts with no % (`700+ W`) use the plan's FTP. `20 min max` goes at 102-108%: turn ERG off for it.

For anything else, add a **`Steps`** column in Intervals.icu workout syntax; it is sent as written instead. After each send, Apex lists any ride it couldn't read.

## Layout

```
apex-athlete/          the app (deployed to Vercel as `apexathlete`)
  index.html
  app.js               state, routing, auth wiring
  config.js            Supabase URL + publishable key
  styles.css
  lib/                 supabase client, data store (guest/cloud), saved copy on the device (cache.js),
                       plan and nutrition parsers, workout converter + Intervals.icu link,
                       motion, touch gestures, utils
  vendor/              supabase-js and the used lucide icons, built by tools/build-vendor.sh
  components/          one file per view, plus shared session, journal form and season route
  samples/             training plan and nutrition plan CSV templates
tools/build-vendor.sh  rebuilds vendor/ (after a version change or a new icon)
supabase/schema.sql    tables + row level security
supabase/functions/    intervals-sync: sends planned rides to Intervals.icu (holds the API key)
docs/                  design notes
```

## Fast start

A launch doesn't wait on the network:

- **App files** come from the phone's copy (service worker, stale-while-revalidate). A new deploy shows up on the launch after the one that fetched it.
- **Your data** opens from the copy saved on the device at the last launch (IndexedDB, cleared on sign-out), then refreshes in the background and redraws only if something changed. The plan and nutrition CSVs are downloaded again only when their `csv_hash` (a generated column, see `supabase/schema.sql`) changes; a project without the column downloads them every time, as before. Pull down at the top of a page to refresh by hand. Offline, the saved copy stays on screen with the sync banner.
- **No third-party CDNs** at launch: supabase-js and the icons are in `vendor/`, every module is preloaded in `index.html`, and the font no longer holds up the first screen. When adding a file, list it in `index.html` (modulepreload) and in `SHELL` in `sw.js`.

## Gestures

On a phone, swipe the page left or right to move between the tabs of Train or Fuel (calendars and the grocery trip keep their own swipes), and pull down at the top of a page to refresh.

## Setup

1. Create (or restore) a Supabase project and run `supabase/schema.sql` in its SQL editor.
2. Put the project URL and publishable key in `apex-athlete/config.js`.
3. In Supabase → Authentication → URL Configuration, add your site URL (e.g. `https://apexathlete.vercel.app`) and `http://localhost:8080` as redirect URLs.

4. In Supabase → Authentication → Emails → Magic Link, add the code to the template (for example `Or enter this code: {{ .Token }}`). The installed phone app keeps its own storage, so on iPhone the link signs in Safari rather than the app; the code signs in the app.

## Install on a phone

Apex is a Progressive Web App (`manifest.webmanifest`, `sw.js`, `icons/`). Open the site, then:

- **iPhone:** Safari → Share → Add to Home Screen.
- **Android:** Chrome → menu → Install app.

It opens full screen, and the app shell loads offline. The service worker fetches app files from the network first, so a deploy shows up on the next launch. Bump `VERSION` in `sw.js` when you add or rename files.

## Run locally

```bash
npx serve apex-athlete -l 8080
```
