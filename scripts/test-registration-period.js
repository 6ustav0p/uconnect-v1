const assert = require("node:assert/strict");
const { GptAgentService } = require("../dist/services/gpt-agent.service");
const {
  getPregradoRegistrationPeriodAnswer,
} = require("../dist/config/admission-faq");
const {
  isAcademicCalendarQuery,
  isCalendarLevelFollowup,
  normalizeAcademicLevelFollowup,
} = require("../dist/utils/admission-intent.utils");

async function main() {
  const agent = new GptAgentService();
  assert.equal(isAcademicCalendarQuery("¿Cuándo abren las inscripciones?"), true);
  assert.equal(isCalendarLevelFollowup("Pregrado.", "Cuando abren las inscripciones."), true);
  assert.equal(normalizeAcademicLevelFollowup("Pregrado."), "pregrado");
  assert.equal(isCalendarLevelFollowup("De pregrado.", "Cuando abren las inscripciones."), true);
  assert.equal(normalizeAcademicLevelFollowup("De pregrado."), "pregrado");
  const directAnswer = await agent.processQuery(
    "¿Cuándo abren las inscripciones de pregrado?",
  );
  const clarifiedAnswer = await agent.processQuery(
    "Cuando abren las inscripciones. pregrado",
  );

  for (const result of [directAnswer, clarifiedAnswer]) {
    assert.match(result.response, /15 de octubre al 27 de noviembre de 2026/);
    assert.match(result.response, /Calendario Académico 2027/);
    assert.equal(result.documents[0]?.filename, "Calendario 2027-1.md");
  }

  assert.match(
    getPregradoRegistrationPeriodAnswer(new Date("2026-10-14T12:00:00Z")),
    /se abrirá el 15 de octubre de 2026/,
  );
  assert.match(
    getPregradoRegistrationPeriodAnswer(new Date("2026-10-20T12:00:00Z")),
    /está abierto y cierra el 27 de noviembre de 2026/,
  );
  assert.match(
    getPregradoRegistrationPeriodAnswer(new Date("2026-12-01T12:00:00Z")),
    /ya cerró el 27 de noviembre de 2026/,
  );

  console.log(
    "OK: la consulta directa y la aclaración con «pregrado» devuelven las fechas oficiales.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
