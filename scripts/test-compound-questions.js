const assert = require("node:assert/strict");
const {
  getRegistrationCostAndPurchaseAnswer,
} = require("../dist/config/admission-faq");
const {
  isCompoundQuestion,
  splitCompoundQuestion,
} = require("../dist/utils/text.utils");
const {
  isRegistrationPurchaseQuery,
} = require("../dist/utils/admission-intent.utils");

const question = "¿Cuánto vale el PIN y dónde lo compro?";
const parts = splitCompoundQuestion(question);
const contextualParts = splitCompoundQuestion(`${question} pregrado`);

assert.equal(isCompoundQuestion(question), true);
assert.equal(parts.length, 2);
assert.match(parts[0], /cuanto vale el pin/);
assert.match(parts[1], /donde lo compro/);
assert.equal(contextualParts.length, 2);
assert.equal(isRegistrationPurchaseQuery(question), true);
assert.equal(isCompoundQuestion("¿Cuánto vale el PIN?"), false);
assert.equal(
  isCompoundQuestion("¿Cuánto vale el PIN? ¿Y dónde lo compro?"),
  true,
);

const completeAnswer = getRegistrationCostAndPurchaseAnswer();
assert.match(completeAnswer, /\$175\.100/);
assert.match(completeAnswer, /volante de liquidaci[oó]n/i);
assert.match(completeAnswer, /portal oficial/i);

console.log("Preguntas compuestas: división y respuesta de PIN verificadas.");
