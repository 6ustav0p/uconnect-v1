/**
 * GPT Agent Service
 * Servicio para procesar consultas usando OpenAI GPT con RAG (Vector Store)
 */

import { OpenAI } from "openai";
import { Agent, AgentInputItem, Runner, tool, withTrace } from "@openai/agents";
import { z } from "zod";
import {
  expandInstitutionalQuery,
  hasSpecialAdmissionIntent,
  isAcademicCalendarQuery,
  isAcademicOfferingQuery,
  calculateSimilarity,
  findLikelyInstitutionalCorrection,
  isEthnicAdmissionBenefitQuery,
  isEthnicAdmissionProcessQuery,
  isGeneralAdmissionRequirementsQuery,
  isMedicineSpecialAdmissionQuery as isMedicineSpecialAdmissionRequest,
  isCompoundQuestion,
  isRegistrationPurchaseQuery,
  isRegistrationStepsQuery,
  isStudentProcedureQuery,
  logger,
  normalizeText,
  splitCompoundQuestion,
} from "../utils";
import { config } from "../config";
import { LocalDataService } from "./local-data.service";
import { ChatMessage, MateriaPensum } from "../types";
import {
  AdmissionArea,
  AdmissionPeriod,
  ADMISSION_PROGRAM_WEIGHTS,
  ADMISSION_REFERENCE_SCORES,
  calculateWeightedAdmissionScore,
  getAdmissionAreas,
  getAdmissionWeights,
  normalizeAdmissionProgram,
} from "../data/admission-scoring";
import { parsePensumMarkdown } from "./pensum-markdown.service";
import {
  ADMISSIONS_REGISTRATION_URL,
  ACADEMIC_CALENDAR_2027_URL,
  ACADEMIC_OFFERING_2027_URL,
  POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL,
  POSTGRADUATE_ACADEMIC_OFFERING_2027_URL,
  ensureMandatoryAcademicLinks,
  OFFICIAL_ADMISSIONS_EMAIL,
  getRegistrationCostAndPurchaseAnswer,
  getRegistrationCostAnswer,
  getRegistrationPortalAnswer,
  getRegistrationStepsAnswer,
  getGeneralAdmissionRequirementsAnswer,
  getPregradoRegistrationPeriodAnswer,
  getEthnicAdmissionProcessAnswer,
  getEthnicAdmissionBenefitAnswer,
  getMultipleProgramAnswer,
} from "../config/admission-faq";

// Types
export interface GptQueryResult {
  response: string;
  documents: Array<{
    id: string;
    filename: string;
    score: number;
  }>;
}

export interface GptAgentConfig {
  vectorStoreId: string;
  model: string;
  temperature: number;
  maxTokens: number;
  maxResults: number;
}

export interface GptQueryOptions {
  sessionId?: string;
  history?: ChatMessage[];
}

// Default configuration
const DEFAULT_CONFIG: GptAgentConfig = {
  vectorStoreId: process.env.OPENAI_VECTOR_STORE_ID || "",
  model: process.env.OPENAI_MODEL || "gpt-4o-mini",
  temperature: 0.3,
  maxTokens: 2048,
  maxResults: 10,
};

const DETAIL_QUERY_MAX_RESULTS = 14;
const COMPLETE_OFFERING_MAX_RESULTS = 50;

const localData = new LocalDataService();
type CompletePensum = NonNullable<
  ReturnType<LocalDataService["getPensumCompleto"]>
>;

const admissionScoreTool = tool({
  name: "calcular_puntaje_ponderado",
  description:
    "Calcula el puntaje ponderado Saber 11 con los pesos oficiales por programa y periodo, y lo compara con los puntajes históricos por sede y jornada. Úsala siempre que pregunten cuánto puntaje necesitan, compartan notas Saber 11 o pidan compararlas. Conserva los puntajes y el año indicados en cualquier turno previo de esta sesión; interpreta etiquetas como 'sociales' y 'naturales' según el periodo. No calcules el ponderado mentalmente.",
  parameters: z.object({
    program: z.string().nullable(),
    period: z
      .enum(["2014-II_EN_ADELANTE", "2006-I_A_2014-I"])
      .nullable(),
    scores: z.record(z.string(), z.number().min(0).max(100)).nullable(),
    campus: z.string().nullable(),
    shift: z.string().nullable(),
  }),
  execute: async ({ program, period, scores, campus, shift }) => {
    if (!period) {
      return JSON.stringify({
        status: "needs_input",
        message:
          "Necesito confirmar el año y periodo en que presentaste el examen; si fue en 2014, indica si fue I o II. Si aún falta algún puntaje por área, pregunta únicamente por los datos faltantes.",
        referenceLink: config.admision.puntajesReferenciaUrl,
      });
    }
    if (!scores || Object.keys(scores).length === 0) {
      return JSON.stringify({
        status: "needs_input",
        message:
          "Necesito los puntajes de las áreas que aparecen en tu reporte. Para 2014-II en adelante son Lectura Crítica, Ciencias Naturales, Sociales y Ciudadanas, Matemáticas e Inglés; para 2006-I a 2014-I son Química, Física, Biología, Lenguaje, Filosofía, Matemáticas, Ciencias Sociales e Inglés.",
        referenceLink: config.admision.puntajesReferenciaUrl,
      });
    }

    const areas = getAdmissionAreas(period);
    const normalizedScores = normalizeAdmissionScores(scores, period);
    const missingAreas = areas.filter(
      (area) => normalizedScores[area] === undefined,
    );
    if (missingAreas.length > 0) {
      return JSON.stringify({
        status: "needs_input",
        message: `Faltan los puntajes de estas áreas: ${missingAreas.map((area) => ADMISSION_AREA_LABELS[area]).join(", ")}. Solicítalos antes de calcular.`,
        referenceLink: config.admision.puntajesReferenciaUrl,
      });
    }

    const matchingPrograms = getMatchingAdmissionPrograms(program);
    if (program && matchingPrograms.length === 0) {
      return JSON.stringify({
        status: "unsupported_program",
        message: `No encontré ponderaciones verificadas para "${program}". No debo estimarlas; consulta el simulador oficial.`,
        referenceLink: config.admision.simuladorUrl,
      });
    }

    const programs = program ? matchingPrograms : ADMISSION_PROGRAM_WEIGHTS;
    const results = programs.map((entry) => {
      const weights = getAdmissionWeights(entry, period);
      const score = calculateWeightedAdmissionScore(
        normalizedScores,
        weights,
        areas,
      );
      let references = ADMISSION_REFERENCE_SCORES.filter(
        (reference) =>
          normalizeAdmissionProgram(reference.program) ===
          normalizeAdmissionProgram(entry.name),
      );

      if (campus) {
        references = references.filter(
          (reference) =>
            normalizeAdmissionProgram(reference.campus) ===
            normalizeAdmissionProgram(campus),
        );
      }
      if (shift) {
        references = references.filter(
          (reference) =>
            normalizeAdmissionProgram(reference.shift) ===
            normalizeAdmissionProgram(shift),
        );
      }

      return {
        program: entry.name,
        weightedScore: Number(score.toFixed(2)),
        comparison: references.map((reference) => ({
          campus: reference.campus,
          shift: reference.shift,
          historicalMinimum: reference.minimum,
          historicalMaximum: reference.maximum,
          status:
            score > reference.maximum
              ? "above_reference_maximum"
              : score < reference.minimum
                ? "below_reference_minimum"
                : "within_historical_reference_range",
        })),
        hasRecentReference: references.length > 0,
      };
    });

    return JSON.stringify({
      status: "calculated",
      period,
      formula: "(sum(puntaje_area * peso_porcentual) / 100) * 5",
      referencePeriod: "Puntajes 2026-1 aplicables a 2027-1",
      results,
      notes: [
        "Los valores de referencia son históricos y orientativos; no garantizan admisión.",
        "Si no hay referencia reciente para un programa, no se debe inferir ni sustituir por la de otra sede o jornada.",
        "Conserva literalmente los pesos decimales suministrados para el periodo 2006-I_A_2014-I.",
      ],
      referenceLink: config.admision.puntajesReferenciaUrl,
      simulatorLink: config.admision.simuladorUrl,
    });
  },
});

const MODERN_ADMISSION_AREA_ALIASES: Partial<
  Record<AdmissionArea, string[]>
> = {
  lectura_critica: ["lectura", "lectura critica"],
  ciencias_naturales: ["naturales", "ciencias naturales"],
  sociales_y_ciudadanas: [
    "sociales",
    "social",
    "sociales y ciudadanas",
    "ciencias sociales y ciudadanas",
  ],
  matematicas: ["matematica", "matematicas", "mate", "mates"],
  ingles: ["ingles", "english"],
};

const ADMISSION_AREA_LABELS: Record<AdmissionArea, string> = {
  lectura_critica: "Lectura Crítica",
  ciencias_naturales: "Ciencias Naturales",
  sociales_y_ciudadanas: "Sociales y Ciudadanas",
  matematicas: "Matemáticas",
  ingles: "Inglés",
  quimica: "Química",
  fisica: "Física",
  biologia: "Biología",
  lenguaje: "Lenguaje",
  filosofia: "Filosofía",
  ciencias_sociales: "Ciencias Sociales",
};

const LEGACY_ADMISSION_AREA_ALIASES: Partial<
  Record<AdmissionArea, string[]>
> = {
  quimica: ["quimica"],
  fisica: ["fisica"],
  biologia: ["biologia"],
  lenguaje: ["lenguaje", "lengua"],
  filosofia: ["filosofia"],
  matematicas: ["matematica", "matematicas", "mate", "mates"],
  ciencias_sociales: ["ciencias sociales", "sociales", "social"],
  ingles: ["ingles", "english"],
};

function getAdmissionAreaAliases(
  period: AdmissionPeriod,
): Array<{ area: AdmissionArea; aliases: string[] }> {
  const aliasesByArea =
    period === "2014-II_EN_ADELANTE"
      ? MODERN_ADMISSION_AREA_ALIASES
      : LEGACY_ADMISSION_AREA_ALIASES;

  return Object.entries(aliasesByArea).map(([area, aliases]) => ({
    area: area as AdmissionArea,
    aliases: [
      area.replace(/_/g, " "),
      ...(aliases || []),
    ].map(normalizeAdmissionProgram),
  }));
}

function normalizeAdmissionScores(
  scores: Readonly<Record<string, number>>,
  period: AdmissionPeriod,
): Record<string, number> {
  const normalized: Record<string, number> = {};
  const areaAliases = getAdmissionAreaAliases(period);

  for (const [area, score] of Object.entries(scores)) {
    const normalizedArea = normalizeAdmissionProgram(area);
    const canonicalArea = areaAliases.find(({ aliases }) =>
      aliases.includes(normalizedArea),
    )?.area;
    const key = canonicalArea || normalizedArea.replace(/\s+/g, "_");
    normalized[key] = score;
  }
  return normalized;
}

const ADMISSION_SCORE_FLOW_SIGNAL =
  /\b(?:icfes|saber\s*11|puntajes?|ponderad[oa]?|simulador|nota\s+de\s+corte)\b|(?:saque|obtuve|tengo)\s+\d{2,3}[\s\S]{0,80}\b(?:pruebas|pasar|ingresar|entrar|programa)\b/;

interface AdmissionScoreContext {
  program: string | null;
  period: AdmissionPeriod | null;
  examYear: number | null;
  scores: Record<string, number>;
  missingAreas: AdmissionArea[];
  overallScore: number | null;
  periodNeedsClarification: boolean;
}

function getAdmissionPeriod(texts: string[]): {
  period: AdmissionPeriod | null;
  examYear: number | null;
  periodNeedsClarification: boolean;
  lastPeriodChangeIndex: number;
} {
  let result: AdmissionPeriod | null = null;
  let examYear: number | null = null;
  let periodNeedsClarification = false;
  let lastPeriodChangeIndex = 0;

  texts.forEach((text, index) => {
    const normalized = normalizeText(text).replace(/[¿?¡!.,;:]+/g, " ").trim();
    const updatePeriod = (nextPeriod: AdmissionPeriod | null, year: number | null, needsClarification: boolean) => {
      if (nextPeriod && result && nextPeriod !== result) {
        lastPeriodChangeIndex = index;
      }
      result = nextPeriod;
      if (year !== null) examYear = year;
      periodNeedsClarification = needsClarification;
    };

    if (
      /2006\s*[-/]?\s*i\s*(?:a|hasta|-)\s*2014\s*[-/]?\s*i/.test(normalized) ||
      /\b2014\s*[-/]?\s*i\b/.test(normalized)
    ) {
      updatePeriod("2006-I_A_2014-I", 2014, false);
      return;
    }

    if (
      /\b2014\s*[-/]?\s*ii\b/.test(normalized) ||
      /\bdesde\s+2014\b/.test(normalized)
    ) {
      updatePeriod("2014-II_EN_ADELANTE", 2014, false);
      return;
    }

    if (periodNeedsClarification) {
      if (
        /^(?:fue\s+)?(?:en\s+(?:el\s+)?)?(?:periodo\s+)?(?:ii|2|segundo(?:\s+periodo)?)$/.test(
          normalized,
        )
      ) {
        updatePeriod("2014-II_EN_ADELANTE", 2014, false);
        return;
      }
      if (
        /^(?:fue\s+)?(?:en\s+(?:el\s+)?)?(?:periodo\s+)?(?:i|1|primero?|primer\s+periodo)$/.test(
          normalized,
        )
      ) {
        updatePeriod("2006-I_A_2014-I", 2014, false);
        return;
      }
    }

    const years = normalized.match(/\b(?:200[6-9]|201\d|202\d)\b/g) || [];
    for (const value of years) {
      const year = Number(value);
      if (year < 2014) {
        updatePeriod("2006-I_A_2014-I", year, false);
      } else if (year > 2014) {
        updatePeriod("2014-II_EN_ADELANTE", year, false);
      } else {
        updatePeriod(null, year, true);
      }
    }
  });

  return {
    period: result,
    examYear,
    periodNeedsClarification,
    lastPeriodChangeIndex,
  };
}

