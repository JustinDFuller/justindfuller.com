# Proposal

## Why

A recent staging publish took 6m 56s. It waited behind production to check an existing validation receipt, then paid for fresh dependency setup at each job boundary. Five comparable runs had a median end-to-end duration of 6m 16s.

## What Changes

- Check exact code-validation receipts during target preparation so production and staging can reuse them independently.
- Use lighter dependency containers for preparation and deploy, and reuse the trusted checkout already installed during build for the verified upload.
- Compare five matching hosted publishes after merge, targeting a 20 percent reduction from the 5m 42s median for staging target resolution through deploy.

## Capabilities

### Modified Capabilities

- `obsidian-programming-sync` requires independent receipt checks before private source preparation and keeps full validation for an unproven commit.

## Impact

The private Cloudflare workflow and its validation coverage change. Publication inputs, receipt and artifact formats, target locks, and deploy verification remain compatible.
