# Admin Panel

The Admin Panel lets a school district give Averages.io its own look and its own web address. It lives at
**[admin.averages.io](https://admin.averages.io)**.

A district's System Admin signs in with Schoology and sets:

| Setting | What it does | Required? |
| --- | --- | --- |
| **Logo** | Replaces the Averages.io logo in the top-left corner of Fullscreen. PNG, JPEG or WebP, up to 1 MB and 4096 px a side. | No |
| **Display name** | Replaces "Averages.io" next to the logo in Fullscreen. Two parts with a fixed dot, like `Lincoln.hs` (up to 8 + 4 letters, digits or hyphens). | No |
| **Accent color** | Replaces the app's accent color (buttons, links, highlights). | No |
| **Sub-domain** | The district's own address, `<name>.averages.io`, e.g. `lincoln.averages.io`. | Needed for the rest to show |

Every setting is optional. Anything left unset uses the normal Averages.io look. Settings apply to everyone in the
admin's Schoology school (the district-level organization Schoology reports for the account).

## Who can sign in

Only a district **System Admin**. After Schoology sign-in, the API reads the account's role from Schoology
(`/users/me` → `/roles/{id}`) and lets it in only when the role:

- is a faculty role (`faculty = 1`);
- isn't a building-level role (`role_type` other than 2);
- has the whole title "System Admin" or a district's renamed version of it: "Admin", "Administrator",
  "District Admin", "System Administrator", and so on. Titles like "Administrative Assistant", "Admin Aide" or
  "Course Admin" don't count.

Teachers, students, parents and school-level admins see "This account can't manage your district."

The panel uses the same Schoology app key as the student app (the averages.io App Center listing is marked for all
users), so a district doesn't install anything extra.

## How students see it

1. The district claims a sub-domain, e.g. `lincoln.averages.io`.
2. A student in that district who signs in at app.averages.io is sent to `lincoln.averages.io` straight away, before
   anything else loads. A student who goes to app.averages.io later, while still signed in, is sent there too.
3. On the district's sub-domain the app shows the district's logo, display name and accent color.
4. Only on a district sub-domain, the student gets one switch, **Use School Branding**, which turns the whole
   district look on or off for them. It's on by default.

Students outside the district who open its sub-domain are sent to their own district's address, or to
app.averages.io if their district has none.

The student-app side (steps 2–4) is in the [averages.io](https://github.com/averages-io/averages.io) repo:

- `worker/index.js` `siteRedirect` sends students to the right address before any page loads. It uses the
  `averages_home` cookie the API sets at Schoology sign-in and from `GET /branding/mine`, and checks
  `GET /branding/site/<name>` that the address is still claimed.
- `public/js/averages-brand.js` (on every page) applies the look, keeps it on the device so pages draw with it
  straight away, and sends a student who signed in before their district had an address to it.
- "Use School Branding" is `schoolBranding` in the student's synced settings (`averages_settings_options`), so it
  follows them to every device.
- Signing in and out always happens on app.averages.io; a district's address sends signed-out students there.
- OneDrive: Microsoft only accepts sign-in return addresses registered in the Microsoft app. Add
  `https://<name>.averages.io/auth/microsoftgraph` there for each district address, or OneDrive won't connect on it.

## Using the panel

- **Sign in.** Pick "Sign in with Schoology", find your district, approve on Schoology's page. You come back to
  `admin.averages.io/app`. The district you used last is offered first next time.
- **Branding.** Upload a logo (cropped in the browser), type a display name, pick an accent color. Each one saves on
  its own and can be reset to the default.
- **Sub-domain.** Type a name and claim it. The name must be 3–30 characters (`a–z`, `0–9`, hyphens, no hyphen at
  either end, no `--`), and not a reserved or look-alike name (`api`, `admin`, `login`, `schoology`, `google`, …).
  Names with profanity, slurs or other harmful language are refused too (the same filter covers display names).
  - **Change** it any time. The old name is held for your district for 15 minutes, so you can switch back.
  - **Revert** goes back to no sub-domain (the name is held the same way). The look stops showing to students.
  - A district holds at most one released name at a time.
- **Preview** opens a sample student Home page (made-up grades and classes) with your look on it. It's greyed out
  until you have a sub-domain.
- **Sign out** from the menu. You're also signed out:
  - when you close the panel's tab: a new tab always starts at sign-in, and the API ends a closed tab's session
    within 5 minutes;
  - 8 hours after signing in, whatever you do.

## How it works

```
admin.averages.io  (static pages: admin/public/)
   │  sign in ──► api.averages.io/auth/schoology/admin-start ──► district's Schoology ──► app.averages.io/auth/schoology/callback
   │                                                                                          │ (admin sign-in cookie present → admin flow)
   │  ◄──────────────────────────── admin.averages.io/app ◄─── role check, admin session cookie set
   │
   └─ /admin/*  (session + Origin check) ──► AdminStore Durable Object ("directory", US jurisdiction)

<district>.averages.io  (student app) ──► GET /branding/site/<name>  (public: the look, or 404)
```

### Pieces

| Where | What |
| --- | --- |
| `admin/public/index.html` | The panel: sign-in and Branding. Talks to the API only when served from admin.averages.io; anywhere else it's a demo that sends nothing. |
| `admin/public/preview.html` | The Preview page, with made-up student data built in. Reads the look to show from the panel (same-site `localStorage`). |
| `admin/public/_headers` | Security headers and the CSP for admin.averages.io. |
| `admin/wrangler.jsonc` | The `averages-admin` Worker (static files only) on the admin.averages.io custom domain. |
| `src/adminRoutes.ts` | Admin sign-in, the `/admin/*` panel routes, and the public `/branding/*` routes. |
| `src/admin.ts` | Rules: the role check, sub-domain names, logo checks, cookies, session limits. |
| `src/wordFilter.ts` | The profanity and harmful-language filter for sub-domains and display names. |
| `src/adminStore.ts` | `AdminStore` Durable Object: branding, logos, sub-domain claims and holds. |
| `test/admin.test.ts` | Tests against a fake Schoology and a fake Durable Object (part of `npm test`). |

### API

Panel routes need the admin session cookie; changes (`PUT`/`DELETE`) also need `Origin: https://admin.averages.io`.

| Route | Does |
| --- | --- |
| `GET /auth/schoology/admin-start?domain=` | Starts sign-in at the district's Schoology (only listed Schoology addresses). |
| `GET /admin/me` | The district, its look and sub-domain. |
| `PUT /admin/branding` | `{ name?, color?, logo?, logoName? }`; `null` resets a field. |
| `GET /admin/subdomain/check?name=` | Whether a name can be claimed. |
| `PUT /admin/subdomain` / `DELETE /admin/subdomain` | Claim or change / revert. |
| `GET /admin/alive` | The open panel checks in every minute; keeps the session going. |
| `DELETE /admin/session` | Sign out. |
| `GET /branding/site/:name` | Public: `{ domain, name, color, logo }` for a claimed sub-domain, or 404. |
| `GET /branding/mine` | The signed-in student's district look, if it has a sub-domain. |
| `GET /branding/logo/:school/:v` | The logo image. Public only while the district has a sub-domain. |

### Security

- **Admin session.** `__Host-averages_admin`: HttpOnly, Secure, SameSite=Lax, sealed with AES-GCM. It holds the
  admin's Schoology user id, school id and district name, never a Schoology token. Limits: 8 hours from sign-in,
  and 5 minutes without a check-in.
- **District identity.** The district always comes from the sealed session, never from the browser, so one
  district can't change another's settings.
- **CSRF and CORS.**
  - Panel changes require the panel's exact `Origin`.
  - admin.averages.io can read only `/admin/*`, `/branding/*` and `/config/*`, never students' data.
  - District sub-domains can read only the public `GET /branding/site/*`.
- **Sign-in.**
  - The OAuth request token is tied to a short-lived sealed cookie and checked in constant time.
  - The admin and student flows can't mix.
  - `domain=` must be a known Schoology address, so it can't be used as an open redirect.
- **Logos.**
  - The type is checked from the file's own bytes; SVG isn't accepted.
  - Pixel size is capped.
  - JPEG metadata (EXIF/GPS) is stripped.
  - Logos are served with `nosniff`.
  - Upload bodies are cut off at 1.5 MB, even without `Content-Length`.
- **Sub-domains.**
  - Names follow strict rules, plus reserved and look-alike lists.
  - A profanity and harmful-language filter (`src/wordFilter.ts`) checks sub-domains and display names. It catches
    look-alike characters (`sh1t`), run-together words (`lincolnfuck`) and repeated letters, while letting real places
    through (Essex, Scunthorpe, Milford, Butte). The word list stays on the server.
  - Claims go through one Durable Object, so two districts can't take the same name.
  - A district holds at most one released name at a time.
- **Rate limits.** Admin sign-in uses the sign-in limit; the panel and `/branding/*` use the data limit.
- **Off switch.** The `admin-panel` flag in Flagship turns all of it off (the routes answer `feature_off`).

## Deploying

- **API:** merging to `main` deploys `averages-api` with Workers Builds (`npx wrangler deploy`).
- **Panel pages:** `cd admin && npx wrangler deploy` (deployed by hand; not part of the API build).
- **District addresses** need a proxied wildcard DNS record `*` and a `*.averages.io/*` route on the student app's
  Worker (`averages-io`). Custom domains (`app`, `api`, `admin`) take priority over the route; any other proxied
  name (for example `www`) needs its own route set to no Worker, so the wildcard doesn't catch it.

## Running it locally

```sh
npx wrangler dev --persist-to <short path>          # API on http://localhost:8787
python demo/serve.py averages.api/admin/public       # panel on http://localhost:8765
```

On `localhost:8765` the panel talks to `localhost:8787`. Opened as a file, or anywhere else, it's a demo that saves
nothing.
