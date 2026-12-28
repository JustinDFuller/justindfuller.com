# Spec Delta

## ADDED Requirements

### Requirement: Publication requires Cloudflare Build Output v1

The publisher SHALL validate and upload only Cloudflare Build Output v1. The v1 requirement applies to new candidates, explicit bootstrap archives, and preview rollback uploads. The publisher SHALL reject unsupported, mixed or inconsistent build output and report a safe failure category.

#### Scenario: Updated code builds for production, staging or preview

- **WHEN** the pinned checkout produces v1 output
- **THEN** the publisher SHALL verify its account, target configuration, publication marker and assets before deployment and preserve trusted Worker verification for private targets

#### Scenario: A preview checkout still builds v0

- **WHEN** the pinned preview checkout produces only v0 output
- **THEN** the build SHALL fail before upload and the current preview and accepted source state SHALL stay in place

### Requirement: Previously verified deployments can establish the serving baseline

The publisher SHALL verify a previously accepted deployment using its receipt, retained archive checksum, serving identity and applicable Access checks. Cloudflare version rollback SHALL use this receipt and the existing serving version. Preview recovery SHALL require a valid v1 archive for re-upload.

#### Scenario: The first v1 site build has a previously accepted serving deployment

- **WHEN** production or staging has an existing verified receipt with matching archive checksum and serving identity
- **THEN** the publisher SHALL use that deployment as its rollback point without unpacking the retained archive

#### Scenario: A private preview recovery would require an older archive

- **WHEN** a preview refresh fails after upload and the prior archive cannot be uploaded with v1 tooling
- **THEN** the publisher SHALL record unverified recovery for operator reconciliation and SHALL NOT mark the failed candidate accepted
