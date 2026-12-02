const assert = require("node:assert/strict");

const BASE_URL =
  process.env.UCONNECT_API_URL || "http://localhost:3000/api";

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
  let sessionId;

  try {
    const created = await request("/chat/session", {});
    assert.equal(created.status, 201);
    sessionId = created.data?.sessionId;
    assert.ok(sessionId, "La API no devolvió un identificador de sesión.");

    const clarification = await request("/chat", {
      sessionId,
      message: "Cuando abren las inscripciones.",
    });
    assert.equal(clarification.status, 200);
    assert.match(
      clarification.data?.response?.message || "",
      /¿Te refieres a pregrado o a posgrado\?/i,
    );

    const answer = await request("/chat", {
      sessionId,
      message: "De pregrado.",
    });
    const response = answer.data?.response?.message || "";
    assert.equal(answer.status, 200);
    assert.match(response, /15 de octubre al 27 de noviembre de 2026/);
    assert.doesNotMatch(response, /consulta las fechas específicas/i);

    console.log("OK: /api/chat conserva la intención de fecha tras la aclaración.");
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

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
