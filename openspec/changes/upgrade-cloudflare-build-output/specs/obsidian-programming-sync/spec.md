# Spec Delta

## ADDED Requirements

### Requirement: Publication validates versioned Cloudflare build output

The publisher SHALL accept Cloudflare Build Output v1 for new builds and validate the exact output before deployment. It SHALL validate supported v0 output from an eligible preview's pinned code or a previously verified publication. It SHALL reject mixed, unsupported or inconsistent output before deployment or accepted-state promotion.

#### Scenario: Updated code builds for production, staging or preview

- **WHEN** the pinned checkout and Cloudflare tools produce v1 output
- **THEN** the publisher SHALL verify its account, target configuration, publication marker and assets before deployment, and SHALL preserve the trusted Worker verification for staging and previews

#### Scenario: An eligible preview still uses the old build tools

- **WHEN** the pinned preview checkout produces valid v0 output
- **THEN** the publisher SHALL apply the existing private preview and trusted Worker checks and deploy the exact verified artifact using tools that support its format

#### Scenario: Build output is ambiguous or inconsistent

- **WHEN** the archive contains both v0 and v1 output, uses an unsupported version, or fails an existing target or artifact integrity check
- **THEN** the publisher SHALL reject the artifact before it can replace the serving deployment and SHALL report a safe failure category

### Requirement: Retained archives remain recoverable across the upgrade

The publisher SHALL verify retained v0 and v1 archives against their original checksums and receipts. The migration SHALL preserve retained archive bytes and SHALL support existing production, staging and preview recovery paths while verified v0 archives remain in use.

#### Scenario: A production or staging v1 deployment must roll back to v0

- **WHEN** recovery selects a prior verified v0 deployment
- **THEN** the publisher SHALL verify its unchanged archive and receipt and restore the prior serving version through Cloudflare's existing version rollback path

#### Scenario: A private preview v1 deployment must roll back to v0

- **WHEN** recovery requires re-uploading the prior verified v0 preview
- **THEN** the publisher SHALL recheck Access, upload the exact verified archive using compatible tools, and verify the restored preview under the existing recovery rules
