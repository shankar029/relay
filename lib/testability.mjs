/** Testability: every visible scenario must be provable; design.md names the fixture/control that proves it. */
export function testabilityProblems(designMd, features) {
  const m = /^##\s+Testability\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(String(designMd || ""));
  if (!m || m[1].trim().length < 10) return ["design.md has no '## Testability' section (for each scenario name the fixture, control or seam that proves it)"];
  const body = m[1];
  const names = [];
  for (const it of features?.items || []) for (const s of it.scenarios || []) names.push(s.name);
  const missing = names.filter((n) => !body.includes(n));
  return missing.length ? [`design.md Testability section does not name a fixture for scenario(s): ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ` (+${missing.length - 8})` : ""}`] : [];
}

/** Scenarios of the latest verifier report that are fixture-blocked (cannot be proven for lack of a fixture/control). */
export function fixtureBlocked(reports) {
  if (!reports?.length) return [];
  const last = reports[reports.length - 1];
  return (last.scenarios || []).filter((s) => s.result === "fixture-blocked").map((s) => s.scenario);
}