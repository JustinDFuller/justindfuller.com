# Design

## Context

The private reusable workflow serializes production and staging validation by commit even when both jobs find a compatible receipt. Each job sets up tooling and installs the publisher separately.

## Goals / Non-Goals

Reuse the preparation runner and preserve deployment verification, offline rendering, and independent target locks. Changes to the check suite, private archive format, and Git-only workflow are outside the scope.

## Decisions

- Move the receipt probe into preparation after installing trusted publisher dependencies and before writing Access configuration or pinning private source. On a miss, perform the current validation in a separate detached local checkout of the resolved commit with the trusted control checkout available for the container smoke tests.
- A failed probe blocks preparation. Concurrent cold checks may both run. The existing immutable receipt write and readback select a verified winner.
- Use the slim Debian Node image for dependency-only preparation and deploy steps. Keep the full Node image for rendering. Move the installed trusted build checkout out of the renderer's view, remove any replacement created by the renderer, and return the original checkout before upload.
- Keep preparation, build, and deploy as separate jobs. Continue to transfer the same verified bytes through private R2.

## Risks / Trade-offs

Cold validation can duplicate checks when targets resolve the same new commit. Hosted timing comparisons will distinguish warm receipt reuse from fresh validation and report queue delays separately.
