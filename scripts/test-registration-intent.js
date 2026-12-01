const assert = require("node:assert/strict");
const {
  isRegistrationPortalQuery,
  isRegistrationSupportQuery,
} = require("../dist/utils/admission-intent.utils");
const { getRegistrationSupportAnswer } = require("../dist/config/admission-faq");

const supportQuestion =
  "¿Dónde reclamo si tuve un problema con mi inscripción?";

assert.equal(isRegistrationSupportQuery(supportQuestion), true);
assert.equal(isRegistrationPortalQuery(supportQuestion), false);
assert.equal(
  isRegistrationSupportQuery("¿Dónde hago la inscripción de pregrado?"),
  false,
);
assert.equal(
  isRegistrationPortalQuery("¿Dónde hago la inscripción de pregrado?"),
  true,
);

const supportAnswer = getRegistrationSupportAnswer();
assert.match(supportAnswer, /admisionesyregistro@correo\.unicordoba\.edu\.co/);
assert.match(supportAnswer, /portal oficial de inscripción/);

console.log("Inscripción: soporte y consulta de portal diferenciados.");
