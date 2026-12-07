const assert = require("node:assert/strict");
const {
  buildAdmissionScoreContext,
  buildAdmissionScoreCalculationAnswer,
  buildAdmissionTargetScoreAnswer,
} = require("../dist/services/gpt-agent.service");
const { LocalDataService } = require("../dist/services/local-data.service");
const {
  ADMISSION_PROGRAM_WEIGHTS,
  ADMISSION_REFERENCE_SCORES,
  calculateWeightedAdmissionScore,
  getAdmissionAreas,
  getAdmissionWeights,
  normalizeAdmissionProgram,
} = require("../dist/data/admission-scoring");

const initialQuestion =
  "Si saqué 345 en las pruebas, ¿puedo pasar a Ingeniería de Sistemas?";
const scoreReply =
  "La presenté en 2021, saqué 65 en lectura crítica, 71 en matemáticas, 69 en sociales, 70 en naturales y 73 en inglés.";

const completeContext = buildAdmissionScoreContext(scoreReply, [
  { role: "user", content: initialQuestion, timestamp: new Date() },
  {
    role: "assistant",
    content: "Comparte los puntajes de tus áreas y el año en que presentaste.",
    timestamp: new Date(),
  },
]);

assert.equal(completeContext.program, "Ingeniería de Sistemas");
assert.equal(completeContext.period, "2014-II_EN_ADELANTE");
assert.equal(completeContext.examYear, 2021);
assert.deepEqual(completeContext.scores, {
  lectura_critica: 65,
  matematicas: 71,
  sociales_y_ciudadanas: 69,
  ciencias_naturales: 70,
  ingles: 73,
});
assert.deepEqual(completeContext.missingAreas, []);
assert.equal(completeContext.overallScore, 345);

const numericFollowup = buildAdmissionScoreContext("69", [
  { role: "user", content: initialQuestion, timestamp: new Date() },
  {
    role: "user",
    content:
      "La presenté en 2021, saqué 65 en lectura crítica, 71 en matemáticas, 70 en naturales y 73 en inglés.",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content:
      "Necesito el puntaje de Ciencias Sociales y Ciudadanas. Por favor, comparte ese dato.",
    timestamp: new Date(),
  },
]);
assert.equal(numericFollowup.scores.sociales_y_ciudadanas, 69);
assert.equal(numericFollowup.period, "2014-II_EN_ADELANTE");
assert.deepEqual(numericFollowup.missingAreas, []);

assert.equal(
  buildAdmissionScoreContext("¿Qué posgrados ofrecen en 2027?", [
    { role: "user", content: initialQuestion, timestamp: new Date() },
    {
      role: "assistant",
      content: "Comparte los puntajes de tus áreas y el año en que presentaste.",
      timestamp: new Date(),
    },
  ]),
  null,
);

const aquacultureTarget = buildAdmissionTargetScoreAnswer(
  "¿Qué puntaje debo sacar para Acuicultura?",
);
assert.match(aquacultureTarget.response, /Acuicultura/i);
assert.match(aquacultureTarget.response, /231\.1\s*[–-]\s*309\.85/);
assert.match(aquacultureTarget.response, /referencia histórica/i);
assert.match(aquacultureTarget.response, /simulador oficial/i);
assert.equal(
  buildAdmissionTargetScoreAnswer(
    "Saqué 67 en lectura crítica y 70 en matemáticas para Acuicultura.",
  ),
  null,
);

const aquacultureCalculation = buildAdmissionScoreCalculationAnswer(
  "Presenté Saber 11 en 2021: saqué 65 en lectura crítica, 70 en ciencias naturales, 70 en sociales, 60 en matemáticas y 80 en inglés. ¿Puedo ingresar a Acuicultura?",
);
assert.match(aquacultureCalculation.response, /Acuicultura: 338\.25/);
assert.match(aquacultureCalculation.response, /231\.1–309\.85/);
assert.match(aquacultureCalculation.response, /supera el máximo histórico/i);

