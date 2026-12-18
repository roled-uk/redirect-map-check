# Changelog

All notable changes to this project are documented here, following the Keep a
Changelog format. Versions follow Semantic Versioning.

## [Unreleased]

## [1.0.0] - 2026-12-18

### Added

- A dependency-free redirect map checker for Node.js 20 or newer.
- CSV maps with optional headers and expected first-hop statuses, absolute URLs or root-relative paths with a base URL.
- Checks for destinations, response status, temporary redirects, loops, hop limits and request errors, with warnings for redirect chains.
- Configurable concurrency, request timeouts, hop limits and destination comparison, with an optional strict warning policy.
- Text and JSON reports and exit codes for automation, with tests using the built-in Node.js test runner.

[Unreleased]: https://github.com/roled-uk/redirect-map-check/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/roled-uk/redirect-map-check/releases/tag/v1.0.0
