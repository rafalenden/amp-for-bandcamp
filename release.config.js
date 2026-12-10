// semantic-release, run by the Release workflow (.github/workflows/release.yml).
//
// It reads the commits since the last `v*` tag and picks the next version:
//   fix: / perf:        -> patch
//   feat:               -> minor
//   BREAKING CHANGE     -> major
// Other types (chore, docs, test, ci, refactor...) do not cause a release.

// The release notes, which also become "What's New" on the App Store, list the
// changes to the extension. A change to a store listing (`fix(store):`) needs
// a release to reach the store but says nothing to users, so it is left out.
// The first entry that matches a commit's type and scope decides.
//
// The preset (conventional-changelog-conventionalcommits) stays on version 9
// for as long as the notes generator renders with conventional-changelog-writer
// 8: version 10 of the preset refuses to work with that writer.
export const releaseNotesGenerator = [
  '@semantic-release/release-notes-generator',
  {
    preset: 'conventionalcommits',
    presetConfig: {
      types: [
        { type: 'feat', scope: 'store', hidden: true },
        { type: 'fix', scope: 'store', hidden: true },
        { type: 'feat', section: 'Features' },
        { type: 'fix', section: 'Bug Fixes' },
        { type: 'perf', section: 'Performance Improvements' },
        { type: 'revert', section: 'Reverts' },
      ],
    },
  },
];

export default {
  branches: ['main'],
  tagFormat: 'v${version}',
  plugins: [
    '@semantic-release/commit-analyzer',
    releaseNotesGenerator,
    [
      '@semantic-release/exec',
      {
        // Write the new version into package.json and the Xcode project, then
        // build the store zips so that they carry it.
        prepareCmd:
          'bash scripts/version ${nextRelease.version} && npm run build:zip',
      },
    ],
    [
      '@semantic-release/git',
      {
        assets: [
          'package.json',
          'package-lock.json',
          'safari/xcconfig/Base.xcconfig',
        ],
        message: 'chore(release): ${nextRelease.version} [skip ci]',
      },
    ],
    [
      '@semantic-release/github',
      {
        assets: [
          { path: '.output/*-chrome.zip', label: 'Chrome extension' },
          { path: '.output/*-firefox.zip', label: 'Firefox add-on' },
          {
            path: '.output/*-sources.zip',
            label: 'Sources (for Mozilla review)',
          },
        ],
        successComment: false,
        failComment: false,
        releasedLabels: false,
      },
    ],
  ],
};
