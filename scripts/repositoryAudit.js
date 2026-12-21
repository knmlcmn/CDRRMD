const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function auditRepository(options = {}) {
  const root = fs.realpathSync(git(['rev-parse', '--show-toplevel'], process.cwd()));
  const failures = [];
  const head = git(['rev-parse', 'HEAD'], root);
  const originMain = git(['rev-parse', 'refs/remotes/origin/main'], root);
  const worktrees = git(['worktree', 'list', '--porcelain'], root)
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => fs.realpathSync(line.slice('worktree '.length)));
  const branch = git(['branch', '--show-current'], root);
  const status = git(['status', '--porcelain=v1', '--untracked-files=all'], root);

  if (path.basename(root).toLowerCase() !== 'cdrrmd') {
    failures.push('checkout directory is not canonical CDRRMD');
  }
  if (worktrees.length !== 1 || worktrees[0].toLowerCase() !== root.toLowerCase()) {
    failures.push(`expected one canonical worktree; found ${worktrees.length}`);
  }
  if (options.ci) {
    if (process.env.GITHUB_REF !== 'refs/heads/main') {
      failures.push('CI release ref is not refs/heads/main');
    }
  } else if (branch !== 'main') {
    failures.push(`branch is ${branch || 'detached'}, not main`);
  }
  if (status) {
    failures.push('working tree is not clean');
  }
  if (head !== originMain) {
    failures.push('HEAD does not equal local origin/main');
  }

  return { root, head, originMain, worktreeCount: worktrees.length, failures };
}

function printResult(result) {
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`FAIL: ${failure}`);
    return;
  }
  console.log(`OK: canonical clean main at ${result.head.slice(0, 12)}; one worktree`);
}

if (require.main === module) {
  try {
    const result = auditRepository({ ci: process.argv.includes('--ci') });
    printResult(result);
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    console.error('FAIL: repository audit could not complete');
    process.exitCode = 1;
  }
}

module.exports = { auditRepository, git, printResult };
