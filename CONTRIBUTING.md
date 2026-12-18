# Contributing

Clone the repository and use Node.js 20 or newer. There are no dependencies to
install and no build step. From the repository root, try the CLI with:

```sh
node bin/redirect-map-check.js --help
node bin/redirect-map-check.js map.csv --base https://example.com
```

Run the tests with:

```sh
npm test
```

This runs `node --test`. The suite uses local HTTP servers and mocked responses;
it does not need a public website. CI runs the same command and checks CLI help
on Node.js 20, 22 and 24.

Follow the existing JavaScript style: ES modules, two-space indentation, single
quotes and semicolons. Use built-in Node.js APIs and keep the project free of
runtime dependencies. Use UK spelling in documentation and messages. There is
no separate formatter or lint command.

Keep pull requests small, add or update tests for changed behaviour, and run the
suite before submitting. Describe what changed, why and how you tested it.
Use `example.com` in examples and remove credentials, personal data and private
site details from reports.

For vulnerabilities, follow [SECURITY.md](SECURITY.md).