const missingExamYear = buildAdmissionScoreCalculationAnswer(
  "Quiero calcular mi puntaje ponderado para Acuicultura.",
);
assert.match(missingExamYear.response, /en qué año presentaste Saber 11/i);

const numericCalculationFollowup = buildAdmissionScoreCalculationAnswer(
  "69",
  [
    { role: "user", content: initialQuestion, timestamp: new Date() },
    {
      role: "user",
      content:
        "La presenté en 2021, saqué 65 en lectura crítica, 71 en matemáticas, 70 en naturales y 73 en inglés.",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content:
        "Necesito el puntaje de Ciencias Sociales y Ciudadanas. Por favor, comparte ese dato.",
      timestamp: new Date(),
    },
  ],
);
assert.match(numericCalculationFollowup.response, /Ingeniería de Sistemas: 349/);

// Formato "Área: puntaje" y decimales sin desplazar puntajes entre áreas
const areaBeforeScoreContext = buildAdmissionScoreContext(
  "Presenté Saber 11 en 2021. Lectura crítica: 65, Ciencias Naturales: 70, Sociales y Ciudadanas: 75, Matemáticas: 60.5, Inglés: 80. ¿Puedo pasar a Acuicultura?",
);
assert.deepEqual(areaBeforeScoreContext.scores, {
  lectura_critica: 65,
  ciencias_naturales: 70,
  sociales_y_ciudadanas: 75,
  matematicas: 60.5,
  ingles: 80,
});
assert.equal(areaBeforeScoreContext.program, "Acuicultura");

const bareScoreBeforeAreaContext = buildAdmissionScoreContext(
  "2021: 65 lectura crítica, 70 naturales, 75 sociales, 60 matemáticas y 80 inglés para Acuicultura",
);
assert.deepEqual(bareScoreBeforeAreaContext.scores, {
  lectura_critica: 65,
  ciencias_naturales: 70,
  sociales_y_ciudadanas: 75,
  matematicas: 60,
  ingles: 80,
});

// Multi-turno: conservar el año cuando el siguiente mensaje menciona "ICFES" o "puntajes"
const multiTurnPreservesYear = buildAdmissionScoreCalculationAnswer(
  "Mis puntajes del ICFES son: Lectura crítica: 65, Ciencias Naturales: 70, Sociales: 70, Matemáticas: 60, Inglés: 80",
  [
    {
      role: "user",
      content: "Quiero calcular mi puntaje ponderado para Acuicultura.",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content:
        "Para calcular tu puntaje ponderado, dime en qué año presentaste Saber 11 (si fue en 2014, indícame también si fue en el periodo I o II) y comparte tus puntajes por área.",
      timestamp: new Date(),
    },
    {
      role: "user",
      content: "Fue en 2021.",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content:
        "Para calcular el ponderado faltan estos puntajes: Lectura Crítica, Ciencias Naturales, Sociales y Ciudadanas, Matemáticas, Inglés. Envíame solo esos datos.",
      timestamp: new Date(),
    },
  ],
);
assert.match(multiTurnPreservesYear.response, /Acuicultura: 338\.25/);
assert.match(multiTurnPreservesYear.response, /231\.1–309\.85/);

// Seguimiento a otro programa mencionando "puntaje ponderado" conserva año y notas
const secondProgramFollowup = buildAdmissionScoreCalculationAnswer(
  "¿Y cuál sería mi puntaje ponderado para Ingeniería de Sistemas en Sahagún?",
  [
    {
      role: "user",
      content:
        "Presenté Saber 11 en 2021: saqué 65 en lectura crítica, 70 en ciencias naturales, 70 en sociales, 60 en matemáticas y 80 en inglés. ¿Puedo ingresar a Acuicultura?",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content: aquacultureCalculation.response,
      timestamp: new Date(),
    },
  ],
);
assert.match(secondProgramFollowup.response, /Ingeniería de Sistemas: 337\.5/);
assert.match(secondProgramFollowup.response, /Sahagún, jornada Tarde - Noche/);
assert.doesNotMatch(secondProgramFollowup.response, /Montería, jornada/);

