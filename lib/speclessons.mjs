import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const STOP = new Set("the a an and or of to in on for with is are was were be it its this that when then from by as at not no returns return response status".split(" "));
// Words common to almost any API/UI scenario; matching on them says nothing about a past defect.
const GENERIC = new Set("user users data request requests should must error errors valid invalid api endpoint field fields value values item items page list create created update delete get post put body header returns result results test tests check expected expect shows show displayed display button form input name id ids call calls call server client app".split(" "));
const words = (s) => [...new Set(String(s).toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || [])].filter((w) => !STOP.has(w));
const distinctive = (s) => words(s).filter((w) => !GENERIC.has(w) && w.length >= 4);

export const lessonsFile = (cwd) => path.join(cwd, ".ai", "spec-lessons.json");
export const lessonId = (symptom) => crypto.createHash("sha1").update(String(symptom)).digest("hex").slice(0, 8);

export function loadLessons(cwd) {
  try { return JSON.parse(fs.readFileSync(lessonsFile(cwd), "utf8")).lessons || []; } catch { return []; }
}

function saveLessons(cwd, lessons) {
  fs.mkdirSync(path.dirname(lessonsFile(cwd)), { recursive: true });
  fs.writeFileSync(lessonsFile(cwd), JSON.stringify({ lessons }, null, 2) + "\n");
}

/** Distil failing holdout symptoms into lessons ({id, symptom, keywords}); symptoms carry no scenario text by contract. */
export function recordLessons(cwd, results) {
  const lessons = loadLessons(cwd);
  let changed = false;
  for (const r of results?.results || []) {
    if (r.result !== "fail" || !r.symptom) continue;
    if (lessons.some((l) => l.symptom === r.symptom)) continue;
    const keywords = distinctive(r.symptom);
    if (keywords.length >= 2) { lessons.push({ id: lessonId(r.symptom), symptom: r.symptom, keywords }); changed = true; }
  }
  if (changed) saveLessons(cwd, lessons);
  return changed;
}

/** Retire a lesson once the defect it describes is fixed (id or symptom substring); `commit` is the fixing commit. */
export function resolveLesson(cwd, idOrText, commit) {
  const lessons = loadLessons(cwd);
  const q = String(idOrText || "").trim().toLowerCase();
  const hit = q ? lessons.filter((l) => !l.resolved && (l.id === q || String(l.symptom).toLowerCase().includes(q))) : [];
  if (!hit.length) return { ok: false, error: `no open lesson matches "${idOrText}" (ids: ${lessons.filter((l) => !l.resolved).map((l) => l.id).join(", ") || "none"})` };
  if (hit.length > 1) return { ok: false, error: `"${idOrText}" matches ${hit.length} lessons; use an id: ${hit.map((l) => l.id).join(", ")}` };
  if (!/^[0-9a-f]{7,40}$/i.test(String(commit || ""))) return { ok: false, error: "a fixing commit sha is required" };
  hit[0].resolved = { commit, at: new Date().toISOString() };
  saveLessons(cwd, lessons);
  return { ok: true, id: hit[0].id };
}

/**
 * Warn when a scenario shares >=2 distinctive terms with an unresolved past failure, and at least one of them is rare
 * among this spec's scenarios (a term in most scenarios is background vocabulary, not evidence of the same defect).
 */
export function lessonWarnings(features, lessons) {
  const out = [];
  const sets = [];
  for (const it of features.items || []) for (const sc of it.scenarios || []) sets.push({ it, sc, have: new Set(distinctive([it.name, sc.name, sc.description, ...(sc.steps || [])].filter(Boolean).join(" "))) });
  const df = (w) => sets.filter((s) => s.have.has(w)).length;
  const rare = (w) => sets.length < 4 || df(w) <= Math.ceil(sets.length / 2);
  for (const { it, sc, have } of sets) {
    for (const l of lessons) {
      if (l.resolved) continue;
      const hit = (l.keywords || []).filter((k) => have.has(k));
      if (hit.length >= 2 && hit.some(rare)) out.push(`${it.name}/${sc.name}: resembles a past verifier failure [lesson ${l.id || lessonId(l.symptom)}: "${l.symptom}"]; state the exact expected behaviour and edge case explicitly (or retire it with harness_state action=lesson_resolve once fixed)`);
    }
  }
  return out;
}
