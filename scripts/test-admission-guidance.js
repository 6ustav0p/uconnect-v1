const BASE_URL = process.env.UCONNECT_API_URL || "http://localhost:3000/api";
const DELAY_MS = 1700;

const checks = [];
const sessionIds = [];

async function request(path, body, method = "POST") {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function createSession() {
  const result = await request("/chat/session", {});
  if (result.status !== 201 || !result.data?.sessionId) {
    throw new Error(`No se pudo crear una sesión: ${JSON.stringify(result.data)}`);
  }
  sessionIds.push(result.data.sessionId);
  return result.data.sessionId;
}

async function ask(name, question, expected, forbidden = null, sessionId = null) {
  const activeSessionId = sessionId || (await createSession());
  const result = await request("/chat", {
    sessionId: activeSessionId,
    message: question,
  });
  const answer = result.data?.response?.message || "";
  const passed =
    result.status === 200 &&
    expected.test(answer) &&
    (!forbidden || !forbidden.test(answer));

  checks.push({ name, passed, question, answer });
  console.log(`\n${passed ? "PASS" : "FAIL"} ${name}`);
  console.log(`Pregunta: ${question}`);
  console.log(`Respuesta:\n${answer || JSON.stringify(result.data)}`);
  await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
  return { sessionId: activeSessionId, answer };
}

async function main() {
  try {
    await ask(
      "Requisitos generales de pregrado",
      "¿Qué requisitos generales debo cumplir para ingresar a un programa de pregrado?",
      /(?=.*bachiller)(?=.*Saber 11)(?=.*derechos de inscripción)(?=.*Acuerdo 011)/is,
      /Acuerdo 004|Oferta Académica|afrodescendiente|deportista/i,
    );

    await ask(
      "Fechas clave de pregrado",
      "¿Cuáles son las fechas de inscripción para pregrado 2027-I?",
      /(?=.*15 de octubre)(?=.*27 de noviembre)(?=.*calendario-academico-2027\.pdf)/is,
      /calendario-postgrados-20271\.pdf|oferta-academica-2027|Acuerdo-046-2026/i,
    );

    await ask(
      "Fechas clave de posgrado",
      "¿Cuáles son las fechas de inscripción para posgrados 2027-1?",
      /(?=.*28 de octubre)(?=.*11 de diciembre)(?=.*calendario-postgrados-20271\.pdf)/is,
      /calendario-academico-2027\.pdf|oferta-postgrados-20271|Maestr[ií]a en|Especializaci[oó]n en/i,
    );

    await ask(
      "Pasos del registro de pregrado",
      "¿Dónde hago la inscripción de pregrado y qué pasos debo seguir?",
      /(?=.*formulario)(?=.*paga)(?=.*Inscrito)/is,
      /Academusoft|crear una cuenta/i,
    );

    await ask(
      "Soporte ante problemas de inscripción",
      "Tuve un problema con el formulario de inscripción, ¿dónde reclamo?",
      /admisionesyregistro@correo\.unicordoba\.edu\.co/i,
      /Acuerdo 062|cabildo|discapacidad/i,
    );

    await ask(
      "Beneficios de circunscripción afro",
      "¿Qué beneficios contempla el Acuerdo 062 para personas afrodescendientes?",
      /(?=.*cupo semestral)(?=.*exoneración)(?=.*representante competente)/is,
      /cabildo|certificado.{0,50}Ministerio del Interior/i,
    );

    const specialAdmission = await ask(
      "Requisitos de cupo afro",
      "Soy afrocolombiana y quiero postular a un cupo especial, ¿qué requisitos y documentos debo presentar?",
      /autoridad|representante/i,
      /certificado.{0,50}Ministerio del Interior|cabildo|discapacidad/i,
    );

    await ask(
      "Seguimiento de pasos para el cupo afro",
      "¿Y qué pasos debo seguir para inscribirme por ese cupo?",
      /afro|circunscripci[oó]n especial/i,
      /certificado.{0,50}Ministerio del Interior|cabildo|discapacidad/i,
      specialAdmission.sessionId,
    );
  } finally {
    await Promise.all(
      sessionIds.map((sessionId) =>
        request(`/chat/session/${encodeURIComponent(sessionId)}`, null, "DELETE")
          .catch((error) =>
            console.error(`No se pudo cerrar la sesión ${sessionId}:`, error),
          ),
      ),
    );
  }

  const passed = checks.filter((check) => check.passed).length;
  console.log(`\nResultado: ${passed}/${checks.length} pruebas de orientación aprobadas.`);
  process.exitCode = passed === checks.length ? 0 : 1;
}

main().catch((error) => {
  console.error("Falló la prueba de orientación de admisiones:", error);
  process.exitCode = 1;
});