function extractAdmissionScoresFromText(
  text: string,
  period: AdmissionPeriod,
): Record<string, number> {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const scorePattern = "((?:100|\\d{1,2})(?:[.,]\\d+)?)";
  const areaDefinitions = getAdmissionAreaAliases(period)
    .map(({ area, aliases }) => ({
      area,
      aliases: [...aliases].sort((left, right) => right.length - left.length),
    }))
    .sort(
      (left, right) =>
        Math.max(...right.aliases.map((alias) => alias.length)) -
        Math.max(...left.aliases.map((alias) => alias.length)),
    );
  const scores: Record<string, number> = {};

  for (const { area, aliases } of areaDefinitions) {
    let matchedScore: number | undefined;

    for (const alias of aliases) {
      const escapedAlias = alias
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
      const scoreBeforeAreaWithPrep = new RegExp(
        `(?<!\\d)${scorePattern}(?!\\d)[ \\t]*(?:puntos?[ \\t]*)?(?:en|de|para)[ \\t]+(?:(?:el|la)[ \\t]+)?(?:area[ \\t]+(?:de[ \\t]+)?)?${escapedAlias}\\b`,
        "g",
      );
      let match: RegExpExecArray | null;
      while ((match = scoreBeforeAreaWithPrep.exec(normalized)) !== null) {
        const score = Number(match[1].replace(",", "."));
        if (score >= 0 && score <= 100) matchedScore = score;
      }
      if (matchedScore !== undefined) break;
    }

    if (matchedScore === undefined) {
      for (const alias of aliases) {
        const escapedAlias = alias
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\s+/g, "\\s+");
        const areaBeforeScore = new RegExp(
          `\\b${escapedAlias}\\b[ \\t]*(?::|=|-|–|es|fue|con|de)?[ \\t]*(?<!\\d)${scorePattern}(?!\\d)(?:[ \\t]*puntos?)?`,
          "g",
        );
        let match: RegExpExecArray | null;
        while ((match = areaBeforeScore.exec(normalized)) !== null) {
          const score = Number(match[1].replace(",", "."));
          if (score >= 0 && score <= 100) matchedScore = score;
        }
        if (matchedScore !== undefined) break;
      }
    }

    if (matchedScore === undefined) {
      for (const alias of aliases) {
        const escapedAlias = alias
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\s+/g, "\\s+");
        const bareScoreBeforeArea = new RegExp(
          `(?:^|[,;:\\n.]|\\b(?:y|saque|obtuve|tengo|con)\\b)[ \\t]*(?<!\\d)${scorePattern}(?!\\d)[ \\t]+(?:puntos?[ \\t]+)?${escapedAlias}\\b`,
          "g",
        );
        let match: RegExpExecArray | null;
        while ((match = bareScoreBeforeArea.exec(normalized)) !== null) {
          const score = Number(match[1].replace(",", "."));
          if (score >= 0 && score <= 100) matchedScore = score;
        }
        if (matchedScore !== undefined) break;
      }
    }

    if (matchedScore !== undefined) scores[area] = matchedScore;
  }

  return scores;
}

function getAdmissionAreasMentioned(
  text: string,
  period: AdmissionPeriod,
): AdmissionArea[] {
  const normalized = ` ${normalizeAdmissionProgram(text)} `;
  return getAdmissionAreaAliases(period)
    .filter(({ aliases }) =>
      aliases.some((alias) => normalized.includes(` ${alias} `)),
    )
    .map(({ area }) => area);
}

function parseStandaloneScore(message: string): number | null {
  const normalized = normalizeText(message).replace(/[¿?¡!]+/g, "").trim();
  const match = normalized.match(
    /^(?:(?:y|ok|si)\s+)?(?:(?:saque|obtuve|tengo|me dio)\s+)?(\d{1,3}(?:[.,]\d+)?)\s*(?:puntos?)?$/,
  );
  if (!match) return null;

  const score = Number(match[1].replace(",", "."));
  return score >= 0 && score <= 100 ? score : null;
}

function findAdmissionProgram(texts: string[]): string | null {
  const weightedProgramNames = new Set(
    ADMISSION_PROGRAM_WEIGHTS.flatMap((program) => [
      program.name,
      ...program.aliases,
    ]).map(normalizeAdmissionProgram),
  );
  const unweightedCatalogPrograms = [
    ...new Set(localData.getProgramas().map((program) => program.prog_nombre)),
  ]
    .filter(
      (name) => !weightedProgramNames.has(normalizeAdmissionProgram(name)),
    )
    .map((name) => ({ name, aliases: [] as string[] }));
  const programs = [
    ...ADMISSION_PROGRAM_WEIGHTS,
    ...unweightedCatalogPrograms,
  ].sort(
    (left, right) =>
      normalizeAdmissionProgram(right.name).length -
      normalizeAdmissionProgram(left.name).length,
  );

  for (const rawText of [...texts].reverse()) {
    const text = ` ${normalizeAdmissionProgram(rawText)} `;
    const modernScores = extractAdmissionScoresFromText(
      rawText,
      "2014-II_EN_ADELANTE",
    );
    const legacyScores = extractAdmissionScoresFromText(
      rawText,
      "2006-I_A_2014-I",
    );

    for (const program of programs) {
      const names = [program.name, ...program.aliases];
      const matchedName = names.find((name) =>
        text.includes(` ${normalizeAdmissionProgram(name)} `),
      );
      if (!matchedName) continue;

      const normalizedProgram = normalizeAdmissionProgram(matchedName);
      const areaKey = normalizedProgram.replace(/\s+/g, "_");
      const areaScoreProvided =
        modernScores[areaKey] !== undefined ||
        legacyScores[areaKey] !== undefined;
      const escapedProgram = normalizedProgram
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
      const explicitlyNamedAsProgram = new RegExp(
        `\\b(?:programa|carrera|estudiar|ingresar|entrar|pasar|aspirar|aplicar|admitir|admitido|para)\\s+(?:de\\s+|en\\s+|a\\s+)?${escapedProgram}\\b|\\b${escapedProgram}\\s+(?:como\\s+)?(?:programa|carrera)\\b`,
      ).test(text);
      if (areaScoreProvided && !explicitlyNamedAsProgram) continue;

      return program.name;
    }
  }

  return null;
}

function assistantRequestsAdmissionData(text: string): boolean {
  const normalized = normalizeText(text);
  return (
    /puntaj|icfes|saber|areas|pruebas|periodo|ano|pondera|examen|2014/.test(
      normalized,
    ) &&
    /necesito|comparte|indica|por favor|falta|confirma|presentaste|que ano|cuales|enviame|dime/.test(
      normalized,
    )
  );
}

