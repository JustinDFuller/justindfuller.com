# Spec Delta

## ADDED Requirements

### Requirement: Publishing targets independently reuse trusted main validation

Production and staging SHALL independently require a verified code-validation receipt for their locked main commit and current policy before preparing private source. Targets SHALL reuse a compatible receipt and require the full validation suite when one is missing or incompatible. Failure to read or verify validation SHALL prevent private preparation.

#### Scenario: A compatible receipt already exists

- **WHEN** production and staging resolve a commit with a compatible receipt
- **THEN** either target SHALL reuse it without waiting for the other target to check it or running the full suite again

#### Scenario: Both targets need to validate a new commit

- **WHEN** both targets begin validation before a compatible receipt exists
- **THEN** either may complete the checks and write the immutable receipt, and each target SHALL verify the stored receipt before preparing private source

#### Scenario: Validation cannot be verified

- **WHEN** the receipt probe fails or full validation cannot confirm a compatible stored receipt
- **THEN** the affected target SHALL stop before preparing private source or deploying
