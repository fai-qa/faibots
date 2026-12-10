// Earlier releases stored a missing usage count as zero. Leave historical coverage nullable.
export const TURN_USAGE_COVERAGE_SCHEMA = `
  alter table turns add column usage_coverage text check (usage_coverage in ('none', 'complete', 'incomplete'));
`
