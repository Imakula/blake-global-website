# Blake Global (PVT) LTD — GitHub Pages & Supabase Storefront

Official UK-manufactured **VitaBlake** vitamins and nutraceutical supplements platform for Sri Lanka (`HTML / CSS / JavaScript + Three.js 3D + Supabase`).

## Structure
- `index.html`, `product.html`, `checkout.html`, `dashboard.html`, `support.html`, `admin.html`
- `terms.html`, `refund-policy.html`, `privacy-policy.html`
- `styles.css` — Dark/Light mode, 3D scroll reveals, 3D capsule-into-bottle animations, 3D bank emblem, page transition loader, notification radar pulse
- `js/` — `config.js`, `data.js`, `store.js`, `hero3d.js`, `ui.js`
- `assets/` — Optimized `.webp` product & brand images + `favicon.ico`
- `supabase/schema.sql` — PostgreSQL schema for Supabase

## Connecting Live Supabase & Google Sign-In
1. Run `supabase/schema.sql` in your Supabase SQL Editor.
2. Enable **Google** under **Authentication → Providers** and add your GitHub Pages URL (e.g. `https://username.github.io/repo/`) to **Redirect URLs**.
3. Open `config.js` and paste your `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
4. Push to GitHub and enable **Settings → Pages → Deploy from branch (`main` / root)**.

<!-- GitHub Pages deployment trigger test: 2026-12-08 -->
