/**
 * Servicio modular de cálculo de puntaje ponderado Saber 11 y comparación
 * con puntajes históricos de referencia por programa, sede y jornada.
 */

import { tool } from "@openai/agents";
import { z } from "zod";
import { config } from "../config";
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
import { ChatMessage } from "../types";
import { normalizeText } from "../utils";
import { localDataService } from "./local-data.service";

export interface AdmissionScoreResult {
  response: string;
  documents: Array<{
    id: string;
    filename: string;
    score: number;
  }>;
}

export interface AdmissionScoreContext {
  program: string | null;
  period: AdmissionPeriod | null;
  examYear: number | null;
  scores: Record<string, number>;
  missingAreas: AdmissionArea[];
  overallScore: number | null;
  periodNeedsClarification: boolean;
}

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

const ADMISSION_SCORE_QUERY =
  /cu[aá]nto\s+(?:debo|necesito|hay\s+que)\s+sacar|puntajes?\s+(?:de\s+)?referencia|puntaje|icfes|saber\s*11|ponderad|simulador|nota\s+de\s+corte|corte\s+(?:de\s+)?(?:admisi[oó]n|ingreso)?|(?:saqu[eé]|obtuve|tengo)\s+\d{2,3}[\s\S]{0,80}(?:pruebas|pasar|ingresar|entrar)/i;

const ADMISSION_SCORE_FLOW_SIGNAL =
  /\b(?:icfes|saber\s*11|puntajes?|ponderad[oa]?|simulador|nota\s+de\s+corte)\b|(?:saque|obtuve|tengo)\s+\d{2,3}[\s\S]{0,80}\b(?:pruebas|pasar|ingresar|entrar|programa)\b/;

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
    const updatePeriod = (
      nextPeriod: AdmissionPeriod | null,
      year: number | null,
      needsClarification: boolean,
    ) => {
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
    ...new Set(
      localDataService.getProgramas().map((program) => program.prog_nombre),
    ),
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
  if (ADMISSION_SCORE_FLOW_SIGNAL.test(normalizedMessage) || hasAreaScores) {
    return true;
  }
  return Boolean(
    previousAssistant &&
      assistantRequestsAdmissionData(previousAssistant.content) &&
      (parseStandaloneScore(message) !== null ||
        isAdmissionYearOrPeriodReply(normalizedMessage)),
  );
}

