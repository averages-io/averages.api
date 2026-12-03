# Admin Panel pages (admin.averages.io)

Static pages for the Admin Panel. The API they talk to is in `src/adminRoutes.ts`.

- `index.html`: sign-in and Branding (logo, display name, accent color, sub-domain).
- `preview.html`: a snapshot of Fullscreen Home with the district's look. It opens from the panel's Preview button.

The pages ship with no data. Served from `admin.averages.io`, `index.html` signs in through
`https://api.averages.io/auth/schoology/admin-start` and saves through `/admin/*`. Opened from anywhere else
(a file, `127.0.0.1`), it talks to nothing, and a demo can pass data to `window.averagesAdmin.load(data)` and
`window.averagesPreview.load(data)`. Next to `wrangler dev`, serve this folder at `http://localhost:8765`.

## Hosting

This folder isn't part of the Worker. Host it as a Cloudflare Pages project:

- Connect this repo.
- Leave the build command empty.
- Set the build output directory to `admin`.
- Add the custom domain `admin.averages.io`.
