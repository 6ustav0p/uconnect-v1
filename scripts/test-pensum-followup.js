const assert = require("node:assert/strict");

const BASE_URL = process.env.UCONNECT_API_URL || "http://localhost:3000/api";
let sessionId;

async function request(path, body, method = "POST") {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function main() {
  try {
    const created = await request("/chat/session", {});
    assert.equal(created.status, 201);
    assert.ok(created.data?.sessionId);
    sessionId = created.data.sessionId;

    const programInterest = await request("/chat", {
      sessionId,
      message: "Me llamo Andrés y me interesa estudiar Ingeniería de Sistemas.",
    });
    assert.equal(programInterest.status, 200);

    const followup = await request("/chat", {
      sessionId,
      message:
        "¿Cuántos semestres dura esa carrera y qué materias veo en el primero?",
    });
    assert.equal(followup.status, 200);

    const answer = followup.data?.response?.message || "";
    assert.match(answer, /10\s+semestres/i);
    assert.match(answer, /ALGEBRA LINEAL/i);
    assert.match(answer, /CALCULO I/i);
    assert.match(answer, /LÓGICA COMPUTACIONAL|LOGICA COMPUTACIONAL/i);
    assert.doesNotMatch(answer, /Medicina|biología/i);

    console.log("Seguimiento de pensum resuelto desde el programa de la sesión.");
    console.log(answer);
  } finally {
    if (sessionId) {
      await request(
        `/chat/session/${encodeURIComponent(sessionId)}`,
        null,
        "DELETE",
      ).catch((error) =>
        console.error(`No se pudo cerrar la sesión ${sessionId}:`, error),
      );
    }
  }
}

main().catch((error) => {
  console.error("Falló la prueba de seguimiento del pensum:", error);
  process.exitCode = 1;
});
