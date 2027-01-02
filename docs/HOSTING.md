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

## Coordinated Apache transfer

Keep the current pull job unchanged until Jeff and Che agree on a cutover. A merge changes the checkout served by the current job. Do not merge while planning. Never wipe a live directory. Deleting a file or adding it to .gitignore does not stop a later pull from restoring a tracked path.

### What gets published

After the main push passes all six test jobs and the Pages deployment, the job builds dist with `npm run package:pages` and checks every path against scripts/public-files.list. Review additions in that list with their assets. The build must have exactly the listed public files. Preserve licensed source downloads. Omit .nojekyll and join/_headers from Apache. Keep join/config.js, the public relay URL module. Translate the reviewed join/_headers policy into server configuration where applicable. The legacy terms page is generated, not the source template. Run `node scripts/publish-public.cjs` after packaging for offline validation and `node scripts/test-public.cjs` for the local Git rehearsal. The publish job alone needs repository contents write access. It uses the built-in GitHub Actions checkout and requires no personal token. A policy rejection should stop the job.

The destination is **publish-prod**, directory **public/**. Its first commit starts a new history. Later updates fast-forward with a complete replacement tree. Match the source SHA in the commit message against the approved successful Actions run. If the bytes are identical the previous commit can remain current. No PR, branch push other than main, or manual dispatch publishes this branch.

### Stage outside the active document root

1. Keep source and Git metadata outside every served directory. Before the first coordinated merge, review access controls for the existing source mirror and prepare a protected rollback copy. After the publisher succeeds, use a new private directory per site. From there, fetch the reviewed release with the existing read-only repository access. No build tools are needed on Apache.

```sh
set -eu
git clone --single-branch --branch publish-prod --no-checkout https://github.com/rupret007/StalemateSite.git releases.git
cd releases.git
rev=$(git rev-parse origin/publish-prod)
git log -1 --format='%H %s' "$rev"
git ls-tree --name-only "$rev"  # expect only public
# After matching rev with the approved publish commit, in the same shell
git archive --format=tar -o "../$rev.tar" "$rev:public"
mkdir "../$rev"
tar -xf "../$rev.tar" -C "../$rev"
test -s "../$rev/index.html" && test -s "../$rev/404.html"
test ! -e "../$rev/docs" && test ! -e "../$rev/.git"
```

2. For later releases fetch origin publish-prod in the private clone and repeat the checks using a fresh revision directory. Never overlay a source checkout. Stage the extracted directory on an isolated test virtual host. Keep TLS, aliases, licensing routes, authentication and ACME paths working. Review mod_alias and remove any route back to the checkout. Preserve the legacy terms redirect in the current server rules and keep the shared Worker unchanged.
3. In the correct HTTPS virtual host, substitute the actual release path and retain existing access restrictions. Do not include files from the writable checkout.

```apache
ErrorDocument 404 /404.html
<Directory "/replace/with/site/release">
    Options -Indexes
    AllowOverride None
</Directory>
```

4. Run `apachectl configtest`. Test GET and HEAD on the staged host without following redirects. Require 200 for / and /404.html, 404 for /docs/hosting-check.txt, and 404 with the branded recovery page on GET of a fresh missing nested path. Confirm directories without an index do not list files. Exercise /qr/, /tap/, /join/, Andrea sing-along, booking, music, video, games, Hang Out entry and licensing downloads. Check content types and playback including range requests. Listing controls alone do not restrict direct requests.
5. Only in the agreed window, retire the source-root sync for this site, switch the document root or release symlink atomically, and use the host's graceful reload procedure. Run `node scripts/check-hosting.mjs band` from a separate current source checkout with Node 24 and require exit 0 for **each** site. Also run `node scripts/check-hosting.mjs pages` for each mirror. For Rad Dad compare the same plain URLs at origin and through Cloudflare. Use an authorized origin request preserving hostname and TLS, for example `curl --resolve "raddadband.com:443:$ORIGIN_IP" -sSI https://raddadband.com/docs/hosting-check.txt` and repeat without --resolve for the edge. Repeat with GET and the missing route. Use a trusted CA and never disable verification. If origin and edge disagree, check cache headers and coordinate targeted invalidation after origin protection. Require both to pass.
6. If any route fails, stop promotion, point back to the protected prior release outside the new root, restore its known-good configuration, validate and reload. Keep the source mirror disabled and repeat the checks. Record both source and publish revisions with the results.