// Seguimiento con cambio de sede
const campusFollowup = buildAdmissionScoreCalculationAnswer(
  "¿Y en Montería?",
  [
    {
      role: "user",
      content:
        "Presenté Saber 11 en 2021: saqué 65 en lectura crítica, 70 en ciencias naturales, 70 en sociales, 60 en matemáticas y 80 en inglés. ¿Puedo ingresar a Ingeniería de Sistemas en Sahagún?",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content: secondProgramFollowup.response,
      timestamp: new Date(),
    },
  ],
);
assert.match(campusFollowup.response, /Montería, jornada Tarde - Noche/);
assert.doesNotMatch(campusFollowup.response, /Sahagún, jornada/);

// Aclaración 2014 -> "2014-II" y "periodo II"
const year2014Prompt = buildAdmissionScoreCalculationAnswer(
  "Presenté Saber 11 en 2014: lectura crítica 65, naturales 70, sociales 70, matemáticas 60, inglés 80. ¿Puedo ingresar a Acuicultura?",
);
assert.match(year2014Prompt.response, /2014-I o en 2014-II/i);

const year2014Resolved = buildAdmissionScoreCalculationAnswer("2014-II", [
  {
    role: "user",
    content:
      "Presenté Saber 11 en 2014: lectura crítica 65, naturales 70, sociales 70, matemáticas 60, inglés 80. ¿Puedo ingresar a Acuicultura?",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content: year2014Prompt.response,
    timestamp: new Date(),
  },
]);
assert.match(year2014Resolved.response, /Acuicultura: 338\.25/);

const year2014PeriodWordResolved = buildAdmissionScoreCalculationAnswer(
  "periodo II",
  [
    {
      role: "user",
      content:
        "Presenté Saber 11 en 2014: lectura crítica 65, naturales 70, sociales 70, matemáticas 60, inglés 80. ¿Puedo ingresar a Acuicultura?",
      timestamp: new Date(),
    },
    {
      role: "assistant",
      content: year2014Prompt.response,
      timestamp: new Date(),
    },
  ],
);
assert.match(year2014PeriodWordResolved.response, /Acuicultura: 338\.25/);

// No confundir área "matemáticas" con programa "Matemáticas" al preguntar por cualquier carrera
const allProgramsWithMathScore = buildAdmissionScoreContext(
  "Presenté Saber 11 en 2021: saqué 65 en lectura crítica, 70 en ciencias naturales, 70 en sociales, 60 en matemáticas y 80 en inglés. ¿A qué carrera puedo ingresar?",
);
assert.equal(allProgramsWithMathScore.program, null);

// Referencias explícitas y consulta de enlaces
const referenceCutoffQuery = buildAdmissionTargetScoreAnswer(
  "Dame los puntajes de referencia de Derecho",
);
assert.match(referenceCutoffQuery.response, /Derecho/i);
assert.match(referenceCutoffQuery.response, /351\.25–414/);

const simulatorLinkQuery = buildAdmissionTargetScoreAnswer(
  "¿Dónde encuentro el simulador de puntaje ponderado?",
);
assert.match(simulatorLinkQuery.response, /simulador oficial/i);
assert.match(simulatorLinkQuery.response, /puntajes históricos/i);

// Medicina sin puntajes delega a RAG (Acuerdos 090 y 414)
assert.equal(
  buildAdmissionTargetScoreAnswer("¿Qué puntaje debo sacar para Medicina?"),
  null,
);
assert.equal(
  buildAdmissionScoreCalculationAnswer("¿Qué puntaje debo sacar para Medicina?"),
  null,
);
const medicineWithScores = buildAdmissionScoreCalculationAnswer(
  "Presenté Saber 11 en 2021: lectura crítica 70, naturales 75, sociales 70, matemáticas 75, inglés 80. ¿Puedo ingresar a Medicina?",
);
assert.match(medicineWithScores.response, /No encontré una ponderación verificada/i);

