# 1. The contract is written as schemas

## Context

A platform (Truman 3, later others) offers the Long Commons a set of calls: make worlds, seat
outside members, read the record. Both sides have to agree on them exactly, and a third party
should be able to implement them without reading our code.

## Decision

- The contract is written once, as Zod schemas and route definitions, in `packages/contract`.
- `openapi.json` is generated from them and checked in, so it can be read without running anything.
- A test fails when the checked-in file and the schemas differ.
- The client and the test suite use the same schemas, so a reply that doesn't match is an error.

## Alternatives considered

- **Writing OpenAPI by hand** and generating types from it. The file would be the source, which
  suits other languages, but the refinements (a world can't close before it opens) would live
  somewhere else, and both platforms so far are TypeScript.

## Consequences

- A platform in another language works from `openapi.json` and the guide, and has to port the tests.
- Changing the contract means changing the schemas, regenerating the file, and bumping the version.
