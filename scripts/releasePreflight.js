const { auditRepository, git, printResult } = require('./repositoryAudit');

function main() {
  const result = auditRepository({ ci: process.argv.includes('--ci') });

  try {
    const remoteLine = git(['ls-remote', '--exit-code', 'origin', 'refs/heads/main'], result.root);
    const liveOriginMain = remoteLine.split(/\s+/)[0];
    if (!/^[0-9a-f]{40}$/.test(liveOriginMain) || liveOriginMain !== result.head) {
      result.failures.push('HEAD does not equal live origin/main');
    }
  } catch (error) {
    result.failures.push('live origin/main could not be verified');
  }

  printResult(result);
  if (result.failures.length) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('FAIL: release preflight could not complete');
  process.exitCode = 1;
}
