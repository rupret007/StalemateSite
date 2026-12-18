# Public host acceptance

The production domain and GitHub Pages are independent. A successful Pages publish does not establish protection on the domain. The publish workflow checks Pages strictly and reports the separately operated mirror in its job summary. A manual run is strict on both. To check after the host has pulled main, run these from the checkout with Node 24.

    node scripts/check-hosting.mjs pages
    node scripts/check-hosting.mjs band

Require a clean exit from each. Check the published revision separately. The checks use anonymous GET and HEAD, never follow redirects and log only fixed labels and status. The homepage and branded recovery document must be available, a new missing URL must retain HTTP 404 with branded content, and the harmless docs/hosting-check.txt must return 404. An edge 403 needs review. A 200 for the fixture means the release fails acceptance even if no sensitive file has been demonstrated. Before the host updates, a missing fixture alone proves nothing. Never test production with credentials, private paths or real invite links.

## Apache operator

1. Identify the active HTTPS virtual host, its document root and the update job. Record the current config and last known good artifact. Prefer publishing only the reviewed client artifact, with development files outside the document root. Do not point Apache at the source repository when a clean artifact can be served. Disable directory listings. Retain existing authentication, TLS, file permissions and renewals.
2. For the existing root mirror, have the administrator review the exact rules in the checked-in .htaccess, including all denials and aliases. Put a reviewed, administrator-owned copy of those directives inside the matching Directory block, keeping AllowOverride None. Never Include a writable checkout directly. Require mod_alias. Keep ErrorDocument 404 /404.html as a local path. Check that the effective document root includes 404.html. Avoid a global change to overrides. For a clean package, preserve the valid aliases and local error document in the site configuration. Keep any required public licensing downloads available.
3. Validate syntax with apachectl configtest, rehearse on an isolated host and reload gracefully using the host's normal process. A syntax check alone does not exercise per-request overrides. Run both checks above and verify QR, music, games, Hang Out and the site's existing shortcut. If a CDN is present, verify origin and edge separately and invalidate only affected cached URLs under existing authorization. Never treat a fresh query as evidence of plain-path cache behavior.
4. On regression restore the previously verified config and artifact, rerun the checks and keep public access to development files blocked. If prior disclosure is suspected, review server logs privately and handle any affected credentials through the owner. The fixture covers a single excluded directory and cannot certify other paths or history.

See [Apache overrides](https://httpd.apache.org/docs/2.4/mod/core.html#allowoverride) and [local errors](https://httpd.apache.org/docs/2.4/custom-error.html).

The Pages workflow publishes the allowlist from scripts/package-pages.cjs. Keep the previous room-policy shortcut working. See [the root policy](APACHE_PUBLIC_BOUNDARY.md).
