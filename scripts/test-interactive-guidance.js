const assert = require("node:assert/strict");
const {
  expandInstitutionalQuery,
  findLikelyInstitutionalCorrection,
  findProgramsByInterestKeywords,
} = require("../dist/utils/text.utils");
const { isAcademicCalendarQuery } = require("../dist/utils/admission-intent.utils");
const { GptAgentService } = require("../dist/services/gpt-agent.service");
const {
  admissionReferenceScoresTool,
  isAdmissionScoreQuery,
} = require("../dist/services/admission-scoring.service");
const {
  academicCatalogTool,
  officialFaqTool,
} = require("../dist/services/cori-tools.service");
const {
  ensureMandatoryAcademicLinks,
} = require("../dist/config/admission-faq");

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

    // 7b. Consultas de fechas como "¿Cuándo sale el primer listado?" consultan calendario_academico
    assert.equal(isAcademicCalendarQuery("¿Cuándo sale el primer listado?"), true);
    assert.equal(isAcademicCalendarQuery("¿Cuándo sale el segundo llamado?"), true);
    searchCalls.length = 0;
    const calendarResult = await agent.processQuery(
      "¿Cuándo sale el primer listado?",
    );
    assert.ok(
      searchCalls.length >= 1,
      "La consulta del primer listado debe buscar en el calendario académico del Vector Store",
    );
    assert.ok(
      JSON.stringify(searchCalls[0].filters).includes(
        '"value":"calendario_academico"',
      ),
      "Debe filtrar por kind=calendario_academico",
    );
    assert.match(searchCalls[0].query, /primer listado/i);
    assert.match(searchCalls[0].query, /primer llamado/i);
    assert.ok(calendarResult.response.includes("calendario-academico-2027.pdf"));
  } finally {
    agentsSdk.Runner.prototype.run = originalRun;
  }

  // 8. Verificar tools verificadas registradas en CORI y su ejecución directa
  const registeredToolNames = agent.agent.tools.map((entry) => entry.name);
  for (const expectedTool of [
    "calcular_puntaje_ponderado",
    "consultar_puntajes_referencia",
    "consultar_programas_y_pensum",
    "consultar_faq_institucional",
    "buscar_documentos_institucionales",
  ]) {
    assert.ok(
      registeredToolNames.includes(expectedTool),
      `Falta la herramienta ${expectedTool} en CORI`,
    );
  }

  const catalogToolOutput = JSON.parse(
    await academicCatalogTool.invoke(
      {},
      JSON.stringify({
        program: null,
        interestQuery: "me gustan los animales",
        semester: null,
      }),
    ),
  );
  assert.equal(catalogToolOutput.found, true);
  assert.ok(
    catalogToolOutput.affinityMatches.some((group) =>
      group.programs.includes("MEDICINA VETERINARIA Y ZOOTECNIA"),
    ),
  );

  const refToolOutput = JSON.parse(
    await admissionReferenceScoresTool.invoke(
      {},
      JSON.stringify({
        program: "Derecho",
        campus: null,
        shift: null,
      }),
    ),
  );
  assert.equal(refToolOutput.count, 1);
  assert.equal(refToolOutput.references[0].minimum, 351.25);

  const faqToolOutput = JSON.parse(
    await officialFaqTool.invoke(
      {},
      JSON.stringify({
        topic: "contacto_admisiones",
        queryContext: null,
      }),
    ),
  );
  assert.equal(faqToolOutput.email, "admisionesyregistro@correo.unicordoba.edu.co");

  // 9. Verificar isAdmissionScoreQuery compartido y guardrail de correo de Admisiones
  assert.equal(isAdmissionScoreQuery("Sociales: 69", []), true);
  assert.equal(
    isAdmissionScoreQuery("2014-II", [
      {
        role: "assistant",
        content:
          "Para aplicar la ponderación correcta, confirma si presentaste el examen en 2014-I o en 2014-II.",
      },
    ]),
    true,
  );
  assert.equal(
    isAdmissionScoreQuery("¿Qué posgrados ofrecen en 2027?", [
      {
        role: "assistant",
        content: "Comparte los puntajes de tus áreas y el año en que presentaste.",
      },
    ]),
    false,
  );

  const guardedMissingInfo = ensureMandatoryAcademicLinks(
    "No encontré información verificable sobre ese trámite específico.",
    "trámite especial",
  );
  assert.match(
    guardedMissingInfo,
    /admisionesyregistro@correo\.unicordoba\.edu\.co/i,
  );

  console.log(
    "Orientación interactiva, tools verificadas, sinónimos coloquiales, guardrails de Admisiones y RAG en cascada verificados.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
