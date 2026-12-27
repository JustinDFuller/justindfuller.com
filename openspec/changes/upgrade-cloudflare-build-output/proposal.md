# Upgrade Cloudflare Build Output

## Why

Cloudflare's stable CLI and Wrangler write Build Output v1. In the December 27 publication run, both targets rendered their sites but failed before upload because the publisher looked for the v0 configuration. The current publisher also uses v0 paths to repackage private Workers and read existing rollback archives. [Failed build](https://github.com/JustinDFuller/justindfuller.com/actions/runs/52166778780/job/161314847408) · [Cloudflare release notes](https://developers.cloudflare.com/changelog/post/2026-11-17-release-candidate/)

## What Changes

- Upgrade `cf` and Wrangler together to compatible stable releases, and resume routine Dependabot updates for both when the upgrade ships.
- Validate v1 build output from checkout through deployment, including rebuilding the trusted Worker package for staging and pull request previews.
- Preserve verification and rollback for retained v0 archives and support eligible previews whose pinned branch still emits v0. Existing archive bytes and receipts remain usable.
- Exercise real build output with synthetic content before shipping. Verify production, staging and private preview packaging and the transition from v0 to v1 without exposing vault content.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `obsidian-programming-sync` gains explicit acceptance and rollback requirements for Cloudflare Build Output versions during the migration.

## Impact

The upgrade affects the Cloudflare toolchain and the publisher's artifact validation, trusted Worker packaging and deployment. Production, staging and preview keep their existing content eligibility, destinations, Access protection and serving verification. The migration preserves deployed versions, accepted state, archive checksums and the existing private storage layout.
