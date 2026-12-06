export function shouldTryAlternateApiHost({
  configuredApiBase,
  candidateCount,
  alreadyRetried,
}: {
  configuredApiBase: boolean;
  candidateCount: number;
  alreadyRetried: boolean;
}) {
  return !configuredApiBase && candidateCount > 1 && !alreadyRetried;
}
