# Tasks

## 1. Cloudflare tools and archive validation

- [x] 1.1 Upgrade the locked Cloudflare toolchain to compatible stable releases and restore routine Dependabot updates. Verify the installed versions and real Go and Cloudflare builds on Node 22.
- [x] 1.2 Clear stale output before a fresh build. Verify a workspace with earlier output produces a v1-only archive.
- [x] 1.3 Remove the legacy CLI dependency and build format support. Verify that v0, unsupported versions and mixed output fail before upload and that real v1 artifacts still validate.

## 2. Deployment and recovery

- [x] 2.1 Verify previously accepted receipts by checksum and serving identity without decoding old archive contents. Exercise the first v1 site publication and version rollback to a previously accepted deployment.
- [x] 2.2 Use the installed stable CLI for every upload. Verify candidate and preview recovery uploads require v1, a v1 preview can recover, and failed recovery from an unsupported prior archive records an incident without replacing accepted state.

## 3. End-to-end verification

- [x] 3.1 Run the hosted renderer and trusted handoff checks for all three targets. Confirm the public artifact excludes private synthetic content and record the passing job for the reviewed revision.

## Release verification

- Production and staging both published and verified merge commit `3b771a6`. [Successful GitHub Actions run](https://github.com/JustinDFuller/justindfuller.com/actions/runs/52307032443)
- The final PR run verified v1 preview rendering and handoff with synthetic content. The owner approved archiving without a separate live preview publish and rollback exercise. [Hosted CI run](https://github.com/JustinDFuller/justindfuller.com/actions/runs/52306110281)
