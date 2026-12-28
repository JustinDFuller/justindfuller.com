# Design

## Context

The publisher passes a checksummed archive from the isolated renderer to trusted upload and deployment jobs. Production and staging reactivate an existing Cloudflare Worker version for rollback. A native preview rollback uploads its previous archive again.

## Goals and scope

Use the stable toolchain for all uploads. Preserve archive integrity, previously accepted content state, target resolution, network isolation and Access policy checks. The cutover leaves stored archives and live deployments in place.

## Decisions

### Validate Cloudflare Build Output v1

Require a single v1 output tree and a root configuration with `settings.accountId`. Use the v1 paths in build verification and trusted Worker packaging. Keep the existing checks for the account, mode, Worker, bindings, publication marker and asset bytes. Clear stale generated output before a fresh build.

### Verify the serving baseline through its existing receipt

Use the accepted deployment identity, current Access checks, the retained archive checksum and a final serving identity check for previously verified deployments. This path applies only to receipts backed by earlier verification. New candidates and explicit bootstrap archives still pass full v1 validation. Production and staging rollback verifies the archive checksum and uses the existing Cloudflare version API, which reactivates the uploaded version.

### Use the stable upload command for previews

Use `--preview-name` and `--prebuilt` through the installed stable CLI. Any preview archive uploaded for recovery must pass full v1 validation. A failed refresh that would require uploading an older preview records an unverified recovery for operator reconciliation. A preview checkout that still builds v0 fails before upload. [Cloudflare CLI docs](https://developers.cloudflare.com/cf/projects/) · [Cloudflare Worker rollback docs](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

## Migration plan

1. Land the v1 publisher, stable dependencies and removal of the temporary Dependabot exclusions together.
2. After release authorization, verify a fresh main publication for production and staging. Refresh private previews from branches containing the upgrade as needed.
3. Verify an authorized private preview's v1 recovery with synthetic content. Keep v1 validation available if the publisher code itself later needs to roll back.
