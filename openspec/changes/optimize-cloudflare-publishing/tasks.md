# Tasks

- [x] 1. Move the receipt check into preparation and run cold validation in a detached checkout before preparing private source.
- [x] 2. Use slim dependency containers in preparation and deploy and reuse the trusted build checkout for upload.
- [x] 3. Verify workflow gate and isolation regressions, run Linux container smoke tests, and verify both lockfiles install in the slim image. [Hosted verification](https://github.com/JustinDFuller/justindfuller.com/actions/runs/52983267709/job/164047503516).
- [ ] 4. After an authorized merge, compare five matching staging publishes against the 5m 42s median and verify deployed Cloudflare versions.
