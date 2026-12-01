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

async function createSession() {
  const response = await request("/chat/session", {});
  assert.equal(response.status, 201);
  assert.ok(response.data?.sessionId);
  return response.data.sessionId;
}

async function ask(sessionId, message) {
  const response = await request("/chat", { sessionId, message });
  assert.equal(response.status, 200);
  return response.data?.response?.message || "";
}

async function closeSession(sessionId) {
  await request(
    `/chat/session/${encodeURIComponent(sessionId)}`,
    undefined,
    "DELETE",
  );
}

async function main() {
  const sessions = [];

  try {
    const studySession = await createSession();
    sessions.push(studySession);
    const introduction = await ask(
      studySession,
      "Hola, me llamo Andrés y me interesa estudiar Ingeniería de Sistemas.",
    );
    assert.match(introduction, /Andrés/i);
    assert.match(introduction, /Ingeniería de Sistemas/i);
    assert.doesNotMatch(
      introduction,
      /No encontré información verificable|No tengo una fuente confiable/i,
    );

    const studyFollowup = await ask(
      studySession,
      "¿Cuántos semestres dura esa carrera y qué materias veo en el primero?",
    );
    assert.match(studyFollowup, /10\s+semestres/i);
    assert.match(studyFollowup, /ALGEBRA LINEAL/i);
    assert.match(studyFollowup, /CALCULO I/i);

    const procedureSession = await createSession();
    sessions.push(procedureSession);
    const procedureAnswer = await ask(
      procedureSession,
      "¿Puedo homologar materias?",
    );
    assert.doesNotMatch(procedureAnswer, /¿Te refieres a pregrado o a posgrado\?/i);
    assert.doesNotMatch(procedureAnswer, /duración o el pensum/i);
    assert.match(procedureAnswer, /homolog|traslado interno|transferencia externa/i);

    const levelFollowup = await ask(procedureSession, "pregrado");
    assert.doesNotMatch(levelFollowup, /duración o el pensum/i);
    assert.match(levelFollowup, /homolog|traslado interno|transferencia externa/i);

    const pensumSession = await createSession();
    sessions.push(pensumSession);
    const completePensum = await ask(
      pensumSession,
      "Dame el pensum completo de Licenciatura en Educación Infantil.",
    );
    for (let semester = 1; semester <= 10; semester += 1) {
      assert.match(
        completePensum,
        new RegExp(`### Semestre ${semester}\\b`),
        `Falta el semestre ${semester} en el pensum completo.`,
      );
    }
    assert.match(
      completePensum,
      /ATENCIÓN\s+INTEGRAL\s+A\s+LA\s+PRIMERA\s+INFANCIA/i,
    );
    assert.match(completePensum, /TRABAJO DE GRADO/i);
    assert.match(
      completePensum,
      /Créditos totales del pensum:\*\* 154/i,
    );

    console.log("OK: el saludo reconoce el interés y el nombre del estudiante.");
    console.log("OK: el seguimiento conserva el contexto de Ingeniería de Sistemas.");
    console.log("OK: homologación se enruta como trámite, no como consulta de pensum.");
    console.log("OK: el pensum de Educación Infantil incluye sus 10 semestres.");
  } finally {
    await Promise.all(
      sessions.map((sessionId) =>
        closeSession(sessionId).catch((error) =>
          console.error(`No se pudo cerrar la sesión ${sessionId}:`, error),
        ),
      ),
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
