export const USECASE = {
  name: "Calendar privacy, scheduling and concurrent invitations",
  description:
    "Use disposable accounts on a migrated local database. Create and retry a repeating invitation, cross a clock change, check free/busy and overlapping meetings, race guest replies and organizer writes, revoke access, skip a date and cancel. Verify exact account boundaries and remove only case-owned events and retry receipts.",
};
export const META = {
  id: "ats.office.calendar.api",
  module: "office/calendar",
  surface: "integration",
  priority: "critical",
  origin: "requirement",
  status: "active",
  effects: "isolated-write",
  locks: ["write:calendar-test-schedule"],
  cost: "fast",
  affectedPaths: [
    "server/src/calendar",
    "server/migrations/0040_calendar.sql",
    "semantic-assets/recruitment/api/calendar",
  ],
  statusReason:
    "Reviewed 64 assertions in Run 20261224T140050Z-f333fc87, round 20261224T144119Z-bf2b3bc3 on indexed schedule and availability reads. Verified isolation, CJK search, race outcomes, DST, floating dates, bounded responses and zero owned records.",
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const result = await ctx.command("Exercise Calendar as organizer, guests and unrelated account", "python3", [
    "regression_test/support/calendar_checks.py",
    "--database-url",
    ctx.parameters.databaseUrl,
    "--api-origin",
    ctx.resources.api.origin,
    "--fixture-directory",
    ctx.resources.fixtures.directory,
  ]);
  const output = JSON.parse(result.stdout);
  for (const check of output.checks) await ctx.assert(check.name, check.actual, check.expected);
  await ctx.assert(output.error ?? "All owned records cleaned up", result.code, 0);
}
