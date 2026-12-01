const assert = require("node:assert/strict");
const {
  expandInstitutionalQuery,
  findLikelyInstitutionalCorrection,
  findProgramsByInterestKeywords,
} = require("../dist/utils/text.utils");
const { GptAgentService } = require("../dist/services/gpt-agent.service");

async function main() {
  // 0. Corrección ortográfica: detecta typos reales sin falsos positivos en palabras comunes
  assert.deepEqual(
    findLikelyInstitutionalCorrection("¿Cuándo abren la inscpon?"),
    { original: "inscpon", suggestion: "inscripcion" },
  );
  assert.equal(
    findLikelyInstitutionalCorrection(
      "Quiero estudiar programación desde el campo y puedo matricularme",
    ),
    null,
  );

  // 1. Expansión de sinónimos coloquiales
  assert.match(
    expandInstitutionalQuery("¿Cómo aplica matrícula cero o gratuidad?"),
    /política de gratuidad/i,
  );
  assert.match(
    expandInstitutionalQuery("Quiero cambiarme de carrera y validar materias"),
    /traslado interno/i,
  );
  assert.match(
    expandInstitutionalQuery("¿Hay carreras de noche o los sábados?"),
    /jornada nocturna/i,
  );
  assert.match(
    expandInstitutionalQuery("¿Qué papeles y diploma piden?"),
    /documentos requeridos/i,
  );

  // 2. Coincidencia de intereses vocacionales contra catálogo real
  const matches = findProgramsByInterestKeywords(
    "Me gustan mucho los animales y la naturaleza",
    [
      "MEDICINA VETERINARIA Y ZOOTECNIA",
      "ACUICULTURA",
      "INGENIERÍA AMBIENTAL",
      "BIOLOGÍA",
      "DERECHO",
    ],
  );
  assert.ok(matches.length >= 1);
  assert.ok(
    matches.some((group) =>
      group.programs.includes("MEDICINA VETERINARIA Y ZOOTECNIA"),
    ),
  );

  const agent = new GptAgentService();

  // 3. Orientación interactiva por afinidad ("buscarle el lado")
  const animalGuidance = await agent.processQuery(
    "Hola, me llamo Laura y no sé qué estudiar, pero me gustan los animales.",
  );
  assert.match(animalGuidance.response, /Laura/i);
  assert.match(animalGuidance.response, /Medicina Veterinaria y Zootecnia/i);
  assert.match(animalGuidance.response, /Acuicultura/i);
  assert.match(animalGuidance.response, /Acuerdo 046 de 2026/i);
  assert.match(animalGuidance.response, /puntaje ponderado/i);

  const techGuidance = await agent.processQuery(
    "Quiero algo relacionado con programación y software.",
  );
  assert.match(techGuidance.response, /Ingeniería de Sistemas/i);
  assert.match(techGuidance.response, /Desarrollo de Software/i);

  // 4. Saludo de programa específico sigue funcionando intacto
  const specificStudy = await agent.processQuery(
    "Hola, me llamo Andrés y me interesa estudiar Ingeniería de Sistemas.",
  );
  assert.match(specificStudy.response, /Andrés/i);
  assert.match(specificStudy.response, /Ingeniería de Sistemas/i);

  // 5. Fallback cálido con Oficina de Admisiones y correo oficial
  const noSource = await agent.processQuery(
    "¿Cuántos metros mide el edificio de Saturno?",
  );
  assert.match(noSource.response, /No tengo una fuente confiable/i);
  assert.match(noSource.response, /Oficina de Admisiones, Registro y Control/i);
  assert.match(
    noSource.response,
    /admisionesyregistro@correo\.unicordoba\.edu\.co/i,
  );

  // 6. Búsqueda RAG en cascada: relaja programFilter cuando devuelve vacío
  const searchCalls = [];
  agent.client = {
    embeddings: {
      create: async () => {
        throw new Error("offline mock");
      },
    },
    vectorStores: {
      search: async (_vectorStoreId, params) => {
        searchCalls.push(params);
        const hasProgramFilter = JSON.stringify(params.filters || {}).includes(
          '"key":"program"',
        );
        if (hasProgramFilter) {
          return { data: [] };
        }
        return {
          data: [
            {
              file_id: "file-gratuidad",
              filename: "politica-gratuidad.pdf",
              score: 0.89,
              content: [
                {
                  text: "Política de gratuidad en matrícula para estudiantes de pregrado de la Universidad de Córdoba.",
                },
              ],
            },
          ],
        };
      },
    },
  };

  // Verificar que se ejecuta la cascada relajando programFilter
  // (interceptamos Runner para no hacer llamada real a OpenAI)
  const agentsSdk = require("@openai/agents");
  const originalRun = agentsSdk.Runner.prototype.run;
  agentsSdk.Runner.prototype.run = async () => ({
    finalOutput:
      "Según el documento de política de gratuidad, puedes consultar los requisitos de exoneración de matrícula.",
  });
  try {
    const cascadeResult = await agent.processQuery(
      "¿Hay becas o matrícula cero si entro a Ingeniería de Sistemas?",
    );
    assert.ok(
      searchCalls.length >= 2,
      `Se esperaban al menos 2 búsquedas en cascada, hubo ${searchCalls.length}`,
    );
    assert.ok(
      JSON.stringify(searchCalls[0].filters).includes('"key":"program"'),
      "La primera búsqueda debía incluir programFilter",
    );
    assert.ok(
      !JSON.stringify(searchCalls[1].filters).includes('"key":"program"'),
      "La segunda búsqueda debía relajar programFilter",
    );
    assert.equal(cascadeResult.documents[0].filename, "politica-gratuidad.pdf");

    // 7. Seguimiento conversacional corto con historial institucional NO es bloqueado
    searchCalls.length = 0;
    const followupResult = await agent.processQuery("¿Me explicas mejor eso?", {
      history: [
        {
          role: "user",
          content: "¿Cómo funciona la gratuidad en la matrícula?",
          timestamp: new Date(),
        },
        {
          role: "assistant",
          content: "La política de gratuidad cubre el valor de la matrícula...",
          timestamp: new Date(),
        },
      ],
    });
    assert.ok(
      searchCalls.length >= 1,
      "Un seguimiento conversacional con historial institucional debe consultar el RAG",
    );
    assert.equal(
      followupResult.documents[0].filename,
      "politica-gratuidad.pdf",
    );
  } finally {
    agentsSdk.Runner.prototype.run = originalRun;
  }

  console.log(
    "Orientación interactiva, sinónimos coloquiales, fallback con Admisiones y RAG en cascada verificados.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
