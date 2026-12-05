# Steve Jarman Livestock Transportation: Haul Log

A phone app for tracking livestock loads: photos and video stamped with time, date and GPS,
pickup / staged / handoff / delivered / paid steps, price by quote or rate per mile, and
earnings totals. Works with no signal; backs up to Supabase when signed in.

- The live site is the `docs/` folder, served by GitHub Pages (Settings → Pages → main, /docs).
- To rebuild after a change: `npm install`, then `npm run build`.
- Online backup: create a Supabase project, run `supabase/setup.sql` in its SQL editor,
  put the Project URL and publishable key in `.env` (see `.env.example`), and rebuild.

## Put it on the phone's home screen
Open the web address in Chrome (Android) → menu ⋮ → **Add to Home screen**.
On iPhone: Safari → **Share** → **Add to Home Screen**.
