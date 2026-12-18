# redirect-map-check

[![CI](https://github.com/roled-uk/redirect-map-check/actions/workflows/ci.yml/badge.svg)](https://github.com/roled-uk/redirect-map-check/actions/workflows/ci.yml) [![Licence: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A dependency-free CLI for checking redirect maps during website migrations. It helps developers and agencies find redirects that do not reach the intended destination before they affect visitors or search engines. Node.js 20 or newer is required.

- Checks each source redirects to its mapped destination and that the final response is successful.
- Reports wrong destinations, loops, excessive hops, request errors and invalid map rows.
- Checks an optional first-hop status and flags unexpected temporary redirects.
- Warns about chains with more than one redirect and provides text or JSON reports for automation.

## Usage

Create a CSV file such as `map.csv` with `from` and `to` columns and an optional `status` column:

```csv
from,to,status
https://example.com/old,https://example.com/new,301
/old-page,/new-page,
```

The header is optional. Blank lines and lines starting with `#` are ignored. Fields may be quoted, including quoted commas and doubled quotes. Use absolute HTTP or HTTPS URLs, or root-relative paths with `--base`; URLs cannot contain credentials. Expected statuses can be 301, 302, 307 or 308.

Run directly from GitHub:

```sh
npx github:roled-uk/redirect-map-check map.csv --base https://example.com
```

From a clone, with no install or build step:

```sh
node bin/redirect-map-check.js map.csv --base https://example.com
node bin/redirect-map-check.js map.csv --base https://example.com --json
```

For GitHub Actions, commit the map to the repository and run the CLI in a workflow:

```yaml
name: Check redirects
on: [push, workflow_dispatch]
permissions:
  contents: read
jobs:
  redirects:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npx github:roled-uk/redirect-map-check#v1.0.0 map.csv --base https://example.com --strict
```

The runner needs network access to download the CLI and reach the URLs. Pin a release with `#v1.0.0`, as above, so the workflow only changes when you choose.

## Options

| Option | Description |
| --- | --- |
| `--base URL` | Base for root-relative paths in either column. |
| `--concurrency N` | Maximum concurrent rows; default `5`, minimum `1`. |
| `--timeout MS` | Timeout per request in milliseconds; default `10000`, minimum `1`, maximum `2147483647`. |
| `--max-hops N` | Maximum redirects to follow; default `10`, minimum `0`. |
| `--allow-temporary` | Accept first-hop 302 and 307 when no status is specified. |
| `--ignore-trailing-slash` | Ignore trailing slashes when comparing destinations. |
| `--strict` | Exit with code 1 for warnings as well as failures. |
| `--json` | Print a JSON object with `summary` and `results`. |
| `--no-colour` | Disable coloured text output. |
| `--help`, `-h` | Show help. |

Illustrative text output, for a matching redirect and a matching two-hop chain:

```text
PASS  Line 2: https://example.com/old -> https://example.com/new
WARN  Line 3: https://example.com/old-page -> https://example.com/new-page (chain: 2 redirects)
Total: 2, passed: 2, warnings: 1, failed: 0, invalid: 0
```

A warning is also counted as a pass. JSON results include each row's line, URLs, result, warnings, response chain, final URL and message. Colour is used only on a terminal when `--no-colour` is absent and `NO_COLOR` is unset.

Exit codes are **0** for no failures or invalid rows, **1** for a failure or invalid row (or a warning with `--strict`), and **2** for invalid usage or an unreadable map.

## Limitations

Requests use GET without credentials and do not render JavaScript. Only HTTP and HTTPS URLs are supported. Fragments are removed; query strings remain part of the destination comparison. Only the first redirect status is checked against the map, and temporary redirects later in a chain do not fail the check. A chain warning is reported only when the row otherwise passes. An empty map succeeds without checking any URLs.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance and [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Licence

[MIT](LICENSE).