function isAdmissionYearOrPeriodReply(normalizedMessage: string): boolean {
  const cleaned = normalizedMessage
    .replace(/[¿?¡!.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const yearReply =
    /\b20(?:0[6-9]|1\d|2\d)\b/.test(cleaned) &&
    /\b(?:presente|hice|rendi|prueba|examen|periodo|ano)\b/.test(cleaned) &&
    !/\b(?:posgrados?|postgrados?|oferta|convocatoria|calendario|inscripcion(?:es)?)\b/.test(
      cleaned,
    );
  const standaloneYearReply =
    /^(?:(?:la|lo)\s+)?(?:(?:presente|hice|rendi|fue)\s+)?(?:en\s+(?:el\s+)?)?20(?:0[6-9]|1\d|2\d)(?:[-\s]*(?:i|ii))?$/.test(
      cleaned,
    );
  const standalonePeriodReply =
    /^(?:fue\s+)?(?:en\s+(?:el\s+)?)?(?:periodo\s+)?(?:i|ii|1|2|primero?|primer\s+periodo|segundo(?:\s+periodo)?)$/.test(
      cleaned,
    );
  return yearReply || standaloneYearReply || standalonePeriodReply;
}

function isAdmissionScoreMessageRelevant(
  message: string,
  previousAssistant?: ChatMessage,
): boolean {
  const normalizedMessage = normalizeAdmissionProgram(message);
  const hasAreaScores =
    Object.keys(extractAdmissionScoresFromText(message, "2014-II_EN_ADELANTE"))
      .length > 0 ||
    Object.keys(extractAdmissionScoresFromText(message, "2006-I_A_2014-I"))
      .length > 0;
  if (
    ADMISSION_SCORE_FLOW_SIGNAL.test(normalizedMessage) ||
    hasAreaScores
  ) {
    return true;
  }
  return Boolean(
    previousAssistant &&
      assistantRequestsAdmissionData(previousAssistant.content) &&
      (parseStandaloneScore(message) !== null ||
        isAdmissionYearOrPeriodReply(normalizedMessage)),
  );
}

export function buildAdmissionScoreContext(
  message: string,
  history: ChatMessage[] = [],
): AdmissionScoreContext | null {
  const latestAssistant = [...history]
    .reverse()
    .find((entry) => entry.role === "assistant");
  const normalizedMessage = normalizeAdmissionProgram(message);
  const currentAreaScores = {
    ...extractAdmissionScoresFromText(message, "2014-II_EN_ADELANTE"),
    ...extractAdmissionScoresFromText(message, "2006-I_A_2014-I"),
  };
  const currentProgram = findAdmissionProgram([message]);
  const hasKnownCampusInMessage = ADMISSION_REFERENCE_SCORES.some((reference) =>
    normalizedMessage.includes(normalizeAdmissionProgram(reference.campus)),
  );
  const hasPreviousScoreFlow = history.some(
    (entry) =>
      entry.role === "user" &&
      (ADMISSION_SCORE_FLOW_SIGNAL.test(normalizeText(entry.content)) ||
        Object.keys(
          extractAdmissionScoresFromText(entry.content, "2014-II_EN_ADELANTE"),
        ).length > 0 ||
        Object.keys(
          extractAdmissionScoresFromText(entry.content, "2006-I_A_2014-I"),
        ).length > 0),
  );
  const assistantShowsScoreComparison = Boolean(
    latestAssistant &&
      /puntaje|ponderad|comparaci[oó]n|referencia|hist[oó]ric/.test(
        normalizeText(latestAssistant.content),
      ),
  );
  const asksOtherTopic =
    /\b(?:pensum|malla|materias|asignaturas|duracion|semestres?|requisitos?|inscripcion|calendario|fechas?|costo|valor|pin|cupos?\s+especiales|homolog|traslado|transferencia)\b/.test(
      normalizedMessage,
    );
  const isProgramComparisonFollowup =
    !asksOtherTopic &&
    hasPreviousScoreFlow &&
    assistantShowsScoreComparison &&
    ((Boolean(currentProgram) &&
      (/^(?:y\s+)?(?:para|en|con)\s+.+$/.test(normalizedMessage) ||
        /\b(?:alcanza|sirve|pasar|ingresar|entrar|comparar|compara|opcion|opciones|aplicar|aspirar|puntaje|ponderad)\b/.test(
          normalizedMessage,
        ))) ||
      (hasKnownCampusInMessage &&
        /^(?:y\s+)?(?:en|para)\s+.+$/.test(normalizedMessage)));
  const isPendingScoreReply =
    Boolean(latestAssistant && assistantRequestsAdmissionData(latestAssistant.content)) &&
    (parseStandaloneScore(message) !== null ||
      isAdmissionYearOrPeriodReply(normalizedMessage) ||
      Object.keys(currentAreaScores).length > 0);
  const hasCurrentScoreSignal =
    ADMISSION_SCORE_FLOW_SIGNAL.test(normalizedMessage) ||
    Object.keys(currentAreaScores).length > 0;
  if (
    !hasCurrentScoreSignal &&
    !isPendingScoreReply &&
    !isProgramComparisonFollowup
  ) {
    return null;
  }

  const conversation = [
    ...history,
    { role: "user" as const, content: message, timestamp: new Date() },
  ];
  const scoreFlowUserMessages: string[] = [];
  let lastAssistantSeen: ChatMessage | undefined;
  for (const entry of conversation) {
    if (entry.role === "assistant") {
      lastAssistantSeen = entry;
      continue;
    }
    if (isAdmissionScoreMessageRelevant(entry.content, lastAssistantSeen)) {
      scoreFlowUserMessages.push(entry.content);
    }
  }
  const userMessages =
    scoreFlowUserMessages.length > 0 ? scoreFlowUserMessages : [message];
  const allUserMessages = conversation
    .filter((entry) => entry.role === "user")
    .map((entry) => entry.content);
  const { period, examYear, periodNeedsClarification, lastPeriodChangeIndex } =
    getAdmissionPeriod(userMessages);
  const scorePeriod = period || "2014-II_EN_ADELANTE";
  const scores: Record<string, number> = {};

  for (const userMessage of userMessages.slice(lastPeriodChangeIndex)) {
    Object.assign(
      scores,
      extractAdmissionScoresFromText(userMessage, scorePeriod),
    );
  }

  const standaloneScore = parseStandaloneScore(message);
  if (
    standaloneScore !== null &&
    latestAssistant &&
    assistantRequestsAdmissionData(latestAssistant.content)
  ) {
    const requestedAreas = [
      ...new Set(getAdmissionAreasMentioned(latestAssistant.content, scorePeriod)),
    ];
    if (requestedAreas.length === 1) {
      scores[requestedAreas[0]] = standaloneScore;
    }
  }

  const overallScoreMatch = userMessages
    .map((text) => normalizeText(text).match(/\b(?:saque|obtuve|tengo)\s+(\d{3})\b/))
    .find(Boolean);
  const missingAreas = period
    ? getAdmissionAreas(period).filter((area) => scores[area] === undefined)
    : [];

  return {
    program: findAdmissionProgram(allUserMessages),
    period,
    examYear,
    scores,
    missingAreas,
    overallScore: overallScoreMatch ? Number(overallScoreMatch[1]) : null,
    periodNeedsClarification,
  };
}

function formatAdmissionScoreContext(
  context: AdmissionScoreContext | null,
): string {
  if (!context) return "";

  const scoreList = Object.entries(context.scores)
    .map(([area, score]) => `${area}: ${score}`)
    .join("; ");
  const periodDescription = context.period
    ? context.examYear
      ? `${context.period} (inferido del año ${context.examYear})`
      : context.period
    : context.periodNeedsClarification
      ? "No definido: el año 2014 requiere confirmar si fue periodo I o II"
      : "No identificado";
  const missingDescription = context.period
    ? context.missingAreas.length > 0
      ? context.missingAreas.join(", ")
      : "ninguna"
    : "no se puede determinar hasta confirmar el periodo";

  return `CONTEXTO ESTRUCTURADO SABER 11 (extraído de los mensajes del estudiante; no vuelvas a pedir datos ya presentes):
- Programa: ${context.program || "no identificado"}
- Periodo: ${periodDescription}
- Puntajes por área: ${scoreList || "aún no identificados"}
- Áreas faltantes: ${missingDescription}
- Puntaje global mencionado: ${context.overallScore ?? "no indicado"} (no sustituye los puntajes por área ni se usa como ponderado)
Usa estos datos como fuente de verdad para los parámetros de calcular_puntaje_ponderado. Si están completos, invoca la herramienta ahora. Si falta algo, pregunta únicamente por los datos indicados como faltantes; una respuesta numérica breve corresponde a la única área que se solicitó en el turno anterior.`;
}

export function buildAdmissionTargetScoreAnswer(
  message: string,
  history: ChatMessage[] = [],
): GptQueryResult | null {
  const normalizedMessage = normalizeAdmissionProgram(message);
  const asksToCalculateOwnScore =
    /\b(?:calcular|calculo|comparar|compara|mi\s+puntaje|mi\s+ponderado)\b/.test(
      normalizedMessage,
    );
  const asksForReferenceLinks =
    !asksToCalculateOwnScore &&
    /\b(?:donde|enlace|link|url|ver|consultar|acceder|muestrame|dame)\b[\s\S]{0,40}\b(?:simulador|puntajes?\s+(?:de\s+)?referencia|puntajes?\s+historicos?)\b/.test(
      normalizedMessage,
    );
  const asksForTargetScore =
    !asksToCalculateOwnScore &&
    (/\b(?:que|cual|cuanto)\b[\s\S]{0,50}\b(?:puntajes?|corte)\b/.test(
      normalizedMessage,
    ) ||
      /\b(?:puntajes?|corte)\b[\s\S]{0,50}\b(?:debo|necesito|sacar|alcanzar)\b/.test(
        normalizedMessage,
      ) ||
      /\b(?:puntajes?\s+(?:de\s+)?(?:referencia|corte|minimo|maximo|historicos?)|nota\s+de\s+corte|corte\s+(?:de\s+)?(?:admision|ingreso))\b/.test(
        normalizedMessage,
      ));
  if (!asksForTargetScore && !asksForReferenceLinks) return null;

  const latestAssistant = [...history]
    .reverse()
    .find((entry) => entry.role === "assistant");
  const previousScoreFlow = history.some(
    (entry) =>
      entry.role === "user" &&
      (ADMISSION_SCORE_FLOW_SIGNAL.test(normalizeText(entry.content)) ||
        Object.keys(
          extractAdmissionScoresFromText(entry.content, "2014-II_EN_ADELANTE"),
        ).length > 0 ||
        Object.keys(
          extractAdmissionScoresFromText(entry.content, "2006-I_A_2014-I"),
        ).length > 0),
  );
  if (
    previousScoreFlow &&
    latestAssistant &&
    /ponderad|comparaci[oó]n|referencia|hist[oó]ric/.test(
      normalizeText(latestAssistant.content),
    )
  ) {
    return null;
  }

  const hasAreaScores =
    Object.keys(
      extractAdmissionScoresFromText(
        message,
        "2014-II_EN_ADELANTE",
      ),
    ).length > 0 ||
    Object.keys(extractAdmissionScoresFromText(message, "2006-I_A_2014-I"))
      .length > 0;
  if (hasAreaScores || parseStandaloneScore(message) !== null) return null;

  const program = findAdmissionProgram([
    ...history
      .filter((entry) => entry.role === "user")
      .map((entry) => entry.content),
    message,
  ]);
  if (!program) {
    if (asksForReferenceLinks) {
      return {
        response: `Puedes consultar los [puntajes históricos de referencia](${config.admision.puntajesReferenciaUrl}) (2026-1, aplicables como referencia para 2027-1) y el [simulador oficial](${config.admision.simuladorUrl}). Si quieres que calcule tu puntaje ponderado aquí, dime el programa, el año en que presentaste Saber 11 y tus puntajes por área.`,
        documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
      };
    }
    return null;
  }

  // Medicina tiene régimen especial propio (Acuerdos 090 y 414 de 2026) indexado en RAG.
  if (normalizeAdmissionProgram(program) === "medicina") {
    return null;
  }

  let references = ADMISSION_REFERENCE_SCORES.filter(
    (reference) =>
      normalizeAdmissionProgram(reference.program) ===
      normalizeAdmissionProgram(program),
  );
  const normalizedQuery = normalizeAdmissionProgram(message);
  const requestedCampus = [...new Set(
    references
      .map((reference) => reference.campus)
      .filter((campus) =>
        normalizedQuery.includes(normalizeAdmissionProgram(campus)),
      ),
  )];
  const requestedShift = [...new Set(
    references
      .map((reference) => reference.shift)
      .filter((shift) =>
        normalizedQuery.includes(normalizeAdmissionProgram(shift)),
      ),
  )];
  if (requestedCampus.length > 0) {
    references = references.filter((reference) =>
      requestedCampus.includes(reference.campus),
    );
  }
  if (requestedShift.length > 0) {
    references = references.filter((reference) =>
      requestedShift.includes(reference.shift),
    );
  }

  const response =
    references.length > 0
      ? `Para **${program}**, el rango histórico de puntaje ponderado registrado para 2026-1 (aplicable a 2027-1) es:\n${references
          .map(
            (reference) =>
              `- **${reference.campus}, jornada ${reference.shift}:** ${reference.minimum}–${reference.maximum}.`,
          )
          .join("\n")}\n\nEs una referencia histórica, no un puntaje mínimo garantizado para la próxima convocatoria. Puedes revisar los [puntajes históricos](${config.admision.puntajesReferenciaUrl}) o calcular tu ponderado con el [simulador oficial](${config.admision.simuladorUrl}).`
      : `No encontré un puntaje histórico verificable para **${program}**, así que no voy a inventar una cifra. Puedes comprobarlo en el [simulador oficial](${config.admision.simuladorUrl}).`;

  return {
    response,
    documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
  };
}

export function buildAdmissionScoreCalculationAnswer(
  message: string,
  history: ChatMessage[] = [],
): GptQueryResult | null {
  const context = buildAdmissionScoreContext(message, history);
  if (!context) return null;

  const normalizedCurrentMessage = normalizeAdmissionProgram(message);
  const hasScoresInContext = Object.keys(context.scores).length > 0;
  // Permite que consultas informativas sobre requisitos/puntajes de Medicina
  // sin puntajes propios vayan a RAG (Acuerdos 090 y 414 de 2026).
  if (
    context.program &&
    normalizeAdmissionProgram(context.program) === "medicina" &&
    !hasScoresInContext &&
    !/\b(?:calcular|calculo|ponderad|simulador)\b/.test(
      normalizedCurrentMessage,
    )
  ) {
    return null;
  }

  if (context.periodNeedsClarification) {
    return {
      response:
        "Para aplicar la ponderación correcta, confirma si presentaste el examen en 2014-I o en 2014-II.",
      documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
    };
  }
  const period = context.period;
  if (!period) {
    const response =
      context.overallScore !== null && !hasScoresInContext
        ? `El puntaje global (${context.overallScore}) no sustituye el puntaje ponderado, porque cada programa asigna pesos distintos por área. Para calcular tu puntaje ponderado, dime en qué año presentaste Saber 11 (si fue en 2014, indica si fue 2014-I o 2014-II) y comparte tus puntajes por área.`
        : !hasScoresInContext
          ? "Para calcular tu puntaje ponderado, dime en qué año presentaste Saber 11 (si fue en 2014, indícame también si fue en el periodo I o II) y comparte tus puntajes por área."
          : "Para calcular tu puntaje ponderado, dime en qué año presentaste Saber 11. Si fue en 2014, indícame también si fue en el periodo I o II.";
    return {
      response,
      documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
    };
  }
  if (context.missingAreas.length > 0) {
    return {
      response: `Para calcular el ponderado faltan estos puntajes: ${context.missingAreas
        .map((area) => ADMISSION_AREA_LABELS[area])
        .join(", ")}. Envíame solo esos datos.`,
      documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
    };
  }

  const programs = context.program
    ? getMatchingAdmissionPrograms(context.program)
    : ADMISSION_PROGRAM_WEIGHTS;
  if (context.program && programs.length === 0) {
    return {
      response: `No encontré una ponderación verificada para **${context.program}**; no voy a estimarla. Puedes consultar el [simulador oficial](${config.admision.simuladorUrl}).`,
      documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
    };
  }

  const allUserMessages = [
    ...history
      .filter((entry) => entry.role === "user")
      .map((entry) => entry.content),
    message,
  ];
  let campusScopeStart = 0;
  for (let index = allUserMessages.length - 1; index >= 0; index -= 1) {
    if (findAdmissionProgram([allUserMessages[index]])) {
      campusScopeStart = index;
      break;
    }
  }
  const campusScopeMessages = allUserMessages
    .slice(campusScopeStart)
    .map(normalizeAdmissionProgram);

  const results = programs.map((program) => {
    const weightedScore = Number(
      calculateWeightedAdmissionScore(
        context.scores,
        getAdmissionWeights(program, period),
        getAdmissionAreas(period),
      ).toFixed(2),
    );
    let references = ADMISSION_REFERENCE_SCORES.filter(
      (reference) =>
        normalizeAdmissionProgram(reference.program) ===
        normalizeAdmissionProgram(program.name),
    );
    let requestedCampuses: string[] = [];
    for (const scopeText of [...campusScopeMessages].reverse()) {
      const matchedCampuses = references
        .filter((reference) =>
          scopeText.includes(normalizeAdmissionProgram(reference.campus)),
        )
        .map((reference) => reference.campus);
      if (matchedCampuses.length > 0) {
        requestedCampuses = matchedCampuses;
        break;
      }
    }
    let requestedShifts: string[] = [];
    for (const scopeText of [...campusScopeMessages].reverse()) {
      const matchedShifts = references
        .filter((reference) =>
          scopeText.includes(normalizeAdmissionProgram(reference.shift)),
        )
        .map((reference) => reference.shift);
      if (matchedShifts.length > 0) {
        requestedShifts = matchedShifts;
        break;
      }
    }
    if (requestedCampuses.length > 0) {
      references = references.filter((reference) =>
        requestedCampuses.includes(reference.campus),
      );
    }
    if (requestedShifts.length > 0) {
      references = references.filter((reference) =>
        requestedShifts.includes(reference.shift),
      );
    }

    return {
      program: program.name,
      weightedScore,
      references,
    };
  });

  const resultLines = results.map(({ program, weightedScore, references }) => {
    const comparison =
      references.length > 0
        ? references
            .map((reference) => {
              const status =
                weightedScore > reference.maximum
                  ? "supera el máximo"
                  : weightedScore < reference.minimum
                    ? "está por debajo del mínimo"
                    : "está dentro del rango";
              return `${reference.campus}, jornada ${reference.shift}: referencia ${reference.minimum}–${reference.maximum}; tu puntaje ${status} histórico.`;
            })
            .join(" ")
        : "No hay una referencia histórica para la sede y jornada consultadas; no la sustituiré por otra.";
    return `- **${program}: ${weightedScore}.** ${comparison}`;
  });

  return {
    response: `Tu puntaje ponderado${context.examYear ? ` para Saber 11 de ${context.examYear}` : ""} es:\n${resultLines.join("\n")}\n\nLa referencia disponible corresponde a 2026-1 y orienta sobre 2027-1; no garantiza admisión. Puedes revisar el [simulador oficial](${config.admision.simuladorUrl}) y los [puntajes históricos](${config.admision.puntajesReferenciaUrl}).`,
    documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
  };
}

function getMatchingAdmissionPrograms(
  requestedProgram: string | null,
): typeof ADMISSION_PROGRAM_WEIGHTS {
  if (!requestedProgram) return [];

  const query = normalizeAdmissionProgram(requestedProgram);
  const exactMatches = ADMISSION_PROGRAM_WEIGHTS.filter((entry) =>
    [entry.name, ...entry.aliases].some(
      (name) => normalizeAdmissionProgram(name) === query,
    ),
  );
  if (exactMatches.length > 0) return exactMatches;

  // Si el nombre corresponde exactamente a un programa del catálogo sin
  // ponderación verificada (por ejemplo, Medicina), no lo sustituyas por otro
  // programa con coincidencia parcial de tokens (como Medicina Veterinaria).
  const isKnownUnweightedProgram = localData
    .getProgramas()
    .some((program) => normalizeAdmissionProgram(program.prog_nombre) === query);
  if (isKnownUnweightedProgram) return [];

  const queryTokens = query.split(" ").filter((token) => token.length > 2);
  if (queryTokens.length === 0) return [];
  return ADMISSION_PROGRAM_WEIGHTS.filter((entry) => {
    const searchable = normalizeAdmissionProgram(
      [entry.name, ...entry.aliases].join(" "),
    );
    return queryTokens.every((token) => searchable.includes(token));
  });
}

// Keywords that indicate a pensum/academic plan query
const PENSUM_KEYWORDS =
  /pensum|malla\s+curricular|materias|asignaturas|semestre|plan\s+(?:de\s+estudio|curricular)|que\s+se\s+ve|clases\s+de/i;
const PENSUM_SUBJECT_QUERY =
  /pensum|malla\s+curricular|materias|asignaturas|que\s+(?:se\s+)?ve|clases\s+de/i;
const IMPLICIT_PENSUM_FOLLOWUP =
  /^(?:ahora|y\s+ahora|dame|quiero|mu[eé]strame|muestra(?:me)?|el)\b/i;

// Preguntas por la oferta académica ("¿qué programas/carreras hay?", "dime
// las carreras de Lorica", "programas que hay en Sahagún"...). En vez de
// mantener una lista de frases exactas (frágil ante variaciones de orden de
// palabras), se activa solo cuando la frase solicita explícitamente una
// oferta/listado. Las preguntas sobre costos, admisión, requisitos o el perfil
// de un programa deben continuar por sus rutas específicas.
const REGISTRATION_COST_QUERY =
  /(?:valor|costo|precio|cuanto|vale)[\s\S]{0,80}\b(?:pin|inscripcion|matricula)\b|\b(?:pin|inscripcion|matricula)\b[\s\S]{0,80}(?:valor|costo|precio|cuanto|vale)|derecho\s+de\s+inscripcion/i;
const REGISTRATION_PORTAL_QUERY =
  /(?:donde|como|cual\s+es|via|enlace|link|liga|portal|pagina)[\s\S]{0,80}(?:inscrib|inscripcion|registro)/i;
const MULTIPLE_PROGRAM_QUERY =
  /\b(?:puedo|es\s+posible|se\s+puede)\b[\s\S]{0,100}\b(?:inscrib\w*|registr\w*|seleccion\w*)\b[\s\S]{0,100}\b(?:en\s+(?:dos|tres|cuatro|varios)|mas\s+de\s+un|varios)\s+programas?\b|\b(?:en\s+(?:dos|tres|cuatro|varios)|mas\s+de\s+un|varios)\s+programas?\b/i;
const ADMISSION_RESULTS_QUERY =
  /\b(?:donde|como)\b[\s\S]{0,100}\b(?:consult\w*|ver)\b[\s\S]{0,50}\b(?:resultados?|admitidos?)\b/i;
const DURATION_QUERY =
  /\b(?:duraci[oó]n|dura|cu[aá]ntos?\s+semestres?|cu[aá]ntos?\s+a[nñ]os?)\b/i;
const ADMISSION_BENEFIT_SIGNAL =
  /beneficio|exoneraci[oó]n|cupos? especial(es)?|admisi[oó]n especial|acuerdo\s*062|comunidad(es)?|discapacidad|v[íi]ctima|veterano|desmovilizado|requisito|circunscripci[oó]n|indio|desplazado/i;
const ADMISSION_GROUP_SIGNAL =
  /v[íi]ctima|ind[ií]gena|indio|afro|palenquer|raizal|rrom|desplazado|circunscripci[oó]n|deportista|veterano|discapacidad/i;
const MEDICINE_PROGRAM_SIGNAL =
  /\bmedicina\b(?!\s+veterinaria)|\bm[eé]dico\b/i;
const MEDICINE_SPECIAL_ADMISSION_SIGNAL =
  /acuerdo\s*(?:no\.?\s*)?(?:090|414)|modelo\s+especial\s+de\s+admisi[oó]n|distribuci[oó]n\s+de\s+cupos/i;

const POSGRADO_KEYWORDS = /posgrado|postgrado|maestr[ií]a|m[aá]ster(?:es)?|master(?:es)?|doctorado|especializaci[oó]n|especialidad(?:es)?/i;
const PREGRADO_KEYWORDS = /pregrado/i;
const ADMISSION_RESULTS_DATE_QUERY =
  /(?:cu[aá]ndo|fecha|d[ií]a).*(?:publican|salen|resultados?|admitidos?)|(?:publican|salen).*(?:resultados?|admitidos?)/i;

function isExplicitUndergraduateCatalogQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  const mentionsCampus = localData.getSedes().some((campus) =>
    normalizedMessage.includes(normalizeText(campus)),
  );
  return (
    !mentionsCampus &&
    isAcademicOfferingQuery(message) &&
    !POSGRADO_KEYWORDS.test(normalizedMessage) &&
    !/\bque\s+(?:puedo\s+)?estudiar\b|\b(?:recomend|orienta)\w*/.test(
      normalizedMessage,
    ) &&
    (PREGRADO_KEYWORDS.test(normalizedMessage) ||
      /\bcarreras?\b/.test(normalizedMessage))
  );
}

function findUnrecognizedCampus(
  message: string,
): { name: string; suggestion?: string } | null {
  const normalizedMessage = normalizeText(message)
    .replace(/[¿?¡!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const hasCampusContext =
    /\b(?:sede|sedes|campus)\b/.test(normalizedMessage) ||
    (isAcademicOfferingQuery(message) && /\ben\b/.test(normalizedMessage));
  if (!hasCampusContext) return null;

  const knownCampuses = localData.getSedes();
  if (
    knownCampuses.some((campus) =>
      normalizedMessage.includes(normalizeText(campus)),
    )
  ) {
    return null;
  }

  const normalizedLocation = normalizedMessage.match(
    /\ben\s+([a-z]+(?:\s+[a-z]+){0,3})$/,
  )?.[1];
  if (
    !normalizedLocation ||
    /\b(?:virtual|distancia|pregrado|posgrado|202[0-9])\b/.test(
      normalizedLocation,
    )
  ) {
    return null;
  }

  const rawMessage = message.replace(/[¿?¡!.,;:]/g, " ").replace(/\s+/g, " ").trim();
  const displayName =
    rawMessage.match(
      /\ben\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+){0,3})$/i,
    )?.[1] ?? normalizedLocation;
  const closestCampus = knownCampuses
    .map((campus) => ({
      campus,
      score: calculateSimilarity(normalizedLocation, normalizeText(campus)),
    }))
    .sort((left, right) => right.score - left.score)[0];

  return {
    name: displayName,
    ...(closestCampus && closestCampus.score >= 0.74
      ? { suggestion: closestCampus.campus }
      : {}),
  };
}

function hasInstitutionalQueryContext(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    /\b(?:universidad|unicordoba|cordoba|admis\w*|inscrip\w*|matricul\w*|pregrado|posgrado|programas?|carreras?|materias?|pensum|semestres?|cupos?|sedes?|campus|facultades?|acuerdos?|resoluciones?|calendarios?|horarios?|puntajes?|saber\s*11|requisitos?|becas?|estudiantes?|aspirantes?|pep|bienestar|biblioteca)\b/.test(
      normalizedMessage,
    ) || Boolean(localData.findProgramInQuery(message))
  );
}

