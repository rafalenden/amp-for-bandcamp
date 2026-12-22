# Amp for Bandcamp

## Commit messages

Write every commit message as a [Conventional Commit](https://www.conventionalcommits.org/): `type(scope): subject`. The Release workflow derives the version number and the release notes from them (see "Releasing" in the README), and a commit that does not follow the format is left out of the release.

- `feat:` for a new user-facing feature (minor release), `fix:` or `perf:` for a user-facing fix (patch release).
- `chore:`, `docs:`, `test:`, `ci:`, `refactor:`, `style:`, `build:` for everything that should not cause a release.
- When a feature is added or changed, always update the App Store description (`fastlane/metadata/en-US/description.txt`) with it, in the same `feat:` or `fix:` commit as the code, its tests and the README. Do not split it into a commit of its own.
- `fix(store):` only for a change to the App Store listing in `fastlane/` that comes with no change to the extension, such as new screenshots or a correction. It needs a release to reach Apple. Commits with the `store` scope are left out of the release notes.
- `feat` and `fix` subjects appear in the release notes and in the App Store's "What's New", so write them for users.
