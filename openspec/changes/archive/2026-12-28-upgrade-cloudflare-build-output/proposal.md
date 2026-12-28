# Upgrade Cloudflare Build Output

## Why

Cloudflare's stable CLI and Wrangler write Build Output v1. The December 27 publication jobs rendered both sites, then failed when the publisher looked for v0 configuration. [Failed build](https://github.com/JustinDFuller/justindfuller.com/actions/runs/52166778780/job/161314847408) · [Cloudflare release notes](https://developers.cloudflare.com/changelog/post/2026-11-17-release-candidate/)

## What Changes

- Use one stable Cloudflare toolchain for all builds and deployments. Resume routine Dependabot updates.
- Require v1 output for every upload, including private preview deployment and recovery. Previews from branches with the old tools need to be refreshed from upgraded code.
- Keep production and staging rollback by Cloudflare serving version. Previously verified receipts can establish the deployment baseline without unpacking their archives.
- Exercise real v1 artifacts with synthetic content in hosted CI.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `obsidian-programming-sync` requires v1 build output and defines how existing serving deployments and preview rollback work during the cutover.

## Impact

The upgrade affects dependencies, archive validation, trusted Worker packaging and deployment recovery. Existing source state and saved receipts carry forward. An older preview archive cannot be uploaded by the upgraded publisher.
