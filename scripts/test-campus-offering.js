const assert = require("node:assert/strict");
const { GptAgentService } = require("../dist/services/gpt-agent.service");

const CASES = [
  {
    campus: "Sahagún",
    question: "¿Qué programas hay en Sahagún?",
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
    question: "¿Qué programas ofrece Lorica?",
    programs: [
      "Tecnología en Gestión de Seguridad y Salud en el Trabajo",
      "Licenciatura en Educación Infantil",
      "Ingeniería de Sistemas",
      "Tecnología en Desarrollo de Software",
    ],
  },
];

async function main() {
  const agent = new GptAgentService();

  for (const testCase of CASES) {
    const result = await agent.processQuery(testCase.question);
    assert.match(result.response, new RegExp(`${testCase.programs.length} programas`));
    assert.equal(result.documents[0]?.filename, "oferta_acad_mica_unic_rdoba_2027_i.md");
    for (const program of testCase.programs) {
      assert.ok(
        result.response.includes(program),
        `${testCase.campus} omitió ${program}`,
      );
    }
    assert.doesNotMatch(result.response, /no tiene oferta de programas/i);
    console.log(`OK: ${testCase.campus} devuelve sus ${testCase.programs.length} programas.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
