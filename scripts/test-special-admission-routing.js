const assert = require("node:assert/strict");
const {
  expandInstitutionalQuery,
  hasSpecialAdmissionIntent,
} = require("../dist/utils/text.utils");
const {
  isRegistrationPortalQuery,
} = require("../dist/utils/admission-intent.utils");
const {
  ensureMandatoryAcademicLinks,
  SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL,
  SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL,
} = require("../dist/config/admission-faq");

const specialAdmissionQuestions = [
  "¿Cómo me inscribo si pertenezco a afros?",
  "Soy indígena, ¿cómo aplico al cupo?",
  "Soy víctima del conflicto armado",
  "Pertenezco a la población desplazada",
  "Soy deportista",
];

for (const question of specialAdmissionQuestions) {
  assert.equal(
    hasSpecialAdmissionIntent(question),
    true,
    `Expected special-admission intent for: ${question}`,
  );
}

const afroQuery = "¿Cómo me inscribo si pertenezco a afros?";
assert.equal(isRegistrationPortalQuery(afroQuery), false);
const expandedQuery = expandInstitutionalQuery(afroQuery);
assert.match(expandedQuery, /comunidades afrocolombianas/i);
assert.match(expandedQuery, /Acuerdo 062 de 2020/i);

const linkedAnswer = ensureMandatoryAcademicLinks(
  "La consulta corresponde a una circunscripción especial.",
  afroQuery,
);
assert.ok(linkedAnswer.includes(SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL));
assert.ok(linkedAnswer.includes(SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL));

const generalRegistrationAnswer = ensureMandatoryAcademicLinks(
  "La inscripción se realiza en el portal oficial.",
  "¿Dónde hago la inscripción de pregrado?",
);
assert.ok(
  !generalRegistrationAnswer.includes(SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL),
);
assert.ok(
  !generalRegistrationAnswer.includes(SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL),
);

console.log("Admisiones especiales: intención, expansión y enlaces verificados.");
