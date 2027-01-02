# Synthetic redaction fixtures

`fixtures.txt` is a byte-for-byte copy of the synthetic fixture data at
`packages/redact/test/fixtures.ts`. Its SHA-256 is
`21dd1c80c2f5147b2ee30c8819f496196f7aeeacf033533daa1edcc254735182`.

Each positive uses tildes to mark the full span expected to become its category
placeholder. Near misses are expected to pass through unchanged. The copy retains
the original file bytes. Use the data without importing or executing it as code.
