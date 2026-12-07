const assert = require("node:assert/strict");

const BASE_URL =
  process.env.UCONNECT_API_URL || "http://localhost:3000/api";
const CASES = [
  {
    campus: "Sahagún",
    programs: [
      "Tecnología en Gestión de Seguridad y Salud en el Trabajo",
      "Tecnología en Educación Música del Caribe",
      "Licenciatura en Educación Infantil",
      "Ingeniería de Sistemas",
      "Tecnología en Desarrollo de Software",
      "Administración en Finanzas y Negocios Internacionales",
    ],
  },
  {
    campus: "Lorica",
    programs: [
      "Tecnología en Gestión de Seguridad y Salud en el Trabajo",
      "Licenciatura en Educación Infantil",
      "Ingeniería de Sistemas",
      "Tecnología en Desarrollo de Software",
    ],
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
        message: `¿Qué programas hay en ${testCase.campus}?`,
      });
      const response = result.data?.response?.message || "";
      assert.equal(result.status, 200);
      assert.match(response, new RegExp(`${testCase.programs.length} programas`));
      for (const program of testCase.programs) {
        assert.ok(
          response.includes(program),
          `${testCase.campus} omitió ${program}`,
        );
      }
      assert.doesNotMatch(response, /no tiene oferta de programas/i);
      console.log(
        `OK: /api/chat devuelve los ${testCase.programs.length} programas de ${testCase.campus}.`,
      );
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
