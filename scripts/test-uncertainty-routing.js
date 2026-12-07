const assert = require("node:assert/strict");

const BASE_URL =
  process.env.UCONNECT_API_URL || "http://localhost:3000/api";
const CASES = [
  {
    question: "¿Cuándo abren la inscpon?",
    expected: /¿Te refieres a «inscripción»\?/i,
  },
  {
    question: "¿Hay sedes en Medellín?",
    expected: /no hay una sede.{0,80}Medellín/i,
  },
  {
    question: "¿Hay una sede en Sahagoon?",
    expected: /¿Quizá quisiste decir \*\*SAHAGUN\*\*/i,
  },
  {
    question: "¿Cuántos metros mide el edificio de Saturno?",
    expected: /no encontré información verificable|no tengo una fuente confiable/i,
  },
];

async function request(path, body, method = "POST") {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function main() {
  for (const testCase of CASES) {
    let sessionId;

    try {
      const created = await request("/chat/session", {});
      assert.equal(created.status, 201);
      sessionId = created.data?.sessionId;
      assert.ok(sessionId, "La API no devolvió un identificador de sesión.");

      const result = await request("/chat", {
        sessionId,
        message: testCase.question,
      });
      const response = result.data?.response?.message || "";
      assert.equal(result.status, 200);
      assert.match(response, testCase.expected);
      console.log(`OK: ${testCase.question}`);
    } finally {
      if (sessionId) {
        await request(
          `/chat/session/${encodeURIComponent(sessionId)}`,
          undefined,
          "DELETE",
        );
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
