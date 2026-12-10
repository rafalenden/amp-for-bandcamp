// Tags a beta of the next release for the "Build beta" workflow, so that
// Xcode Cloud builds it and uploads it to TestFlight without anything being
// released. Pass --dry-run to only show which beta would be tagged.
//
// Apple accepts a build only when its version is higher than the released
// one, so the beta carries the version the next release will get: the tag
// v2.2.0-beta.1 points at a commit that sets the version to 2.2.0. That commit
// is not on main, so semantic-release never sees the tag and the real release
// is unaffected.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import semanticRelease from 'semantic-release';
import { releaseNotesGenerator } from '../release.config.js';

const dryRun = process.argv.includes('--dry-run');

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).trim();

function summary(text) {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  else process.stdout.write(text);
}

function fail(title, message) {
  summary(`## ${title}\n\n${message}\n`);
  console.error(`::error::${title}. ${message}`);
  process.exit(1);
}

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main')
  fail(
    'Betas are built from main',
    `This run was started on \`${branch}\`. The beta's version is the one the next release from main will get, so start the workflow on main.`,
  );

// Only the plugins that read the commits: nothing is prepared or published.
const result = await semanticRelease({
  dryRun: true,
  plugins: ['@semantic-release/commit-analyzer', releaseNotesGenerator],
});

if (!result)
  fail(
    'Nothing to build',
    'There are no `feat:`, `fix:` or `perf:` commits since the last release, so there is no next version, and Apple does not accept another build of a released one.',
  );

const { version, notes } = result.nextRelease;

const prefix = `v${version}-beta.`;
const last = git('tag', '--list', `${prefix}*`)
  .split('\n')
  .map((tag) => Number(tag.slice(prefix.length)))
  .filter(Number.isInteger)
  .reduce((highest, number) => Math.max(highest, number), 0);
const tag = `${prefix}${last + 1}`;

if (dryRun) {
  summary(
    `## Dry run: the next beta would be ${tag}\n\nNothing was tagged.\n`,
  );
  process.exit(0);
}

execFileSync('bash', ['scripts/version', version], { stdio: 'inherit' });
git(
  '-c',
  'user.name=github-actions[bot]',
  '-c',
  'user.email=41898282+github-actions[bot]@users.noreply.github.com',
  'commit',
  '--message',
  `chore(release): ${version}-beta.${last + 1}`,
  '--',
  'package.json',
  'package-lock.json',
  'safari/xcconfig/Base.xcconfig',
);
git('tag', tag);
git('push', 'origin', `refs/tags/${tag}`);

summary(
  [
    `## Tagged ${tag}`,
    '',
    `Xcode Cloud now builds it as version ${version} and uploads it to App Store Connect, where it appears under TestFlight once Apple has processed it. Nothing was released and no store was touched.`,
    '',
    '### Changes since the last release',
    '',
    notes
      .replace(/^#{1,2} .*\n+/, '')
      .replace(/^### /gm, '#### ')
      .trim() || '_No notes._',
    '',
  ].join('\n'),
);