export function isAdmissionScoreQuery(
  message: string,
  history: Array<{ role: string; content: string }> = [],
): boolean {
  if (ADMISSION_SCORE_QUERY.test(message)) return true;

  const normalizedMessage = normalizeText(message)
    .replace(/[¿?¡!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const areaNamesPattern =
    "(?:lectura|matematicas?|mate|sociales|naturales|ingles|quimica|fisica|biologia|lenguaje|filosofia)";
  const hasAreaScorePattern =
    new RegExp(
      `\\b\\d{1,3}(?:[.,]\\d+)?\\b[\\s\\S]{0,40}\\b${areaNamesPattern}\\b`,
    ).test(normalizedMessage) ||
    new RegExp(
      `\\b${areaNamesPattern}\\b[\\s\\S]{0,25}\\b\\d{1,3}(?:[.,]\\d+)?\\b`,
    ).test(normalizedMessage);
  if (hasAreaScorePattern) return true;

  const latestAssistant = [...history]
    .reverse()
    .find((entry) => entry.role === "assistant");
  if (
    !latestAssistant ||
    !/puntaj|icfes|saber|[áa]reas|pruebas|pondera|2014|examen|periodo|comparaci[oó]n|referencia|hist[oó]ric/i.test(
      latestAssistant.content,
    )
  ) {
    return false;
  }

  const cleanedMessage = normalizedMessage
    .replace(/[.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const scoreComparisonFollowup =
    /puntaje|ponderad|comparaci[oó]n|referencia|hist[oó]ric/i.test(
      latestAssistant.content,
    ) &&
    !/\b(?:pensum|malla|materias|asignaturas|duracion|semestres?|requisitos?|inscripcion|calendario|fechas?|costo|valor|pin|homolog|traslado|transferencia)\b/.test(
      cleanedMessage,
    ) &&
    (/^(?:y\s+)?(?:para|en|con)\s+.+$/.test(cleanedMessage) ||
      /\b(?:alcanza|sirve|pasar|ingresar|entrar|comparar|compara|opcion|opciones|aplicar|aspirar)\b/.test(
        cleanedMessage,
      ));

  return (
    parseStandaloneScore(cleanedMessage) !== null ||
    isAdmissionYearOrPeriodReply(cleanedMessage) ||
    scoreComparisonFollowup
  );
}

export function getMatchingAdmissionPrograms(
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
  const isKnownUnweightedProgram = localDataService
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
    Boolean(
      latestAssistant && assistantRequestsAdmissionData(latestAssistant.content),
    ) &&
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
      ...new Set(
        getAdmissionAreasMentioned(latestAssistant.content, scorePeriod),
      ),
    ];
    if (requestedAreas.length === 1) {
      scores[requestedAreas[0]] = standaloneScore;
    }
  }

  const overallScoreMatch = userMessages
    .map((text) =>
      normalizeText(text).match(/\b(?:saque|obtuve|tengo)\s+(\d{3})\b/),
    )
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

export function formatAdmissionScoreContext(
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
): AdmissionScoreResult | null {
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
    Object.keys(extractAdmissionScoresFromText(message, "2014-II_EN_ADELANTE"))
      .length > 0 ||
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
  const requestedCampus = [
    ...new Set(
      references
        .map((reference) => reference.campus)
        .filter((campus) =>
          normalizedQuery.includes(normalizeAdmissionProgram(campus)),
        ),
    ),
  ];
  const requestedShift = [
    ...new Set(
      references
        .map((reference) => reference.shift)
        .filter((shift) =>
          normalizedQuery.includes(normalizeAdmissionProgram(shift)),
        ),
    ),
  ];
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
          .join("\n")}\n\nEs una referencia histórica, no un puntaje mínimo garantizado para la próxima convocatoria. Puedes revisar los [puntajes históricos](${config.admision.puntajesReferenciaUrl}) o calcular tu ponderado con el [simulador oficial](${config.admision.simuladorUrl}). Si quieres, compárteme el año de tu Saber 11 y tus puntajes por área y lo calculo por ti aquí mismo.`
      : `No encontré un puntaje histórico verificable para **${program}**, así que no voy a inventar una cifra. Puedes comprobarlo en el [simulador oficial](${config.admision.simuladorUrl}).`;

  return {
    response,
    documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
  };
}

export function buildAdmissionScoreCalculationAnswer(
  message: string,
  history: ChatMessage[] = [],
): AdmissionScoreResult | null {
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
    response: `Tu puntaje ponderado${context.examYear ? ` para Saber 11 de ${context.examYear}` : ""} es:\n${resultLines.join("\n")}\n\nLa referencia disponible corresponde a 2026-1 y orienta sobre 2027-1; no garantiza admisión. Puedes revisar el [simulador oficial](${config.admision.simuladorUrl}) y los [puntajes históricos](${config.admision.puntajesReferenciaUrl}). Si quieres compararlo con otra carrera o sede, solo dime cuál.`,
    documents: [{ id: "local", filename: "admission-scoring.ts", score: 1 }],
  };
}

export const admissionScoreTool = tool({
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

export const admissionReferenceScoresTool = tool({
  name: "consultar_puntajes_referencia",
  description:
    "Consulta los rangos históricos verificados de puntaje ponderado (2026-1, orientativos para 2027-1) por programa, sede y jornada, sin inventar cifras.",
  parameters: z.object({
    program: z.string().nullable(),
    campus: z.string().nullable(),
    shift: z.string().nullable(),
  }),
  execute: async ({ program, campus, shift }) => {
    let references = [...ADMISSION_REFERENCE_SCORES];
    if (program) {
      const normalizedProgram = normalizeAdmissionProgram(program);
      const exactMatches = references.filter(
        (reference) =>
          normalizeAdmissionProgram(reference.program) === normalizedProgram,
      );
      if (exactMatches.length > 0) {
        references = exactMatches;
      } else {
        const isKnownUnweightedProgram = localDataService
          .getProgramas()
          .some(
            (entry) =>
              normalizeAdmissionProgram(entry.prog_nombre) === normalizedProgram,
          );
        references = isKnownUnweightedProgram
          ? []
          : references.filter((reference) =>
              normalizeAdmissionProgram(reference.program).includes(
                normalizedProgram,
              ),
            );
      }
    }
    if (campus) {
      const normalizedCampus = normalizeAdmissionProgram(campus);
      references = references.filter((reference) =>
        normalizeAdmissionProgram(reference.campus).includes(normalizedCampus),
      );
    }
    if (shift) {
      const normalizedShift = normalizeAdmissionProgram(shift);
      references = references.filter((reference) =>
        normalizeAdmissionProgram(reference.shift).includes(normalizedShift),
      );
    }

    return JSON.stringify({
      referencePeriod: "Puntajes 2026-1 aplicables a 2027-1",
      count: references.length,
      references,
      referenceLink: config.admision.puntajesReferenciaUrl,
      simulatorLink: config.admision.simuladorUrl,
      note: "Son puntajes históricos de referencia; no garantizan admisión en la siguiente convocatoria.",
    });
  },
});
