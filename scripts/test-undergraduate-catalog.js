const assert = require("node:assert/strict");
const { GptAgentService } = require("../dist/services/gpt-agent.service");
const { LocalDataService } = require("../dist/services/local-data.service");

async function main() {
  const agent = new GptAgentService();
  const localData = new LocalDataService();
  const programs = [
    ...new Set(localData.getProgramas().map((program) => program.prog_nombre)),
  ];
  const question = "¿Qué carreras de pregrado tiene disponibles la universidad?";

  const firstAnswer = await agent.processQuery(question);
  const followupAnswer = await agent.processQuery("dámelos todos", {
    history: [
      { role: "user", content: question, timestamp: new Date() },
      {
        role: "assistant",
        content: firstAnswer.response,
        timestamp: new Date(),
      },
    ],
  });

  for (const [label, result] of [
    ["consulta inicial", firstAnswer],
    ["seguimiento completo", followupAnswer],
  ]) {
    assert.equal(result.documents[0]?.filename, "programas_academicos_api.json");
    for (const program of programs) {
      assert.ok(
        result.response.includes(program),
        `${label} omitió el programa ${program}`,
      );
    }
    assert.match(result.response, new RegExp(`${programs.length} programas`));
  }

  console.log(
    `OK: ambas respuestas incluyen los ${programs.length} programas del catálogo.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