// Puntaje global aclara que se necesitan año y áreas
const globalScorePrompt = buildAdmissionScoreCalculationAnswer(initialQuestion);
assert.match(globalScorePrompt.response, /puntaje global \(345\)/i);
assert.match(globalScorePrompt.response, /en qué año presentaste Saber 11/i);
assert.match(globalScorePrompt.response, /puntajes por área/i);

const legacyContext = buildAdmissionScoreContext(
  "La presenté en 2010 y saqué 60 en sociales y 70 en química.",
  [{ role: "user", content: initialQuestion, timestamp: new Date() }],
);
assert.equal(legacyContext.period, "2006-I_A_2014-I");
assert.equal(legacyContext.scores.ciencias_sociales, 60);
assert.equal(legacyContext.scores.quimica, 70);

const camilaHistory = [
  {
    role: "user",
    content: "Hola, soy Camila y me interesa Medicina Veterinaria.",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content: "¿Quieres conocer requisitos, pensum o admisión?",
    timestamp: new Date(),
  },
  {
    role: "user",
    content: "Quiero saber qué puntaje necesito para pasar.",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content: "Comparte tus puntajes de las áreas y el periodo del examen.",
    timestamp: new Date(),
  },
  {
    role: "user",
    content:
      "Saqué 67 en lectura crítica, 70 en naturales, 80 en sociales, 56 en matemáticas y 70 en inglés.",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content: "¿En qué año presentaste el examen?",
    timestamp: new Date(),
  },
  {
    role: "user",
    content: "Fue en 2021.",
    timestamp: new Date(),
  },
  {
    role: "assistant",
    content:
      "Tu puntaje ponderado es 346.5. Aquí se compara con los puntajes históricos.",
    timestamp: new Date(),
  },
];

const veterinaryFollowup = buildAdmissionScoreContext(
  "¿Y para Medicina Veterinaria?",
  camilaHistory,
);
assert.equal(veterinaryFollowup.program, "Medicina Veterinaria y Zootecnia");
assert.equal(veterinaryFollowup.period, "2014-II_EN_ADELANTE");
assert.deepEqual(veterinaryFollowup.scores, {
  lectura_critica: 67,
  ciencias_naturales: 70,
  sociales_y_ciudadanas: 80,
  matematicas: 56,
  ingles: 70,
});
assert.deepEqual(veterinaryFollowup.missingAreas, []);

const veterinaryProgram = ADMISSION_PROGRAM_WEIGHTS.find(
  (program) => program.name === veterinaryFollowup.program,
);
assert.ok(veterinaryProgram);
const veterinaryScore = calculateWeightedAdmissionScore(
  veterinaryFollowup.scores,
  getAdmissionWeights(veterinaryProgram, veterinaryFollowup.period),
  getAdmissionAreas(veterinaryFollowup.period),
);
assert.equal(veterinaryScore, 339.75);
const veterinaryReferences = ADMISSION_REFERENCE_SCORES.filter(
  (reference) =>
    normalizeAdmissionProgram(reference.program) ===
    normalizeAdmissionProgram(veterinaryProgram.name),
);
assert.equal(veterinaryReferences.length, 1);
assert.equal(veterinaryReferences[0].campus, "Berástegui");

const localPrograms = [
  ...new Set(
    new LocalDataService()
      .getProgramas()
      .map((program) => program.prog_nombre),
  ),
];
for (const programName of localPrograms) {
  const weightedProgram = ADMISSION_PROGRAM_WEIGHTS.find((program) =>
    [program.name, ...program.aliases].some(
      (name) =>
        normalizeAdmissionProgram(name) ===
        normalizeAdmissionProgram(programName),
    ),
  );
  const expectedName = weightedProgram?.name || programName;
  const programContext = buildAdmissionScoreContext(
    `¿Qué puntaje necesito para ingresar a ${programName}?`,
  );
  assert.equal(programContext.program, expectedName, programName);
}

console.log("Saber 11: contexto, alias, seguimiento y catálogo verificados.");
