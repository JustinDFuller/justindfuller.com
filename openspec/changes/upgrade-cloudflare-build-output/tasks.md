# Tasks

## 1. Cloudflare tools and archive compatibility

- [x] 1.1 Upgrade the locked `cf` and Wrangler pair to compatible stable releases. Verify a clean Node 22 install, generate production, staging and preview fixtures with the actual CLI, and confirm the delegated build still uses the existing assets and cloud configuration.
- [x] 1.2 Share version-aware archive validation across rendering, upload, deployment, bootstrap and retained verification. Verify that genuine v0 and v1 fixtures pass and that mixed or unsupported output, wrong account or mode, and changed assets or markers fail before deployment.
- [x] 1.3 Clear stale generated Build Output at the start of a fresh build and verify that a workspace with an earlier v0 build produces a v1-only archive on the upgraded tools.

## 2. Private deployment and recovery

- [x] 2.1 Package the trusted staging and preview Worker in the format of the verified render. Verify that the v0 fixture keeps its original hashes, v1 passes a fresh trusted compilation check, and altered bindings or injected Worker files fail validation.
- [x] 2.2 Use the installed trusted CLI for prebuilt deployments, including the stable preview name flag and a pinned legacy uploader for verified v0 preview artifacts. Verify the selected command and argument list for production, staging and both preview formats. Exercise the v1 commands with real CLI dry runs.
- [x] 2.3 Verify that the first v1 publication can read prior v0 receipts. Exercise failed v1 deployments against retained v0 fixtures and verify prior-version restoration for production and staging and exact archived-byte re-upload for a private preview. Confirm rejected artifacts cannot advance accepted state.

## 3. End-to-end verification

- [x] 3.1 Exercise the renderer, trusted packaging, archive handoff and verification in hosted CI with synthetic production and private posts. Record the current-head passing job and verify the private fixture is absent from production and public artifacts.
- [x] 3.2 Remove the temporary routine Dependabot exclusions when landing the migration and verify the stable pair and archive regression are present together in the reviewed revision.

## Workflow follow-up

- After authorization to merge and publish, verify a fresh `main` run for production and staging. On an authorized Access-protected preview test target, verify a v1 publish and recovery to a retained v0 build using synthetic content.
