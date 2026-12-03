# Admin Panel pages (admin.averages.io)

Static pages for the Admin Panel. The API they talk to is in `src/adminRoutes.ts`.

- `public/index.html`: sign-in at `/` and the panel (Branding: logo, display name, accent color, sub-domain) at `/app`. The Worker serves the same page for both (`not_found_handling: single-page-application`).
- `public/preview.html`: a snapshot of Fullscreen Home with the district's look. It opens from the panel's Preview button.

The pages ship with no data. Served from `admin.averages.io`, `index.html` signs in through
`https://api.averages.io/auth/schoology/admin-start` and saves through `/admin/*`. Opened from anywhere else
(a file, `127.0.0.1`), it talks to nothing, and a demo can pass data to `window.averagesAdmin.load(data)` and
`window.averagesPreview.load(data)`. Next to `wrangler dev`, serve this folder at `http://localhost:8765`.

## Hosting

`averages-admin` is a Worker with only static files (`public/`) and no code. It is separate from averages-api and is
deployed by hand. `public/_headers` sets the security headers. Its custom domain, `admin.averages.io`, makes
Cloudflare create the DNS record and certificate. To deploy:

```
cd admin
npx wrangler deploy
```

Workers Builds deploys only averages-api, and only the repo root, so pushing changes here doesn't redeploy the
pages. Run the command above after you change them.