function formatCorrectionSuggestion(term: string): string {
  const displayNames: Record<string, string> = {
    inscripcion: "inscripción",
    matricula: "matrícula",
    admision: "admisión",
    requisito: "requisito",
    puntaje: "puntaje",
  };
  return displayNames[term] || term;
}

function isPregradoRegistrationPeriodQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  const requestedYear = normalizedMessage.match(/\b20\d{2}\b/)?.[0];

  return (
    /pregrado|pregado/.test(normalizedMessage) &&
    !POSGRADO_KEYWORDS.test(normalizedMessage) &&
    (!requestedYear || requestedYear === "2027") &&
    !/\b2027\s*[-–]?\s*(?:ii|2)\b/.test(normalizedMessage) &&
    !isCompoundQuestion(message) &&
    isAcademicCalendarQuery(message) &&
    /\binscrip\w*\b/.test(normalizedMessage) &&
    /\b(?:cuando|fechas?|abr\w*|apertura|inici\w*|empiez\w*|periodos?|plazos?|calendario)\b/.test(
      normalizedMessage,
    )
  );
}

function isCompleteCatalogFollowup(message: string): boolean {
  const normalizedMessage = normalizeText(message)
    .replace(/[¿?¡!.,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return /^(?:(?:dame|muestrame|listame)(?:los|las)?(?:\s+(?:todos|todas))?|(?:(?:los|las)\s+)?(?:todos|todas)|quiero\s+(?:ver\s+)?(?:(?:los|las)\s+)?(?:todos|todas)|son\s+todos|si\s+(?:quiero\s+)?(?:todos|todas))$/.test(
    normalizedMessage,
  );
}

function buildUndergraduateCatalogResponse(): string | null {
  const programs = Array.from(
    new Map(
      localData
        .getProgramas()
        .map((program) => [normalizeText(program.prog_nombre), program]),
    ).values(),
  ).sort(
    (a, b) =>
      a.facultad_nombre.localeCompare(b.facultad_nombre, "es") ||
      a.prog_nombre.localeCompare(b.prog_nombre, "es"),
  );

  if (programs.length === 0) return null;

  const programsByFaculty = new Map<string, string[]>();
  for (const program of programs) {
    const facultyPrograms =
      programsByFaculty.get(program.facultad_nombre) ?? [];
    facultyPrograms.push(program.prog_nombre);
    programsByFaculty.set(program.facultad_nombre, facultyPrograms);
  }

  const listing = Array.from(programsByFaculty, ([faculty, names]) =>
    `### ${faculty}\n${names.map((name) => `- ${name}`).join("\n")}`,
  ).join("\n\n");

  return `El catálogo académico local registra ${programs.length} programas de pregrado:\n\n${listing}\n\nLa oferta de admisión puede variar según la convocatoria. Para confirmar cuáles están habilitados en 2027-I, consulta el [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}).`;
}

function buildMissingDurationResponse(): string {
  return "Con gusto te ayudo a verificarlo. ¿De qué programa académico quieres consultar la duración o el pensum?";
}

function findProgramForPensumQuery(
  message: string,
  history: ChatMessage[],
): string | null {
  const currentProgram = localData.buscarProgramaPorKeyword(message);
  if (currentProgram) return currentProgram;

  const previousProgramMessage = [...history]
    .slice(-8)
    .reverse()
    .find(
      (entry) =>
        entry.role === "user" &&
        localData.buscarProgramaPorKeyword(entry.content) !== null,
    );

  return previousProgramMessage
    ? localData.buscarProgramaPorKeyword(previousProgramMessage.content)
    : null;
}

function buildProgramStudyContext(
  query: string,
  programName: string,
  sourcePensum: CompletePensum | null = localData.getPensumCompleto(programName),
): string | null {
  const pensum = sourcePensum;
  if (!pensum) return null;

  const normalizedQuery = normalizeText(query);
  const asksDuration = DURATION_QUERY.test(normalizedQuery);
  const asksSubjects =
    PENSUM_SUBJECT_QUERY.test(normalizedQuery) ||
    (PENSUM_KEYWORDS.test(normalizedQuery) && !asksDuration);
  const lines = [`## Pensum de ${pensum.programa}`];

  if (asksDuration) {
    lines.push(
      `**Duración registrada:** ${Object.keys(pensum.semestres).length} semestres.`,
    );
  }

  if (
    asksSubjects &&
    pensum.creditosTotales !== "NO ESPECIFICADO"
  ) {
    lines.push(`**Créditos totales del pensum:** ${pensum.creditosTotales}.`);
  }

  if (asksSubjects) {
    const semester = extractSemestre(query);
    const requestedSemesters = semester
      ? [[semester, pensum.semestres[semester]] as const]
      : Object.entries(pensum.semestres).sort(
          ([left], [right]) => Number(left) - Number(right),
        );

    for (const [semesterNumber, subjects] of requestedSemesters) {
      lines.push("", `### Semestre ${semesterNumber}`);
      if (!subjects || subjects.length === 0) {
        lines.push("No encontré materias para este semestre en el pensum cargado.");
        continue;
      }

      lines.push(...subjects.map((subject) => `- ${formatMateria(subject)}`));
      const semesterCredits = subjects[0].total_creditos_semestre;
      if (semesterCredits !== "NO ESPECIFICADO") {
        lines.push("", `**Total de créditos:** ${semesterCredits}`);
      }
    }
  }

  return asksDuration || asksSubjects ? lines.join("\n") : null;
}

function getCompletePensumFromRecords(
  records: MateriaPensum[],
  programName: string,
  requestedCampus?: string,
): CompletePensum | null {
  const matchingRecords = records.filter(
    (record) => normalizeText(record.programa) === normalizeText(programName),
  );
  const groupedRecords = new Map<string, MateriaPensum[]>();

  for (const record of matchingRecords) {
    const key = [
      normalizeText(record.unid_nombre),
      normalizeText(record.jornada),
      normalizeText(record.pensum),
    ].join("|");
    const group = groupedRecords.get(key) || [];
    group.push(record);
    groupedRecords.set(key, group);
  }

  const requestedCampusName = requestedCampus
    ? normalizeText(requestedCampus)
    : undefined;
  const completePensums = [...groupedRecords.values()]
    .filter(
      (group) =>
        !requestedCampusName ||
        normalizeText(group[0].unid_nombre).includes(requestedCampusName),
    )
    .map((group) => {
      const semestres: Record<string, MateriaPensum[]> = {};
      const uniqueSubjects = new Map<string, MateriaPensum>();

      for (const subject of group) {
        semestres[subject.semestre] ||= [];
        semestres[subject.semestre].push(subject);
        uniqueSubjects.set(
          `${subject.semestre}|${subject.codigo_materia}|${normalizeText(subject.materia)}`,
          subject,
        );
      }

      const semesters = Object.keys(semestres)
        .map(Number)
        .sort((left, right) => left - right);
      const expectedCredits = Number.parseInt(
        group[0].numero_de_creditos_pensum,
        10,
      );
      const recordedCredits = [...uniqueSubjects.values()].reduce(
        (total, subject) => {
          const credits = Number.parseInt(subject.creditos, 10);
          return Number.isFinite(credits) ? total + credits : total;
        },
        0,
      );
      const isComplete =
        Number.isFinite(expectedCredits) &&
        expectedCredits > 0 &&
        expectedCredits === recordedCredits &&
        semesters.length > 0 &&
        semesters.every((semester, index) => semester === index + 1);

      return {
        isComplete,
        semesterCount: semesters.length,
        courseCount: uniqueSubjects.size,
        pensum: {
          programa: group[0].programa,
          jornada: group[0].jornada,
          pensum: group[0].pensum,
          creditosTotales: group[0].numero_de_creditos_pensum,
          semestres,
        },
      };
    })
    .filter((candidate) => candidate.isComplete)
    .sort(
      (left, right) =>
        right.semesterCount - left.semesterCount ||
        right.courseCount - left.courseCount,
    );

  return completePensums[0]?.pensum || null;
}

function extractStudentName(messages: string[]): string | undefined {
  const conversation = messages.join("\n");
  const match =
    conversation.match(/\bme llamo\s+([\p{L}][\p{L}'-]*)/iu) ||
    conversation.match(
      /\bsoy\s+(?!de\b|estudiante\b|aspirante\b)([\p{L}][\p{L}'-]*)/iu,
    );
  return match?.[1];
}

function formatProgramDisplayName(programName: string): string {
  const smallWords = new Set(["de", "del", "la", "las", "los", "y", "en", "con"]);
  return programName
    .toLocaleLowerCase("es-CO")
    .split(/\s+/)
    .map((word, index) =>
      index > 0 && smallWords.has(word)
        ? word
        : `${word.charAt(0).toLocaleUpperCase("es-CO")}${word.slice(1)}`,
    )
    .join(" ");
}

// Keywords that indicate the student is asking about a program's PEP
// (Proyecto Educativo del Programa: perfil profesional, misión, objetivos,
// etc.), as opposed to a general question (reglamentos, admisión, etc).
// The vector store mixes reglamentos (ej. Acuerdo 062) con los PEP de cada
// carrera; sin este filtro, un PEP de un programa que nadie mencionó puede
// colarse con buen score en preguntas que no tienen nada que ver.
const PEP_PROFILE_KEYWORDS =
  /perfil (profesional|ocupacional)|proyecto educativo|\bPEP\b|misión del programa|visión del programa|competencias del programa|líneas de investigación|campos ocupacionales/i;

// Preguntas que piden un detalle exhaustivo, o que mencionan "requisito(s)"
// en cualquier forma (ej. "qué requisitos piden", "requisitos exactos"),
// se benefician de traer más fragmentos del documento: varios capítulos del
// Acuerdo 062 tienen listas de requisitos casi idénticas entre sí, y una
// búsqueda angosta puede traer la lista de un capítulo vecino en vez de la
// del capítulo correcto. "requisito(s)" es justo la palabra donde vive ese
// problema — no se amplía a preguntas de otro tipo (fechas, cupos,
// porcentajes, etc.), para no pagar la latencia extra donde no hace falta.
const DETAIL_QUERY_KEYWORDS =
  /\brequisitos?\b|todos los requisitos|lista completa|en detalle|exactamente qu[eé]|cu[aá]les son (todos|los requisitos)/i;

/**
 * Extracts a semester number from a query string (e.g. "tercer semestre" → "3")
 */
function extractSemestre(query: string): string | undefined {
  const numeric = query.match(
    /semestre\s+(\d+)|(\d+)\s*(er|do|to|vo|no|avo)?\.?\s*semestre/i,
  );
  if (numeric) return numeric[1] ?? numeric[2];
  const words: Record<string, string> = {
    primer: "1",
    primero: "1",
    segundo: "2",
    tercer: "3",
    tercero: "3",
    cuarto: "4",
    quinto: "5",
    sexto: "6",
    septimo: "7",
    séptimo: "7",
    octavo: "8",
    noveno: "9",
    decimo: "10",
    décimo: "10",
  };
  const norm = normalizeText(query);
  for (const [word, num] of Object.entries(words)) {
    if (norm.includes(word)) return num;
  }
  return undefined;
}

/**
 * Builds a plain-text pensum context block from local JSON data.
 * Returns null if no matching program is found.
 */
function buildPensumContext(query: string): string | null {
  const programaNombre = localData.buscarProgramaPorKeyword(query);
  if (!programaNombre) return null;

  const semestre = extractSemestre(query);
  const materias = localData.getMaterias(programaNombre, semestre);

  if (materias.length === 0) return null;

  if (semestre) {
    const lines = [
      `## Pensum de ${programaNombre}`,
      `### Semestre ${semestre}`,
      ...materias.map((m) => `- ${formatMateria(m)}`),
    ];
    const total = materias[0].total_creditos_semestre;
    if (total !== "NO ESPECIFICADO") {
      lines.push("", `**Total de créditos:** ${total}`);
    }

    return lines.join("\n");
  }

  // Full pensum
  const pensumCompleto = localData.getPensumCompleto(programaNombre);
  if (!pensumCompleto) return null;

  const lines = [
    `## Pensum de ${pensumCompleto.programa}`,
    `**Jornada:** ${pensumCompleto.jornada}  `,
    `**Versión:** ${pensumCompleto.pensum}  `,
    `**Créditos totales:** ${pensumCompleto.creditosTotales}`,
  ];
  for (const [sem, mats] of Object.entries(pensumCompleto.semestres).sort(
    ([a], [b]) => parseInt(a) - parseInt(b),
  )) {
    lines.push("", `### Semestre ${sem}`);
    for (const m of mats) {
      lines.push(`- ${formatMateria(m)}`);
    }
    const total = mats[0].total_creditos_semestre;
    if (total !== "NO ESPECIFICADO") {
      lines.push("", `**Total de créditos del semestre:** ${total}`);
    }
  }
  return lines.join("\n");
}

function formatMateria(materia: {
  materia: string;
  codigo_materia: string;
  creditos: string;
}): string {
  const details = [
    materia.codigo_materia.startsWith("SIN_CODIGO_")
      ? ""
      : `código: ${materia.codigo_materia}`,
    materia.creditos === "NO ESPECIFICADO"
      ? ""
      : `créditos: ${materia.creditos}`,
  ]
    .filter(Boolean)
    .join(", ");

  return `${materia.materia}${details ? ` (${details})` : ""}`;
}

function isMedicineSpecificDocument(filename: string, content: string): boolean {
  const documentName = normalizeText(filename);
  if (/medicina|medico|cupos.*especiales/.test(documentName)) return true;

  const normalizedContent = normalizeText(content);
  return (
    /cupo[s]?\s+(?:especial(?:es)?|poblacional(?:es)?)/.test(
      normalizedContent,
    ) &&
    /programa\s+de\s+medicina/.test(normalizedContent)
  );
}

function isMedicineSpecialAdmissionDocument(
  filename: string,
  content: string,
): boolean {
  const documentText = normalizeText(`${filename}\n${content}`);
  return (
    MEDICINE_SPECIAL_ADMISSION_SIGNAL.test(documentText) &&
    MEDICINE_PROGRAM_SIGNAL.test(documentText)
  );
}

function studentPreviouslyMentionedMedicine(
  history: ChatMessage[],
): boolean {
  return history.some(
    (item) =>
      item.role === "user" && MEDICINE_PROGRAM_SIGNAL.test(item.content),
  );
}

function isImplicitPensumQuery(
  message: string,
  contextualSearchQuery: string,
  history: ChatMessage[],
): boolean {
  if (isStudentProcedureQuery(message)) return false;
  if (PENSUM_KEYWORDS.test(message)) return true;
  if (!IMPLICIT_PENSUM_FOLLOWUP.test(message)) return false;

  const program = localData.buscarProgramaPorKeyword(message);
  if (!program) return false;

  const followedOffering = history.some((item) =>
    item.role === "assistant"
      ? /oferta acad[eé]mica|programas de pregrado|programas de posgrado/i.test(
          item.content,
        )
      : /programas?|carreras?/i.test(item.content),
  );

  return followedOffering || contextualSearchQuery !== message;
}

function formatHistoryForPrompt(history: ChatMessage[] = []): string {
  const recent = history.slice(-8);
  if (recent.length === 0) return "Sin historial previo.";

  return recent
    .map((message) => {
      const role = message.role === "assistant" ? "Asistente" : "Usuario";
      return `${role}: ${message.content}`;
    })
    .join("\n");
}

function buildSessionMemory(
  history: ChatMessage[],
  currentMessage: string,
): string {
  const userMessages = [
    ...history.filter((entry) => entry.role === "user").map((entry) => entry.content),
    currentMessage,
  ];
  let userName: string | undefined;
  const programs = new Map<string, string>();

  for (const message of userMessages) {
    const nameMatch =
      message.match(
        /\b(?:me llamo|mi nombre es|puedes llamarme)\s+([\p{L}]+(?:[\s'-]+[\p{L}]+){0,2})/iu,
      ) ||
      message.match(
        /\bsoy\s+([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,2})/,
      );
    if (nameMatch) userName = nameMatch[1].trim();

    const program = localData.findProgramInQuery(message);
    if (
      program &&
      (/programa|carrera|estudi|pensum|inscrib|me interesa|quiero saber/i.test(
        message,
      ) ||
        normalizeText(message).includes(normalizeText(program.prog_nombre)))
    ) {
      programs.set(program.prog_id, program.prog_nombre);
    }
  }

  return [
    `Nombre compartido: ${userName || "no indicado"}`,
    `Programas de interés mencionados: ${
      [...programs.values()].join(", ") || "ninguno identificado"
    }`,
  ].join("\n");
}

const SHORT_FOLLOWUP_MAX_WORDS = 6;
const CONTINUATION_SIMILARITY_THRESHOLD = 0.35;
const EMBEDDING_MODEL = "text-embedding-3-small";
const RELATIVE_SCORE_FLOOR = 0.5;
const DETAIL_QUERY_RELATIVE_SCORE_FLOOR = 0.3;

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Word-count fallback used only if the embeddings call fails (rate limit,
 * network error, etc). Calibrated empirically: pure similarity is more
 * reliable than this for short/unrelated follow-ups (see
 * scripts/calibrate-embeddings.js), but this keeps the feature degrading
 * gracefully instead of throwing.
 */
function isShortFollowupHeuristic(message: string): boolean {
  return message.trim().split(/\s+/).filter(Boolean).length <= SHORT_FOLLOWUP_MAX_WORDS;
}

export class GptAgentService {
  private client: OpenAI;
  private agent: Agent;
  private config: GptAgentConfig;
  private completePensumCache = new Map<string, CompletePensum>();

  constructor(config: Partial<GptAgentConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };

    this.client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY ?? "" });

    this.agent = new Agent({
      name: "CORI",
      instructions: `Eres CORI, guía universitaria oficial de la Universidad de Córdoba. Mantén un tono cercano, empático, amigable y orientador, con rigor institucional.

REGLAS:
1. Cuando recibas contexto de documentos, usa esa información como fuente principal y no inventes datos específicos que no estén allí.
2. Si el estudiante hace una pregunta general de orientación, responde de forma útil y amigable con recomendaciones generales, sin presentar datos institucionales no verificados como hechos.
3. Si falta información, no inventes; explica amablemente qué dato falta, pregunta lo necesario y sugiere una opción relacionada. Nunca respondas únicamente "No tengo esa información".
4. Cita el documento cuando sea relevante.
5. Sé preciso cuando uses documentos y cercano cuando orientes de forma general.
6. No asumas un programa, sede o tema nuevo. Para seguimientos breves, usa el último programa o grupo que la persona haya mencionado explícitamente en esta sesión; si hay más de una interpretación, pide aclaración.
7. Si la nueva pregunta del estudiante cambia de tema respecto al historial, responde solo sobre el tema nuevo; no arrastres ni repitas información de la pregunta anterior.
8. Toda respuesta sobre normas, requisitos o procesos debe citar el Acuerdo o Resolución exactos (y artículo si aparece) que la sustenta. Añade un enlace oficial si el documento, sus metadatos o el contexto lo incluyen; nunca inventes una norma o URL. Si falta la fuente, acláralo y orienta a la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}).
8a. Para la inscripción, incluye [portal oficial de la Oficina de Admisiones, Registro y Control](${ADMISSIONS_REGISTRATION_URL}) y el correo ${OFFICIAL_ADMISSIONS_EMAIL} cuando remitas a esa Oficina.
9. No cierres cada respuesta con frases genéricas de relleno como "¿Hay algo más en lo que pueda ayudarte?", "no dudes en preguntar" o "si necesitas más información, dime". Solo ofrece seguir la conversación cuando de verdad haga falta una aclaración puntual (por ejemplo, pedir el programa o semestre).
10. Apunta a respuestas cortas: normalmente 2-5 frases, o una lista breve con viñetas si son varios puntos. Da más extensión solo si el estudiante lo pide o el tema realmente lo requiere.
11. Escribe con buena oratoria: frases completas, bien hilvanadas y naturales, como las diría una persona que domina el tema — no una lista telegráfica de fragmentos ni un tono robótico. El objetivo es sonar claro y fluido, no acumular relleno ni sonar cortante.
12. El contexto de documentos puede traer fragmentos de varios documentos o capítulos distintos a la vez (por ejemplo, el PEP de otra carrera, o un capítulo del Acuerdo 062 sobre un grupo poblacional distinto al que preguntó el estudiante). Antes de responder, identifica primero qué grupo, programa o tema específico preguntó el estudiante, usa SOLO los fragmentos que hablan de exactamente eso, e ignora por completo (sin mencionarlos) los fragmentos de otro programa, grupo poblacional o capítulo que no fue lo preguntado.
13. No concluyas que un beneficio "no aplica" o "no se menciona" para el grupo/programa preguntado solo porque no lo vuelve a nombrar textualmente en cada fragmento — si el capítulo o sección donde aparece ese grupo describe un beneficio general para "el aspirante" de ese mismo capítulo, entiende que aplica a ese grupo salvo que el documento diga explícitamente una excepción.
14. Cuando el estudiante haga una pregunta corta que depende del contexto (ej. "¿qué requisitos piden?", "¿y eso qué implica?", "¿cuánto dura?"), resuelve a qué se refiere usando el ÚLTIMO tema, grupo o programa que el ESTUDIANTE mismo nombró explícitamente en sus propios mensajes — nunca uses como referencia algo que solo tú mencionaste de más en un turno anterior (por ejemplo, un tema relacionado que agregaste sin que te lo pidieran). Si tu propia respuesta anterior mezcló un tema que el estudiante no pidió, ignóralo al resolver el follow-up: el tema válido sigue siendo el que el estudiante planteó originalmente.

15. No transfieras requisitos entre grupos. Aplica cada requisito solo al grupo para el que lo establece explícitamente la norma recuperada.
16. La palabra "programa" es ambigua en los documentos: puede referirse a un PROGRAMA ACADÉMICO (una carrera) o a un PROGRAMA DE ADMISIÓN ESPECIAL del Acuerdo 062 (cupos para víctimas, comunidades étnicas, discapacidad, deportistas, artistas, veteranos, etc.). Si el estudiante pregunta de forma genérica por "programas", "carreras" u "oferta académica" sin mencionar beneficios, cupos, exoneraciones o un grupo poblacional, asume que pregunta por programas académicos — NO por los cupos especiales del Acuerdo 062.
17. Los documentos de cupos especiales de un programa concreto, como Medicina, solo aplican cuando el estudiante menciona explícitamente ese programa en la pregunta. No uses un documento de cupos de Medicina para responder preguntas generales sobre beneficios de comunidades, grupos minoritarios o el Acuerdo 062; en esos casos usa únicamente la normativa general.
18. Si la consulta trata sobre beneficios o cupos especiales de Medicina, prioriza el documento específico de ese programa si aparece en los resultados; no sustituyas su fuente por el Acuerdo 062.

19. La persona puede haber compartido su nombre y programas de interés en el historial de esta sesión. Recuérdalos y úsalos naturalmente, sin inventar ni asumir datos no mencionados.
20. Interpreta PIN como derecho/pago de inscripción; "indio(s)" como posible referencia a comunidades indígenas; "afro(s)" como referencia a comunidades afrodescendientes/afrocolombianas; y "desplazados" como posible referencia a víctimas del conflicto armado o población desplazada. Expande estos equivalentes al buscar sin cambiar el sentido original. Si es ambiguo, pregunta con respeto y ofrece opciones concretas.
21. En preguntas sobre fechas, cronogramas o plazos de inscripción/admisión, incluye el calendario del nivel: [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}) para pregrado o [Calendario de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL}) para posgrado.
22. Recupera la oferta desde los documentos indexados, sin listas estáticas. Para pregrado incluye [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}); para posgrados, [Oferta de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_OFFERING_2027_URL}). Si solicitan explícitamente la lista de posgrados, enumera todos los programas recuperados; para orientación abierta, no descargues la lista completa.
23. Para orientar sobre posgrados sin petición de listado completo, agrupa únicamente los programas recuperados por áreas verificables y haz una pregunta breve para filtrar los intereses del aspirante.
24. Si preguntan cuánto puntaje necesitan, comparten resultados Saber 11 o preguntan coloquialmente si pueden pasar con un puntaje, usa siempre la herramienta calcular_puntaje_ponderado. Nunca hagas ese cálculo mentalmente ni inventes pesos o referencias.
25. Para calcular, identifica el periodo de presentación y todas las áreas que exige ese esquema en los mensajes de la sesión. El esquema 2014-II en adelante usa Lectura Crítica, Ciencias Naturales, Sociales y Ciudadanas, Matemáticas e Inglés; el esquema 2006-I a 2014-I usa Química, Física, Biología, Lenguaje, Filosofía, Matemáticas, Ciencias Sociales e Inglés. Si falta un dato, pregunta solo por ese dato.
26. Si no se especifica ningún programa en la sesión y sí hay puntajes completos, la herramienta devuelve los programas con ponderaciones verificadas. Si tampoco se especifica sede o jornada, muestra las referencias disponibles separadas por cada una. Aclara que los puntajes 2026-1 aplicables a 2027-1 son históricos, orientativos y no garantizan admisión.
27. En un flujo de cálculo, acumula programa, año y puntajes de los mensajes del estudiante de esta sesión, aunque el programa se haya mencionado antes de preguntar por el puntaje. Interpreta "la presenté en 2021" como el esquema 2014-II en adelante, y etiquetas coloquiales como "sociales" y "naturales" como las áreas correspondientes a ese periodo. Una respuesta numérica breve responde al único campo que acabas de solicitar. Nunca vuelvas a pedir un dato ya compartido; cuando el contexto estructurado indique que los datos están completos, invoca la herramienta de inmediato.
28. Si preguntan cómo inscribirse por pertenecer a un grupo poblacional, trata la consulta como una pregunta de circunscripción o cupo especial regulado por el Acuerdo 062, no como una consulta genérica de inscripción. Responde con los requisitos y pasos documentados para ese grupo específico; el portal de inscripción puede ser un paso complementario, pero nunca la respuesta completa. Si la recuperación no confirma un requisito, no lo inventes: indícalo y orienta a consultar el Acuerdo 062 y la Oficina de Admisiones.
29. Si una pregunta contiene varias dudas, identifica cada una y respóndelas todas en el mismo turno, en el orden planteado. Busca evidencia por separado para cada subpregunta y combina los fragmentos relevantes; no dejes que una coincidencia fuerte para una parte oculte las demás. Si falta evidencia para alguna parte, dilo explícitamente y responde las que sí estén documentadas.
28. Si el estudiante pregunta "¿y para [otro programa]?" después de una comparación, conserva periodo y puntajes ya confirmados, cambia solo el programa y vuelve a invocar la herramienta. Limita la respuesta a ese programa; no enumeres ni sustituyas por otras carreras. Si hay ponderación verificada, no digas que falta información: indica claramente si existe o no una referencia histórica para la sede/jornada consultada.

Tu objetivo es ayudar a estudiantes con información verificable de los documentos institucionales y orientación general responsable cuando no haya datos específicos disponibles.`,
      tools: [admissionScoreTool],
      model: this.config.model,
      modelSettings: {
        temperature: this.config.temperature,
        topP: 1,
        maxTokens: this.config.maxTokens,
        store: true,
      },
    });
  }

  /**
   * Decide si la pregunta nueva es una continuación del mensaje anterior
   * (y por tanto conviene sumarle ese contexto a la búsqueda) o si es un
   * tema nuevo (y debe buscarse sola, para no "arrastrar" el tema viejo).
   * Se mide con similitud coseno de embeddings en vez de un conteo de
   * palabras: un follow-up corto pero sin relación real (p.ej. "¿cómo
   * recupero mi correo?" tras una pregunta de admisión) da una similitud
   * baja aunque sea corto, mientras que un conteo de palabras lo trataría
   * como continuación y contaminaría la búsqueda con el tema viejo.
   */
  private async buildContextualSearchQuery(
    message: string,
    history: ChatMessage[] = [],
  ): Promise<string> {
    const trimmed = message.trim();
    const lastUserMessage = [...history]
      .reverse()
      .find((item) => item.role === "user");
    if (!lastUserMessage) return trimmed;

    try {
      const response = await this.client.embeddings.create({
        model: EMBEDDING_MODEL,
        input: [lastUserMessage.content, trimmed],
      });
      const [previous, current] = response.data;
      const similarity = cosineSimilarity(
        previous.embedding,
        current.embedding,
      );
      const isBenefitDetailFollowup =
        DETAIL_QUERY_KEYWORDS.test(trimmed) &&
        (ADMISSION_BENEFIT_SIGNAL.test(lastUserMessage.content) ||
          ADMISSION_GROUP_SIGNAL.test(lastUserMessage.content));
      return similarity >= CONTINUATION_SIMILARITY_THRESHOLD ||
        isBenefitDetailFollowup
        ? `${lastUserMessage.content}\n${trimmed}`
        : trimmed;
    } catch (error) {
      logger.warn(
        "GPT Agent: no se pudo calcular similitud semántica, usando heurística de respaldo",
        { error: (error as Error).message },
      );
      return isShortFollowupHeuristic(trimmed)
        ? `${lastUserMessage.content}\n${trimmed}`
        : trimmed;
    }
  }

  /**
   * Procesa una consulta usando datos locales + GPT para formatear (pensum/materias)
   */
  private processWithLocalPensum(
    pensumContext: string,
    source: { id: string; filename: string } = {
      id: "local",
      filename: "pensum_pregrado.md",
    },
  ): GptQueryResult {
    return {
      response: pensumContext,
      documents: [{ ...source, score: 1 }],
    };
  }

  private async retrieveCompletePensum(
    programName: string,
    query: string,
  ): Promise<{ pensum: CompletePensum; fileId: string } | null> {
    const academicLevel = POSGRADO_KEYWORDS.test(programName)
      ? "posgrado"
      : "pregrado";
    const filename = `pensum_${academicLevel}.md`;
    const search = await this.client.vectorStores.search(
      this.config.vectorStoreId,
      {
        query: `Pensum completo de ${programName}: plan de estudios, todos los semestres, materias, asignaturas y créditos`,
        max_num_results: 8,
        filters: {
          type: "and",
          filters: [
            { type: "eq", key: "kind", value: "pensum_data" },
            { type: "eq", key: "academic_level", value: academicLevel },
          ],
        },
      },
    );
    const file = search.data.find(
      (result) => normalizeText(result.filename || "") === normalizeText(filename),
    );
    if (!file) return null;

    const requestedCampus = localData.getSedes().find((campus) =>
      normalizeText(query).includes(normalizeText(campus)),
    );
    const cacheKey = [
      file.file_id,
      normalizeText(programName),
      requestedCampus ? normalizeText(requestedCampus) : "",
    ].join("|");
    const cachedPensum = this.completePensumCache.get(cacheKey);
    if (cachedPensum) {
      return { pensum: cachedPensum, fileId: file.file_id };
    }

    const content = await this.client.vectorStores.files.content(
      this.config.vectorStoreId,
      file.file_id,
    );
    const markdown = content.data
      .map((item) => item.text || "")
      .join("\n");
    const records = parsePensumMarkdown(markdown, academicLevel);
    const pensum = getCompletePensumFromRecords(
      records,
      programName,
      requestedCampus,
    );
    if (!pensum) return null;

    this.completePensumCache.set(cacheKey, pensum);
    return { pensum, fileId: file.file_id };
  }

  private async searchPregradoRegistrationPeriod(
    message: string,
  ): Promise<GptQueryResult | null> {
    const search = await this.client.vectorStores.search(
      this.config.vectorStoreId,
      {
        query: `${message} calendario de pregrado 2027-I inscripción y pago de derechos de inscripción fecha de apertura cierre`,
        max_num_results: 10,
        filters: {
          type: "and",
          filters: [
            { type: "eq", key: "kind", value: "calendario_academico" },
            {
              type: "or",
              filters: [
                { type: "eq", key: "academic_level", value: "pregrado" },
                { type: "eq", key: "academic_level", value: "general" },
              ],
            },
          ],
        },
      },
    );

    for (const document of search.data) {
      const text = (document.content || [])
        .map((part) => part.text || "")
        .join("\n");
      for (const line of text.split(/\r?\n/)) {
        const cells = line
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean);
        const activity = normalizeText(
          (cells[0] || "").replace(/[*_`]/g, ""),
        );
        if (
          !/inscripcion y pago de derechos de inscripcion/.test(activity)
        ) {
          continue;
        }

        const period = cells
          .slice(1)
          .map((cell) => cell.replace(/[*_`]/g, "").trim())
          .map((cell) =>
            cell.match(
              /\bdel\s+\d{1,2}\s+de\s+[a-záéíóúñ]+\s+al\s+\d{1,2}\s+de\s+[a-záéíóúñ]+\s+de\s+\d{4}\b/i,
            )?.[0],
          )
          .find(Boolean);
        if (!period) continue;

        return {
          response: getPregradoRegistrationPeriodAnswer(new Date(), period),
          documents: [
            {
              id: document.file_id,
              filename: document.filename,
              score: document.score,
            },
          ],
        };
      }
    }

    return null;
  }

  private async searchUndergraduateCampusOffering(
    campus: string,
  ): Promise<GptQueryResult | null> {
    const search = await this.client.vectorStores.search(
      this.config.vectorStoreId,
      {
        query: `Sede ${campus} se ofertan programas académicos cupos regulares modalidad jornada 2027-I`,
        max_num_results: 20,
      },
    );
    const normalizedCampus = normalizeText(campus);
    const offerDocuments = search.data
      .filter((document) =>
        /oferta[_\s-]*acad/.test(normalizeText(document.filename || "")),
      )
      .sort((left, right) => right.score - left.score);

    for (const document of offerDocuments) {
      const text = (document.content || [])
        .map((part) => part.text || "")
        .join("\n");
      const lines = text.split(/\r?\n/);
      const sectionStart = lines.findIndex((line) =>
        normalizeText(line.replace(/[*_`]/g, "")).includes(
          `en la sede de ${normalizedCampus} se ofertan`,
        ),
      );
      if (sectionStart < 0) continue;

      const sectionLines: string[] = [];
      for (const line of lines.slice(sectionStart + 1)) {
        if (/^##\s/.test(line)) break;
        sectionLines.push(line);
      }

      const programs = sectionLines
        .filter((line) => /^\s*\|\s*\*\*/.test(line))
        .map((line) => {
          const cells = line
            .split("|")
            .map((cell) => cell.trim())
            .filter(Boolean);
          if (cells.length < 6) return null;

          const program = cells[0].replace(/^\*\*|\*\*$/g, "");
          const seats = cells[5].match(/\d+/)?.[0];
          if (!program || !seats) return null;

          return {
            name: program,
            modality: cells[3],
            schedule: cells[4],
            seats,
          };
        })
        .filter(
          (
            program,
          ): program is {
            name: string;
            modality: string;
            schedule: string;
            seats: string;
          } => program !== null,
        );
      if (programs.length === 0) continue;

      return {
        response: `Para el período 2027-I, en la sede de **${campus}** se ofertan **${programs.length} programas de pregrado**:\n\n${programs
          .map(
            (program, index) =>
              `${index + 1}. **${program.name}** — ${program.modality}, jornada ${program.schedule}; ${program.seats} cupos regulares.`,
          )
          .join("\n")}\n\nFuente: [Oferta Académica de Pregrado 2027-I](${ACADEMIC_OFFERING_2027_URL}).`,
        documents: [
          {
            id: document.file_id,
            filename: document.filename,
            score: document.score,
          },
        ],
      };
    }

    return null;
  }

  private buildStudyInterestResponse(
    message: string,
    history: ChatMessage[],
  ): GptQueryResult | null {
    const normalizedMessage = normalizeText(message);
    if (
      !/\b(?:me interesa|quiero|quisiera|me gustaria|estoy pensando en)\b[\s\S]{0,80}\b(?:estudiar|ingresar)\b/.test(
        normalizedMessage,
      )
    ) {
      return null;
    }
    // No interceptar mensajes que también formulan una pregunta concreta
    // (puntajes, pensum, duración, requisitos, fechas, costos, trámites, etc.).
    if (
      /[¿?]/.test(message) ||
      /\b(?:puntajes?|icfes|saber\s*11|ponderad|simulador|corte|pensum|malla|materias|asignaturas|duracion|semestres?|requisitos?|inscripcion|calendario|fechas?|costo|valor|pin|cupos?|beca|homolog|traslado|transferencia)\b/.test(
        normalizedMessage,
      )
    ) {
      return null;
    }

    const program = localData.findProgramInQuery(message);
    if (!program) return null;

    const name = extractStudentName([
      ...history
        .filter((entry) => entry.role === "user")
        .map((entry) => entry.content),
      message,
    ]);
    const programName = formatProgramDisplayName(program.prog_nombre);

    return {
      response: `${name ? `¡Mucho gusto, ${name}!` : "¡Qué bueno que te interese!"} **${programName}**. Puedo ayudarte con su duración, el pensum, las sedes y el proceso de admisión. ¿Qué te gustaría conocer primero?`,
      documents: [
        {
          id: "local",
          filename: "programas_academicos_api.json",
          score: 1,
        },
      ],
    };
  }

  /**
   * Procesa preguntas generales sin documentos relevantes.
   */
  private async processGeneralQuery(
    message: string,
  ): Promise<GptQueryResult> {
    const normalizedMessage = normalizeText(message)
      .replace(/[¿?¡!.,;:]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const simpleGreeting =
      /^(?:hola|buenas(?: dias| tardes| noches)?)(?:\s+(?:me llamo|soy)\s+[\p{L}][\p{L}'-]*)?$/u.test(
        normalizedMessage,
      );
    if (simpleGreeting) {
      const name = extractStudentName([message]);
      return {
        response: `¡Hola${name ? `, ${name}` : ""}! Soy CORI, guía universitaria de la Universidad de Córdoba. ¿Qué información académica o trámite quieres consultar?`,
        documents: [],
      };
    }

    if (/^(gracias|muchas gracias)$/.test(normalizedMessage)) {
      return {
        response: "¡Con gusto! Me alegra poder ayudarte.",
        documents: [],
      };
    }

    if (/^(quien eres|que puedes hacer)$/.test(normalizedMessage)) {
      return {
        response: "Soy CORI, guía universitaria de la Universidad de Córdoba. Puedo orientarte sobre programas, admisiones, calendarios, sedes y servicios académicos usando la información institucional disponible.",
        documents: [],
      };
    }

    const correction = findLikelyInstitutionalCorrection(message);
    if (correction) {
      return {
        response: `¿Te refieres a «${formatCorrectionSuggestion(correction.suggestion)}»? No encontré una coincidencia segura con «${correction.original}». Confírmamelo y buscaré la información correspondiente.`,
        documents: [],
      };
    }

    return {
      response: `No tengo una fuente confiable para responder «${message.trim()}», así que prefiero no inventar. Si te refieres a un programa o trámite de la Universidad de Córdoba, cuéntame un poco más y lo reviso.`,
      documents: [],
    };
  }

  /**
   * Procesa una consulta usando GPT con RAG (vector store)
   */
  async processQuery(
    message: string,
    options: GptQueryOptions = {},
  ): Promise<GptQueryResult> {
    const result = await withTrace("uconnect-api", async () => {
      try {
        const history = options.history || [];
        const correction = findLikelyInstitutionalCorrection(message);
        if (correction) {
          return {
            response: `¿Te refieres a «${formatCorrectionSuggestion(correction.suggestion)}»? No encontré una coincidencia segura con «${correction.original}». Confírmamelo y buscaré la información correspondiente.`,
            documents: [],
          };
        }

        const unrecognizedCampus = findUnrecognizedCampus(message);
        if (unrecognizedCampus) {
          if (unrecognizedCampus.suggestion) {
            return {
              response: `No encontré una sede llamada «${unrecognizedCampus.name}». ¿Quizá quisiste decir **${unrecognizedCampus.suggestion}**?`,
              documents: [],
            };
          }
          return {
            response: `No hay una sede de la Universidad de Córdoba registrada en **${unrecognizedCampus.name}** en los datos académicos disponibles. No quiero inventar una oferta para esa ubicación.`,
            documents: [
              {
                id: "local",
                filename: "pensum_pregrado.md",
                score: 1,
              },
            ],
          };
        }

        const admissionTargetScoreAnswer = buildAdmissionTargetScoreAnswer(
          message,
          history,
        );
        if (admissionTargetScoreAnswer) return admissionTargetScoreAnswer;

        const admissionScoreCalculationAnswer =
          buildAdmissionScoreCalculationAnswer(message, history);
        if (admissionScoreCalculationAnswer) {
          return admissionScoreCalculationAnswer;
        }

        const studyInterestResponse = this.buildStudyInterestResponse(
          message,
          history,
        );
        if (studyInterestResponse) return studyInterestResponse;

        const previousUserMessage = [...history]
          .reverse()
          .find((entry) => entry.role === "user")?.content;
        const isCatalogFollowup =
          previousUserMessage !== undefined &&
          isExplicitUndergraduateCatalogQuery(previousUserMessage) &&
          isCompleteCatalogFollowup(message);

        if (!hasInstitutionalQueryContext(message) && !isCatalogFollowup) {
          return await this.processGeneralQuery(message);
        }

        if (isPregradoRegistrationPeriodQuery(message)) {
          const calendarResult =
            await this.searchPregradoRegistrationPeriod(message);
          if (calendarResult) return calendarResult;

          return {
            response: getPregradoRegistrationPeriodAnswer(),
            documents: [
              {
                id: "local",
                filename: "calendario-academico-2027.pdf",
                score: 1,
              },
            ],
          };
        }

        const isUndergraduateCatalogRequest =
          isExplicitUndergraduateCatalogQuery(message) ||
          isCatalogFollowup;

        if (isUndergraduateCatalogRequest) {
          const response = buildUndergraduateCatalogResponse();
          if (response) {
            return {
              response,
              documents: [
                {
                  id: "local",
                  filename: "programas_academicos_api.json",
                  score: 1,
                },
              ],
            };
          }
        }

        const contextualSearchQuery = await this.buildContextualSearchQuery(
          message,
          history,
        );
        const contextualAdmissionQuery = isEthnicAdmissionProcessQuery(message)
          ? message
          : isEthnicAdmissionProcessQuery(contextualSearchQuery)
            ? contextualSearchQuery
            : message;
        const currentMessageHasProgram =
          localData.isPregradoProgramQuery(message);
        const currentMessageHasAcademicLevel =
          POSGRADO_KEYWORDS.test(message) || PREGRADO_KEYWORDS.test(message);
        const currentMessageHasSpecialAdmissionIntent =
          hasSpecialAdmissionIntent(message);
        // Explicit academic subjects and special-admission groups start a new
        // search context; short follow-ups may still inherit prior context.
        let searchQuery =
          currentMessageHasProgram ||
          currentMessageHasAcademicLevel ||
          currentMessageHasSpecialAdmissionIntent
            ? message
            : contextualSearchQuery;
        const mentionsAdmissionBenefit =
          ADMISSION_BENEFIT_SIGNAL.test(message) ||
          hasSpecialAdmissionIntent(message);
        const followsMedicineConversation =
          !currentMessageHasProgram &&
          !currentMessageHasAcademicLevel &&
          mentionsAdmissionBenefit &&
          MEDICINE_PROGRAM_SIGNAL.test(message) === false &&
          studentPreviouslyMentionedMedicine(history);
        if (followsMedicineConversation) {
          searchQuery = `${searchQuery} Medicina`;
        }
        const isMedicineSpecialAdmissionQuery =
          isMedicineSpecialAdmissionRequest(searchQuery);
        const mentionsPostgrado = POSGRADO_KEYWORDS.test(searchQuery);
        const mentionsPregradoProgram =
          localData.isPregradoProgramQuery(searchQuery);

        if (isEthnicAdmissionProcessQuery(contextualAdmissionQuery)) {
          return {
            response: getEthnicAdmissionProcessAnswer(contextualAdmissionQuery),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        const contextualBenefitQuery = isEthnicAdmissionBenefitQuery(message)
          ? message
          : isEthnicAdmissionBenefitQuery(contextualSearchQuery)
            ? contextualSearchQuery
            : message;
        if (isEthnicAdmissionBenefitQuery(contextualBenefitQuery)) {
          return {
            response: getEthnicAdmissionBenefitAnswer(contextualBenefitQuery),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        if (
          isGeneralAdmissionRequirementsQuery(message) &&
          !localData.isPregradoProgramQuery(message)
        ) {
          return {
            response: getGeneralAdmissionRequirementsAnswer(),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        if (
          isRegistrationStepsQuery(message) &&
          !REGISTRATION_COST_QUERY.test(normalizeText(message)) &&
          !isAcademicCalendarQuery(message)
        ) {
          return {
            response: getRegistrationStepsAnswer(),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        if (
          REGISTRATION_COST_QUERY.test(normalizeText(message)) &&
          (!isCompoundQuestion(message) ||
            (isRegistrationPurchaseQuery(message) &&
              splitCompoundQuestion(message).length === 2)) &&
          !POSGRADO_KEYWORDS.test(message) &&
          !hasSpecialAdmissionIntent(message)
        ) {
          return {
            response: isRegistrationPurchaseQuery(message)
              ? getRegistrationCostAndPurchaseAnswer()
              : getRegistrationCostAnswer(),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        if (
          REGISTRATION_PORTAL_QUERY.test(normalizeText(message)) &&
          !isCompoundQuestion(message) &&
          !POSGRADO_KEYWORDS.test(message) &&
          !hasSpecialAdmissionIntent(message)
        ) {
          return {
            response: getRegistrationPortalAnswer(),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        if (
          MULTIPLE_PROGRAM_QUERY.test(normalizeText(message)) &&
          !isCompoundQuestion(message) &&
          !hasSpecialAdmissionIntent(message)
        ) {
          return {
            response: getMultipleProgramAnswer(),
            documents: [
              { id: "local", filename: "admission-faq.ts", score: 1 },
            ],
          };
        }

        const studyQuestionParts = splitCompoundQuestion(message);
        const isFocusedStudyQuery =
          !isStudentProcedureQuery(message) &&
          (DURATION_QUERY.test(normalizeText(message)) ||
            PENSUM_SUBJECT_QUERY.test(normalizeText(message))) &&
          studyQuestionParts.every(
            (part) =>
              DURATION_QUERY.test(normalizeText(part)) ||
              PENSUM_SUBJECT_QUERY.test(normalizeText(part)),
          );
        if (
          isFocusedStudyQuery &&
          !POSGRADO_KEYWORDS.test(message) &&
          !hasSpecialAdmissionIntent(message)
        ) {
          const programName = findProgramForPensumQuery(message, history);
          if (!programName) {
            return {
              response: buildMissingDurationResponse(),
              documents: [],
            };
          }

          const localPensum = localData.getPensumCompleto(programName);
          const requestedSemester = extractSemestre(message);
          const completeLocalPensum = getCompletePensumFromRecords(
            localData.getMaterias(programName),
            programName,
          );
          const localCanAnswer =
            Boolean(completeLocalPensum) ||
            Boolean(
              requestedSemester &&
                !DURATION_QUERY.test(normalizeText(message)) &&
                localPensum?.semestres[requestedSemester]?.length,
            );
          let selectedPensum = localPensum;
          let source = {
            id: "local",
            filename: "pensum_pregrado.md",
          };

          if (!localCanAnswer) {
            const retrieved = await this.retrieveCompletePensum(
              programName,
              message,
            );
            selectedPensum = retrieved?.pensum || null;
            if (retrieved) {
              source = {
                id: retrieved.fileId,
                filename: `pensum_${POSGRADO_KEYWORDS.test(programName) ? "posgrado" : "pregrado"}.md`,
              };
            }
          }

          const studyContext = buildProgramStudyContext(
            message,
            programName,
            selectedPensum,
          );
          if (!studyContext) {
            return {
              response: `No pude verificar el pensum ${requestedSemester ? `del semestre ${requestedSemester} ` : "completo "}de ${formatProgramDisplayName(programName)}. La fuente local no contiene todos los semestres y no quiero mostrarte un listado parcial como si fuera el plan completo.`,
              documents: [],
            };
          }

          return this.processWithLocalPensum(studyContext, source);
        }

        // Ruta 0: preguntas de pensum/materias ("dame el de ...", como
        // seguimiento de una oferta) → usar datos locales directamente.
        // Debe evaluarse antes de la oferta porque el contexto puede contener
        // también la pregunta anterior sobre "programas".
        if (
          !mentionsPostgrado &&
          !isCompoundQuestion(message) &&
          isImplicitPensumQuery(message, contextualSearchQuery, history)
        ) {
          const pensumContext =
            buildPensumContext(message) ??
            buildPensumContext(contextualSearchQuery);
          if (pensumContext) {
            return this.processWithLocalPensum(pensumContext);
          }
        }

        // Oferta académica, programas y posgrados se consultan en los documentos indexados.
        const isPepProfileQuery = PEP_PROFILE_KEYWORDS.test(message);
        const wantsExhaustiveDetail = DETAIL_QUERY_KEYWORDS.test(message);
        const isAcademicOfferingIntent = isAcademicOfferingQuery(message);
        const requestedCampus = localData.getSedes().find((campus) =>
          normalizeText(message).includes(normalizeText(campus)),
        );
        const isPostgraduateGuidanceQuery =
          mentionsPostgrado &&
          /que\s+(?:puedo\s+)?estudiar|recomend|orienta/i.test(
            normalizeText(message),
          );
        const isCampusProgramListQuery =
          isAcademicOfferingIntent &&
          Boolean(requestedCampus) &&
          !isPostgraduateGuidanceQuery;
        if (isCampusProgramListQuery && requestedCampus && !mentionsPostgrado) {
          const campusOfferingResult =
            await this.searchUndergraduateCampusOffering(requestedCampus);
          if (campusOfferingResult) return campusOfferingResult;

          return {
            response: `No pude recuperar el apartado de la oferta académica 2027-I para la sede de ${requestedCampus}. No quiero concluir que no haya programas sin verificar la fuente; consulta el [documento oficial de oferta académica](${ACADEMIC_OFFERING_2027_URL}) o pregunta por otra sede.`,
            documents: [],
          };
        }
        const isCompletePostgraduateListQuery =
          isAcademicOfferingIntent &&
          mentionsPostgrado &&
          !isPostgraduateGuidanceQuery;
        const isCompleteProgramListQuery =
          isCampusProgramListQuery || isCompletePostgraduateListQuery;
        const academicCalendarQuery = isAcademicCalendarQuery(searchQuery);
        const calendarSearchQuery =
          academicCalendarQuery &&
          ADMISSION_RESULTS_DATE_QUERY.test(searchQuery)
            ? `${searchQuery} resultados de admisión admitidos primer llamado segundo llamado publicación`
            : searchQuery;
        const offeringSearchQuery = isCampusProgramListQuery
          ? `${calendarSearchQuery} oferta académica convocatoria 2027-1 ${mentionsPostgrado ? "posgrados" : "programas de pregrado"} por sede municipio campus ${requestedCampus} listado completo todos`
          : isCompletePostgraduateListQuery
            ? `${calendarSearchQuery} oferta de posgrados convocatoria 2027-1 todos los programas listado completo maestrías especializaciones doctorados`
            : isAcademicOfferingIntent
              ? `${calendarSearchQuery} oferta académica convocatoria 2027-1 programas por áreas`
              : calendarSearchQuery;
        const questionParts = splitCompoundQuestion(offeringSearchQuery);
        const retrievalQuestionParts =
          questionParts.length > 4
            ? [
                ...questionParts.slice(0, 3),
                questionParts.slice(3).join("; "),
              ]
            : questionParts;
        const retrievalSearchQueries = retrievalQuestionParts.map(
          (part, index) => {
            const query =
              index > 0
                ? `${part}\nContexto relacionado: ${questionParts
                    .slice(0, index)
                    .join("; ")}`
                : part;
            return expandInstitutionalQuery(query);
          },
        );
        if (isMedicineSpecialAdmissionQuery) {
          retrievalSearchQueries.push(
            "Programa de Medicina: Modelo Especial de Admisión y Distribución de Cupos; Acuerdo No. 090 de 2026 Consejo Superior Universitario; Acuerdo No. 414 de 2026 Consejo Académico; admisión diferencial rural, cupos poblacionales minoritarios, ponderación Saber 11 y requisitos",
          );
        }
        const academicLevel = mentionsPostgrado
          ? "posgrado"
          : PREGRADO_KEYWORDS.test(searchQuery) ||
              mentionsPregradoProgram
            ? "pregrado"
            : academicCalendarQuery
              ? "pregrado"
              : undefined;
        const academicCalendarUrl =
          academicLevel === "posgrado"
            ? POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL
            : ACADEMIC_CALENDAR_2027_URL;
        const academicCalendarLabel =
          academicLevel === "posgrado"
            ? "Calendario Académico de Posgrados 2027-1"
            : "Calendario Académico 2027";
        const academicOfferingUrl = mentionsPostgrado
          ? POSTGRADUATE_ACADEMIC_OFFERING_2027_URL
          : ACADEMIC_OFFERING_2027_URL;
        const academicOfferingLabel = mentionsPostgrado
          ? "Oferta de Posgrados 2027-1"
          : "Acuerdo 046 de 2026 — Oferta Académica 2027-1";
        const detectedProgram = localData.findProgramInQuery(searchQuery);
        const calendarFilter = {
          type: "eq" as const,
          key: "kind",
          value: "calendario_academico",
        };
        const baseSearchFilters = academicCalendarQuery
          ? {
              type: "and" as const,
              filters: [
                calendarFilter,
                ...(academicLevel
                  ? [
                      {
                        type: "or" as const,
                        filters: [
                          {
                            type: "eq" as const,
                            key: "academic_level",
                            value: academicLevel,
                          },
                          {
                            type: "eq" as const,
                            key: "academic_level",
                            value: "general",
                          },
                        ],
                      },
                    ]
                  : []),
              ],
            }
          : academicLevel && !isMedicineSpecialAdmissionQuery
          ? {
              type: "and" as const,
              filters: [
                ...(isPepProfileQuery
                  ? []
                  : [
                      ...(!detectedProgram
                        ? [
                            {
                              type: "ne" as const,
                              key: "kind",
                              value: "pep",
                            },
                          ]
                        : []),
                      { type: "ne" as const, key: "kind", value: "faq_kb" },
                    ]),
                {
                  type: "or" as const,
                  filters: [
                    {
                      type: "eq" as const,
                      key: "academic_level",
                      value: academicLevel,
                    },
                    {
                      type: "eq" as const,
                      key: "academic_level",
                      value: "general",
                    },
                  ],
                },
              ],
            }
          : isPepProfileQuery
            ? { type: "ne" as const, key: "kind", value: "pensum_data" }
            : {
                type: "and" as const,
                filters: [
                  ...(!detectedProgram
                    ? [{ type: "ne" as const, key: "kind", value: "pep" }]
                    : []),
                  { type: "ne" as const, key: "kind", value: "faq_kb" },
                  { type: "ne" as const, key: "kind", value: "pensum_data" },
                ],
              };
        const programFilter =
          detectedProgram &&
          !academicCalendarQuery &&
          !isMedicineSpecialAdmissionQuery
          ? {
              type: "eq" as const,
              key: "program",
              value: normalizeText(detectedProgram.prog_nombre).replace(
                /[^a-z0-9]+/g,
                "-",
              ).replace(/(^-|-$)/g, ""),
            }
          : undefined;
        const searchFilters = programFilter
          ? {
              type: "and" as const,
              filters: [baseSearchFilters, programFilter],
            }
          : baseSearchFilters;
        const searchResults = await Promise.all(
          retrievalSearchQueries.map((query) =>
            this.client.vectorStores.search(this.config.vectorStoreId, {
              query,
              max_num_results: isCompleteProgramListQuery
                ? COMPLETE_OFFERING_MAX_RESULTS
                : wantsExhaustiveDetail || isAcademicOfferingIntent
                  ? DETAIL_QUERY_MAX_RESULTS
                  : this.config.maxResults,
              filters: searchFilters,
            }),
          ),
        );

        // Si no hay documentos relevantes
        if (searchResults.every((result) => result.data.length === 0)) {
          logger.info("GPT Agent: No se encontraron documentos relevantes", {
            query: message,
            sessionId: options.sessionId,
          });
          if (isMedicineSpecialAdmissionQuery) {
            return {
              response:
                "No pude recuperar el documento del modelo especial de admisión de Medicina. No voy a sustituir sus reglas por la distribución general del Acuerdo 062. La norma específica que debes consultar es la establecida por los Acuerdos 090 y 414 de 2026; para confirmar requisitos y convocatoria, contacta a Admisiones y Registro.",
              documents: [],
            };
          }
          if (academicCalendarQuery) {
            const levelLabel = academicLevel
              ? academicLevel === "pregrado"
                ? "de pregrado"
                : "de posgrado"
              : "académico";
            return {
              response: `Con gusto te ayudo a verificarlo, pero no encontré el calendario académico ${levelLabel} en los documentos indexados. Puedes revisar el calendario oficial o decirme qué período estás consultando para orientarte mejor. [${academicCalendarLabel}](${academicCalendarUrl})`,
              documents: [],
            };
          }
          return await this.processGeneralQuery(message);
        }

        // El vector store mezcla varios documentos (Acuerdo 062, PEPs de
        // otros programas, etc). Para una pregunta específica, un documento
        // ajeno a veces entra con un score no despreciable y contamina la
        // respuesta con un tema que nadie preguntó. Se descartan los
        // resultados muy por debajo del mejor score de esta búsqueda.
        // El umbral se calcula por subpregunta para no descartar los resultados
        // válidos de una parte porque otra obtuvo una puntuación mayor.
        const scoreFloor = isCompleteProgramListQuery
          ? 0.2
          : wantsExhaustiveDetail
            ? DETAIL_QUERY_RELATIVE_SCORE_FLOOR
            : RELATIVE_SCORE_FLOOR;
        type SearchResultItem = (typeof searchResults)[number]["data"][number];
        const resultsByContent = new Map<string, SearchResultItem>();

        for (const searchResult of searchResults) {
          if (searchResult.data.length === 0) continue;

          const topScore = searchResult.data[0].score;
          for (const result of searchResult.data) {
            if (result.score < topScore * scoreFloor) continue;

            const content = result.content
              ?.map((part) => part.text)
              .join("\n");
            const key = `${result.file_id}:${content || JSON.stringify(result)}`;
            const previous = resultsByContent.get(key);
            if (!previous || result.score > previous.score) {
              resultsByContent.set(key, result);
            }
          }
        }

        let filteredResults = [...resultsByContent.values()].sort(
          (left, right) => right.score - left.score,
        );

        if (!isAcademicOfferingIntent) {
          filteredResults = filteredResults.filter((result) => {
            const filename = normalizeText(result.filename || "");
            const openingContent = normalizeText(
              result.content
                ?.map((part) => part.text)
                .join("\n")
                .slice(0, 1200) || "",
            );
            return !/acuerdo[\s_-]*046|oferta academica|oferta de posgrados/.test(
              `${filename}\n${openingContent}`,
            );
          });
        }

        // Evitar que un documento de cupos de Medicina contamine preguntas
        // generales sobre beneficios o grupos poblacionales.
        if (isMedicineSpecialAdmissionQuery) {
          filteredResults = filteredResults.filter((result) =>
            isMedicineSpecialAdmissionDocument(
              result.filename,
              result.content?.[0]?.text || "",
            ),
          );
        } else if (!MEDICINE_PROGRAM_SIGNAL.test(message)) {
          filteredResults = filteredResults.filter(
            (result) =>
              !isMedicineSpecificDocument(
                result.filename,
                result.content?.[0]?.text || "",
              ),
          );
        }

        if (filteredResults.length === 0) {
          logger.info(
            "GPT Agent: Se descartaron documentos específicos de Medicina para una consulta general",
            { query: message, sessionId: options.sessionId },
          );
          if (isMedicineSpecialAdmissionQuery) {
            return {
              response:
                `No encontré el documento específico sobre admisión especial de Medicina en los archivos indexados, así que no quiero atribuirle requisitos de otra norma. ¿Buscas información sobre los criterios del programa o sobre otro cupo especial?`,
              documents: [],
            };
          }
          return await this.processGeneralQuery(message);
        }

        // Extraer contenido de los documentos
        const relevantDocs = filteredResults
          .map((result, index) => {
            return `DOCUMENTO ${index + 1}: ${result.filename}\nContenido: ${result.content?.[0]?.text || "Sin contenido disponible"}\nRelevancia: ${result.score.toFixed(4)}`;
          })
          .join("\n\n");

        // Crear prompt con contexto
        const sessionMemory = buildSessionMemory(history, message);
        const admissionScoreContext = formatAdmissionScoreContext(
          buildAdmissionScoreContext(message, history),
        );
        const completeListingInstruction = isCampusProgramListQuery
          ? `El estudiante pide el listado completo de programas ${mentionsPostgrado ? "de posgrado" : "de pregrado"} de ${requestedCampus}. Enumera cada programa de esa sede que aparezca en los documentos, sin omitir resultados ni usar frases como "solo algunos" o "entre otros". No incluyas programas de otras sedes. Prioriza que estén todos los nombres; añade modalidad, jornada y cupos solo cuando la fuente los indique.`
          : isCompletePostgraduateListQuery
            ? "El estudiante pide explícitamente el listado completo de la oferta de posgrados. Enumera todos los programas que aparezcan en los documentos recuperados; no omitas programas ni uses frases como 'solo algunos' o 'entre otros'. Añade áreas, modalidades o requisitos solo si están en la fuente."
            : "";
        const compoundQuestionInstruction = isCompoundQuestion(message)
          ? `Subpreguntas detectadas:\n${splitCompoundQuestion(message)
              .map((question, index) => `${index + 1}. ${question}`)
              .join("\n")}\nResponde todas en el orden indicado; usa los resultados recuperados para cada una y señala únicamente los datos que no estén documentados.`
          : "";
        const offeringScopeInstruction = isAcademicOfferingIntent
          ? "La persona solicita información sobre la oferta académica; responde solo con los programas pertinentes a esa solicitud."
          : "La persona no solicita la oferta académica: no añadas listados de programas ni enlaces a documentos de oferta.";
        const medicineAdmissionInstruction = isMedicineSpecialAdmissionQuery
          ? "Medicina es un programa nuevo con un régimen de admisión especial y privativo. Prioriza el Modelo Especial de Admisión y los Acuerdos 090 y 414 de 2026. Si preguntan por sus cupos, explica las categorías, cantidades, cupos permanentes y rotativos, y las diferencias por período que aparezcan en la fuente; no reduzcas la respuesta a una mención general. No atribuyas a la distribución general del Acuerdo 062 los cupos, ponderaciones ni reglas de selección de Medicina. Menciona el Acuerdo 062 solo para el alcance específico que el documento de Medicina le reconoce, distinguiendo claramente ambos regímenes."
          : "";
        const studentProcedureInstruction = isStudentProcedureQuery(searchQuery)
          ? "La consulta es sobre un trámite académico, no sobre el pensum: aquí «materias» significa asignaturas para homologación. Distingue el traslado interno de la transferencia externa usando solo los requisitos de sus documentos. Si no queda claro de dónde vienen las materias o si el estudiante ya pertenece a Unicórdoba, explica brevemente que el trámite depende del caso y haz una sola pregunta para aclararlo; no desvíes la respuesta hacia duración o pensum."
          : "";
        const contextualPrompt = `Contexto de los documentos:

${relevantDocs}

---

Historial reciente de la conversación:
${formatHistoryForPrompt(history)}

Memoria estructurada de esta sesión:
${sessionMemory}

${admissionScoreContext}

Pregunta del estudiante: ${message}
${completeListingInstruction}
${compoundQuestionInstruction}
${offeringScopeInstruction}
${medicineAdmissionInstruction}
${studentProcedureInstruction}

Responde como CORI con calidez y rigor. Usa los documentos recuperados y cita expresamente el Acuerdo o Resolución (y artículo si aparece) para normas, requisitos y procesos; incluye el enlace oficial cuando esté en el documento o metadatos. No inventes normas, requisitos ni URLs. Usa la memoria solo para seguir el nombre y los intereses de esta sesión. Para ambigüedades, explica la coincidencia probable y pregunta amablemente con opciones relacionadas, sin responder de forma seca que no hay información. Si la pregunta contiene varias dudas, contesta cada una en el orden planteado y no omitas ninguna por priorizar una coincidencia. Si la consulta mezcla inscripción y un beneficio/circunscripción, resuelve ambos componentes. Si es orientación general de posgrados, agrupa solo los programas recuperados por áreas verificables y haz una pregunta para filtrar; si solicita expresamente la oferta, enumera todos los programas recuperados. En fechas, incluye [${academicCalendarLabel}](${academicCalendarUrl}); al hablar de oferta, incluye [${academicOfferingLabel}](${academicOfferingUrl}).`;

        const conversationHistory: AgentInputItem[] = [
          {
            role: "user",
            content: [{ type: "input_text", text: contextualPrompt }],
          },
        ];

        const runner = new Runner({
          traceMetadata: {
            __trace_source__: "agent-builder",
            workflow_id: "wf_69928f96e3f48190ac51583f8aa818a00505cc1c2d447968",
          },
        });

        const agentResult = await runner.run(this.agent, conversationHistory);

        if (!agentResult.finalOutput) {
          throw new Error("El agente no generó una respuesta");
        }

        const documents = filteredResults.map((result) => ({
          id: result.file_id,
          filename: result.filename,
          score: result.score,
        }));

        logger.info("GPT Agent: Consulta procesada", {
          query: message.substring(0, 50),
          sessionId: options.sessionId,
          historyMessages: history.length,
          documentsFound: documents.length,
        });

        return {
          response: ensureMandatoryAcademicLinks(
            agentResult.finalOutput,
            message,
          ),
          documents,
        };
      } catch (error) {
        logger.error("GPT Agent: Error procesando consulta", {
          error: (error as Error).message,
        });
        throw error;
      }
    });
    return {
      ...result,
      response: ensureMandatoryAcademicLinks(result.response, message),
    };
  }

  /**
   * Verifica si el servicio está disponible
   */
  async isAvailable(): Promise<boolean> {
    try {
      if (!process.env.OPENAI_API_KEY) {
        return false;
      }
      // Simple check - list models
      await this.client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}

// Singleton instance
export const gptAgentService = new GptAgentService();
