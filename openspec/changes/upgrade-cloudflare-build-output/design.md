# Design

## Context

The publisher hands a checksummed archive from the isolated renderer to trusted upload and deployment jobs. The deployment job also reads archives referenced by accepted state and recovery journals. Production and staging can reactivate an existing Worker version. A native preview rollback can require uploading its previous archive again.

In a temporary checkout, `cf` 1.4.0 and Wrangler 4.177.0 built existing Git content for production, staging and preview. The preview output recorded `isPreview: true` and kept the intended bindings. The staging upload dry run passed, and the preview dry run accepted the new naming flag. These checks exercised the tools before the publisher's archive validation and trusted repackaging.

## Goals and scope

Keep the archive container, checksum, receipts and state references compatible across the toolchain upgrade. Preserve existing target resolution, network isolation, Access checks and recovery rules. Changes to the GitHub `pull_request_target` policy, content eligibility and live deployment verification are outside this migration.

## Decisions

### Validate one Cloudflare format per archive

Resolve the Build Output version from the verified archive entries. Use the existing top-level `accountId` for v0 and `settings.accountId` for v1. Share the resolved version and paths across render, upload, deploy, bootstrap and retained archive verification. Reject unsupported or mixed roots and keep the checks for account, mode, Worker identity, bindings, assets and publication marker. Remove stale generated Build Output before a fresh local build so a v0 directory cannot carry over into a new v1 archive.

### Build trusted private packages in the same format they will deploy

Use the verified render's format when packaging its assets with the trusted Worker. Generate version-specific root configuration from trusted inputs. Recompile and check the trusted module, configuration and image allowlist in the deployment job. Preserve the v0 byte format so older configuration hashes still verify. Keep version-specific output isolated from receipt and storage schemas.

### Select deployment tools from trusted installed dependencies

Pin a compatible stable CLI and Wrangler pair together and test each real CLI invocation offline. Update the preview invocation to pass the name with `--preview-name` on the stable CLI, including the existing Git-only preview path. Keep the existing Wrangler config for delegated builds. Resolve deployment tools from the trusted checkout and keep `--prebuilt` on deployment commands. [Cloudflare CLI docs](https://developers.cloudflare.com/cf/projects/) · [Cloudflare release notes](https://developers.cloudflare.com/changelog/post/2026-12-08-general-availability/)

Use the stable CLI for v1. For a verified v0 preview that needs uploading, use an explicitly pinned v0-compatible CLI from the trusted dependency install. Production and staging roll back through the existing version API after verifying the retained archive. Keeping the old preview uploader narrowly scoped preserves exact bytes and avoids changing the recorded artifact to suit the new tool.

## Risks and trade-offs

- Two preview upload versions remain during the transition. Choose the executable by the verified archive format and install it from the trusted lockfile before credentials are available. The legacy uploader can be retired once supported preview checkouts and recovery references have moved to v1.
- Synthetic preview dry runs verify the command's arguments. A private preview deployment and rollback still need evidence from an approved test target with Cloudflare Access in place.

## Migration plan

1. Merge the version-aware publisher, dependency upgrade and removal of the temporary Dependabot exclusions as one change.
2. After authorization, observe a fresh publication from `main` and verify the production and staging results. Record the preview and rollback evidence on an authorized private test target.
3. If the upgrade fails before promotion, keep the prior accepted deployment. If a v1 artifact has already been accepted, keep v1 archive reading available in any publisher rollback so its receipt remains recoverable.
