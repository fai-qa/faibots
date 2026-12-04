import { beforeAll } from 'vitest'

// File-backed tests avoid a full fsync on every commit. Excluded files keep the production default.
process.env.FAIBOTS_TEST_SQLITE_SYNCHRONOUS = 'OFF'

const excluded = /(?:^|[\\/])(?:migration-rehearsal|codex-exec)\.test\.ts$/

// Vitest 5 withSuiteFixtures calls the hook as fn(fixtures, suite), and beforeAll is invoked
// with the file suite. The filepath is that second argument, not the fixture bag.
beforeAll(({}: Record<string, never>, suite: unknown) => {
  const file = suite && typeof suite === 'object' && 'filepath' in suite && typeof suite.filepath === 'string' ? suite.filepath : ''
  if (excluded.test(file)) delete process.env.FAIBOTS_TEST_SQLITE_SYNCHRONOUS
  else process.env.FAIBOTS_TEST_SQLITE_SYNCHRONOUS = 'OFF'
})
