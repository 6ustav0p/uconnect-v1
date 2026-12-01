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

    const result = await request("/chat", {
      sessionId,
      message: "Háblame de los cupos especiales para Medicina.",
    });
    const response = result.data?.response?.message || "";
    assert.equal(result.status, 200);
    assert.match(response, /Acuerdos 090 y 414/i);
    assert.match(response, /40 cupos/i);
    assert.match(response, /(?:catorce\s*\(14\)|14)\s*cupos/i);
    assert.match(response, /(?:seis\s*\(6\)|6)\s*cupos/i);
    assert.match(
      response,
      /Acuerdo No\. 090 de 2026[^)]*Acuerdo-N%C2%B0090-de-2026\.pdf/i,
    );
    assert.doesNotMatch(
      response,
      /(?:cupos|distribución).{0,80}(?:regulados|asignados) por el Acuerdo 062/i,
    );

    console.log("OK: Medicina usa su régimen especial de los Acuerdos 090 y 414.");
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
