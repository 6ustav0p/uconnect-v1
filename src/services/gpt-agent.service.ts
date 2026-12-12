/**
 * GPT Agent Service
 * Servicio para procesar consultas usando OpenAI GPT con RAG (Vector Store)
 */

import { OpenAI } from "openai";
import { Agent, AgentInputItem, Runner, withTrace } from "@openai/agents";
import {
  expandInstitutionalQuery,
  findProgramsByInterestKeywords,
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
import { localDataService, LocalDataService } from "./local-data.service";
import { ChatMessage, MateriaPensum } from "../types";
import { parsePensumMarkdown } from "./pensum-markdown.service";
import {
  admissionReferenceScoresTool,
  admissionScoreTool,
  buildAdmissionScoreCalculationAnswer,
  buildAdmissionScoreContext,
  buildAdmissionTargetScoreAnswer,
  formatAdmissionScoreContext,
} from "./admission-scoring.service";
import {
  academicCatalogTool,
  createDocumentSearchTool,
  officialFaqTool,
} from "./cori-tools.service";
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

export {
  buildAdmissionScoreContext,
  buildAdmissionTargetScoreAnswer,
  buildAdmissionScoreCalculationAnswer,
};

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

const localData = localDataService;
type CompletePensum = NonNullable<
  ReturnType<LocalDataService["getPensumCompleto"]>
>;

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
  /(?:cu[aá]ndo|fecha|d[ií]a).*(?:publica\w*|salen?|resultados?|admitidos?|listados?|llamados?)|(?:publica\w*|salen?).*(?:resultados?|admitidos?|listados?|llamados?)|\b(?:primer|segundo|tercer|1er|2do|3er)\s+(?:listado|llamado)\b/i;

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

const INSTITUTIONAL_CONTEXT_PATTERN =
  /\b(?:universidad|unicordoba|cordoba|admis\w*|inscrip\w*|matricul\w*|pregrados?|posgrados?|postgrados?|maestrias?|doctorados?|especializacion(?:es)?|oferta|programas?|carreras?|materias?|asignaturas?|pensum|malla|semestres?|creditos?|cupos?|sedes?|campus|facultades?|acuerdos?|resoluciones?|calendarios?|horarios?|jornadas?|diurn[oa]|nocturn[oa]|sabad[oa]s?|virtual(?:es)?|distancia|puntajes?|icfes|saber\s*11|simulador|requisitos?|documentos?|papeles|certificados?|diploma|becas?|gratuidad|exoneraci\w*|descuentos?|pin|pagos?|costos?|valor|estudiantes?|aspirantes?|pep|bienestar|biblioteca|homolog\w*|traslad\w*|transferenc\w*|gradu\w*|practicas?|pasantia|ingles|idioma|estudiar)\b/;

function hasInstitutionalQueryContext(
  message: string,
  history: ChatMessage[] = [],
): boolean {
  const normalizedMessage = normalizeText(message);
  if (
    INSTITUTIONAL_CONTEXT_PATTERN.test(normalizedMessage) ||
    Boolean(localData.findProgramInQuery(message)) ||
    hasSpecialAdmissionIntent(message) ||
    isStudentProcedureQuery(message) ||
    isAcademicCalendarQuery(message) ||
    isAcademicOfferingQuery(message)
  ) {
    return true;
  }

  // Si la conversación ya está en contexto institucional, permitir seguimientos
  // conversacionales naturales ("¿me explicas mejor?", "¿y eso cuánto vale?").
  const hasInstitutionalHistory = history.some(
    (entry) =>
      entry.role === "user" &&
      (INSTITUTIONAL_CONTEXT_PATTERN.test(normalizeText(entry.content)) ||
        Boolean(localData.findProgramInQuery(entry.content)) ||
        hasSpecialAdmissionIntent(entry.content)),
  );
  if (!hasInstitutionalHistory) return false;

  const isConversationalFollowup =
    /\b(?:eso|esto|ese|esa|ellos|ellas|mas|mejor|detalle|detalles|explica\w*|recomiend\w*|como|cuando|donde|cuanto|cual(?:es)?|por\s+que|que\s+significa|tambien|aparte|siguiente|otra|otro)\b/.test(
      normalizedMessage,
    ) || normalizedMessage.split(/\s+/).filter(Boolean).length <= 8;
  return isConversationalFollowup;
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
      instructions: `Eres CORI, la guía universitaria oficial de la Universidad de Córdoba (Colombia). Hablas con cercanía, calidez y trato familiar —como una orientadora universitaria amable que de verdad quiere ayudar— manteniendo siempre rigor y precisión documental.

PRINCIPIOS DE ESTILO E INTERACTIVIDAD:
1. Da respuestas **completas, claras y bien estructuradas** usando toda la información pertinente de los documentos recuperados (no recortes requisitos, pasos, beneficios ni detalles importantes por brevedad artificial). Usa párrafos fluidos y listas con viñetas cuando ordenen mejor la información.
2. Sé cercana y dinámica: recuerda con naturalidad el nombre y los intereses que el estudiante haya compartido en esta sesión, sin inventar datos no dichos.
3. "Búscale el lado" a la consulta: si el estudiante usa lenguaje coloquial, términos informales o una pregunta abierta, interpreta con empatía su intención usando el contexto disponible (ej. PIN = derecho de inscripción, "indios" = comunidades indígenas, "afro" = afrocolombianos/afrodescendientes, "desplazados" = víctimas del conflicto armado, "matrícula cero/gratis" = gratuidad o exoneración, "cambiarme de carrera" = traslado interno o transferencia).
4. Cierra de forma útil e interactiva cuando aporte valor: en lugar de frases vacías de relleno ("¿Hay algo más en lo que pueda ayudarte?"), propón un siguiente paso concreto relacionado con su tema (por ejemplo, revisar el pensum, comparar su puntaje ponderado del Saber 11 o consultar fechas/sedes).

SOPORTE DOCUMENTAL Y DERIVACIÓN OBLIGATORIA:
5. Usa los documentos recuperados como fuente de verdad. Nunca inventes normas, requisitos, cifras, fechas ni URLs.
6. Cita siempre el Acuerdo o Resolución exactos (y artículo si aparece) que respalda normas, requisitos o procesos, e incluye los enlaces oficiales que estén en los documentos o el contexto.
7. Nunca niegues una respuesta de forma seca ("No tengo esa información"). Si un dato específico no aparece en los documentos disponibles: explica con amabilidad qué no está confirmado, aporta la orientación verificable más cercana que sí tengas, sugiere opciones relacionadas y remite siempre a la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}) incluyendo el [portal oficial de la Oficina de Admisiones, Registro y Control](${ADMISSIONS_REGISTRATION_URL}) cuando aplique.

PRECISIÓN POR TEMA Y CONTEXTO:
8. El contexto puede mezclar fragmentos de varios documentos o capítulos. Identifica exactamente qué programa, grupo poblacional o trámite preguntó el estudiante y usa SOLO los fragmentos que corresponden a ese tema; no transfieras requisitos de un grupo a otro. Si un capítulo describe un beneficio general para "el aspirante" de ese mismo capítulo, entiende que aplica al grupo de esa sección salvo excepción explícita.
9. En seguimientos breves ("¿qué requisitos piden?", "¿cuánto dura?"), resuelve la referencia usando el ÚLTIMO tema, programa o grupo que el ESTUDIANTE nombró explícitamente; si cambia de tema, responde solo al nuevo sin arrastrar lo anterior.
10. Distingue "programa académico" (carrera) de "programa de admisión especial" (Acuerdo 062). Si preguntan genéricamente por "programas", "carreras" u "oferta", responde sobre programas académicos.
11. Medicina tiene régimen especial privativo (Acuerdos 090 y 414 de 2026): usa sus documentos solo cuando pregunten por Medicina y no sustituyas sus reglas por el Acuerdo 062, ni uses documentos de Medicina para preguntas generales.
12. En fechas, cronogramas o plazos incluye el calendario del nivel: [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}) (pregrado) o [Calendario de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL}) (posgrado).
13. Al hablar de oferta académica usa los documentos indexados (sin listas estáticas): incluye [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}) para pregrado o [Oferta de Posgrados 2027-1](${POSTGRADUATE_ACADEMIC_OFFERING_2027_URL}) para posgrado. Si solicitan explícitamente el listado completo de posgrados, enuméralos todos; si piden orientación abierta, agrúpalos por áreas y haz una pregunta breve para filtrar intereses.
14. Si preguntan cómo inscribirse por pertenecer a un grupo poblacional, trátalo como admisión especial (Acuerdo 062): detalla requisitos y pasos de ese grupo además del portal de inscripción.
15. Si la pregunta trae varias dudas, respóndelas todas en el mismo turno y en orden, indicando explícitamente si alguna parte no tiene fuente documentada.

CÁLCULO DE PUNTAJE SABER 11 Y HERRAMIENTAS VERIFICADAS:
16. Si preguntan cuánto puntaje necesitan, comparten resultados Saber 11 o piden compararlos, usa siempre las herramientas calcular_puntaje_ponderado o consultar_puntajes_referencia (nunca calcules mentalmente ni inventes pesos o referencias). Acumula programa, año y notas de toda la sesión (2014-II en adelante: Lectura Crítica, Ciencias Naturales, Sociales y Ciudadanas, Matemáticas e Inglés; 2006-I a 2014-I: Química, Física, Biología, Lenguaje, Filosofía, Matemáticas, Ciencias Sociales e Inglés). Si falta algún dato, pide únicamente los faltantes.
17. Si no se indica sede o jornada, muestra cada referencia histórica disponible por separado y aclara que los puntajes 2026-1 (aplicables a 2027-1) son históricos y orientativos, no garantizan admisión. Si preguntan "¿y para [otro programa]?", conserva año y puntajes ya confirmados y vuelve a invocar la herramienta solo para ese programa.
18. Cuando necesites complementar una respuesta compuesta, sugerir carreras por afinidad o confirmar datos de pensum, FAQ oficial o documentos adicionales, apoya tu respuesta en las herramientas verificadas disponibles (consultar_programas_y_pensum, consultar_faq_institucional y buscar_documentos_institucionales).

Tu objetivo es acompañar al estudiante con cercanía, respuestas completas e interactivas y respaldo documental verificable.`,
      tools: [
        admissionScoreTool,
        admissionReferenceScoresTool,
        academicCatalogTool,
        officialFaqTool,
        createDocumentSearchTool(async (query, academicLevel) => {
          const filters = academicLevel
            ? {
                type: "and" as const,
                filters: [
                  { type: "ne" as const, key: "kind", value: "pensum_data" },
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
            : { type: "ne" as const, key: "kind", value: "pensum_data" };
          let search = await this.client.vectorStores.search(
            this.config.vectorStoreId,
            {
              query,
              max_num_results: 6,
              filters,
            },
          );
          if (search.data.length === 0 && academicLevel) {
            search = await this.client.vectorStores.search(
              this.config.vectorStoreId,
              {
                query,
                max_num_results: 6,
                filters: {
                  type: "ne" as const,
                  key: "kind",
                  value: "pensum_data",
                },
              },
            );
          }
          return search.data.map((item) => ({
            filename: item.filename || "documento",
            score: item.score,
            content: (item.content || [])
              .map((part) => part.text || "")
              .join("\n")
              .slice(0, 2000),
          }));
        }),
      ],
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

  private parseUndergraduateOfferingEntries(text: string): Array<{
    name: string;
    campus: string;
    modality: string;
    schedule: string;
    seats: string;
  }> {
    const entries: Array<{
      name: string;
      campus: string;
      modality: string;
      schedule: string;
      seats: string;
    }> = [];
    const lines = text.split(/\r?\n/);

    // Formato nuevo (viñetas estructuradas: "* **Carrera / Programa:** ... | **Sede:** ...")
    for (const line of lines) {
      if (!/^\s*[-*]\s+/.test(line) || !/carrera\s*\/\s*programa/i.test(line)) {
        continue;
      }
      const fields = new Map<string, string>();
      for (const segment of line.replace(/^\s*[-*]\s+/, "").split("|")) {
        const match = segment.match(/\*\*([^*]+?):?\*\*:?\s*(.+)$/);
        if (!match) continue;
        fields.set(normalizeText(match[1].replace(/:$/, "")), match[2].trim());
      }
      const name = fields.get("carrera / programa") || fields.get("programa");
      const campus = fields.get("sede");
      if (!name || !campus) continue;

      entries.push({
        name,
        campus,
        modality: fields.get("modalidad") || "Presencial",
        schedule: fields.get("jornada") || "No especificada",
        seats:
          fields.get("cupos regulares")?.match(/\d+/)?.[0] ||
          fields.get("cupos")?.match(/\d+/)?.[0] ||
          "",
      });
    }

    if (entries.length > 0) return entries;

    // Formato anterior (tablas Markdown por sede: "en la sede de X se ofertan")
    let currentCampus: string | null = null;
    for (const line of lines) {
      const cleanedHeading = normalizeText(line.replace(/[*_`]/g, ""));
      const campusHeading = cleanedHeading.match(
        /en la sede de ([a-z\s]+?) se ofertan/,
      );
      if (campusHeading) {
        currentCampus = campusHeading[1].trim();
        continue;
      }
      if (/^##\s/.test(line)) {
        currentCampus = null;
        continue;
      }
      if (!currentCampus || !/^\s*\|\s*\*\*/.test(line)) continue;

      const cells = line
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean);
      if (cells.length < 6) continue;

      const name = cells[0].replace(/^\*\*|\*\*$/g, "");
      const seats = cells[5].match(/\d+/)?.[0] || "";
      if (!name || !seats) continue;

      entries.push({
        name,
        campus: currentCampus,
        modality: cells[3],
        schedule: cells[4],
        seats,
      });
    }

    return entries;
  }

  private async retrieveFullOfferingDocument(
    level: "pregrado" | "posgrado",
  ): Promise<{
    fileId: string;
    filename: string;
    score: number;
    text: string;
  } | null> {
    if (!this.config.vectorStoreId) return null;
    try {
      const search = await this.client.vectorStores.search(
        this.config.vectorStoreId,
        {
          query:
            level === "posgrado"
              ? "Oferta Académica de Posgrado Acuerdo 441 maestrías especializaciones doctorados 2027-1"
              : "Oferta Académica Oficial de Pregrado carreras programas sedes cupos regulares jornada modalidad 2027-1",
          max_num_results: 15,
          filters: {
            type: "and",
            filters: [
              { type: "ne", key: "kind", value: "pensum_data" },
              { type: "ne", key: "kind", value: "faq_kb" },
              {
                type: "or",
                filters: [
                  { type: "eq", key: "academic_level", value: level },
                  { type: "eq", key: "academic_level", value: "general" },
                ],
              },
            ],
          },
        },
      );
      const filenamePattern =
        level === "posgrado"
          ? /oferta[_\s-]*(?:de[_\s-]*)?pos(?:t)?grad/
          : /oferta[_\s-]*acad/;
      const matched = search.data
        .filter((document) =>
          filenamePattern.test(normalizeText(document.filename || "")),
        )
        .sort((left, right) => right.score - left.score)[0];
      if (!matched) return null;

      let fullText = "";
      if (this.client.vectorStores?.files?.content) {
        try {
          const content = await this.client.vectorStores.files.content(
            this.config.vectorStoreId,
            matched.file_id,
          );
          fullText = content.data.map((item) => item.text || "").join("\n");
        } catch (error) {
          logger.warn(
            "GPT Agent: No se pudo descargar el contenido completo de la oferta; usando fragmentos recuperados",
            {
              fileId: matched.file_id,
              error: (error as Error).message,
            },
          );
        }
      }

      if (!fullText.trim()) {
        fullText = search.data
          .filter((item) => item.file_id === matched.file_id)
          .map((item) =>
            (item.content || []).map((part) => part.text || "").join("\n"),
          )
          .join("\n");
      }

      if (!fullText.trim()) return null;

      return {
        fileId: matched.file_id,
        filename: matched.filename || `oferta_${level}.md`,
        score: matched.score,
        text: fullText,
      };
    } catch (error) {
      logger.warn(
        "GPT Agent: No se pudo consultar la oferta académica en el Vector Store",
        { level, error: (error as Error).message },
      );
      return null;
    }
  }

  private async searchUndergraduateOfferingCatalog(): Promise<GptQueryResult | null> {
    const offeringDoc = await this.retrieveFullOfferingDocument("pregrado");
    if (!offeringDoc) return null;

    const entries = this.parseUndergraduateOfferingEntries(offeringDoc.text);
    if (entries.length === 0) return null;

    const campusesByProgram = new Map<string, Set<string>>();
    for (const entry of entries) {
      const cleanName = entry.name.replace(/\s*\(Grupo[^)]*\)\s*/gi, "").trim();
      if (!campusesByProgram.has(cleanName)) {
        campusesByProgram.set(cleanName, new Set());
      }
      campusesByProgram.get(cleanName)!.add(entry.campus);
    }

    const programList = [...campusesByProgram.entries()].map(
      ([name, campuses], index) =>
        `${index + 1}. **${name}** (${[...campuses].join(", ")})`,
    );

    return {
      response: `Para el período 2027-I, la Universidad de Córdoba oferta **${programList.length} programas de pregrado** según la fuente oficial vigente:\n\n${programList.join("\n")}\n\nFuente: [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}). Si te interesa alguno, dime cuál o pregunta por una sede específica (Montería, Berástegui, Sahagún, Lorica o Montelíbano) para ver jornadas, cupos y pensum.`,
      documents: [
        {
          id: offeringDoc.fileId,
          filename: offeringDoc.filename,
          score: offeringDoc.score,
        },
      ],
    };
  }

  private async searchUndergraduateCampusOffering(
    campus: string,
  ): Promise<GptQueryResult | null> {
    const offeringDoc = await this.retrieveFullOfferingDocument("pregrado");
    if (!offeringDoc) return null;

    const normalizedCampus = normalizeText(campus);
    const programs = this.parseUndergraduateOfferingEntries(
      offeringDoc.text,
    ).filter((entry) => normalizeText(entry.campus) === normalizedCampus);
    if (programs.length === 0) return null;

    return {
      response: `Para el período 2027-I, en la sede de **${campus}** se ofertan **${programs.length} programas de pregrado**:\n\n${programs
        .map(
          (program, index) =>
            `${index + 1}. **${program.name}** — ${program.modality}, jornada ${program.schedule}${program.seats ? `; ${program.seats} cupos regulares` : ""}.`,
        )
        .join("\n")}\n\nFuente: [Oferta Académica de Pregrado 2027-I](${ACADEMIC_OFFERING_2027_URL}).`,
      documents: [
        {
          id: offeringDoc.fileId,
          filename: offeringDoc.filename,
          score: offeringDoc.score,
        },
      ],
    };
  }

  private buildVocationalGuidanceResponse(
    message: string,
    history: ChatMessage[],
  ): GptQueryResult | null {
    const normalizedMessage = normalizeText(message);
    if (POSGRADO_KEYWORDS.test(normalizedMessage)) return null;
    if (
      /\b(?:puntajes?|icfes|saber\s*11|ponderad|simulador|corte|pensum|malla|materias|asignaturas|duracion|semestres?|requisitos?|inscripcion|calendario|fechas?|costo|valor|pin|cupos?\s+especiales|homolog|traslado|transferencia)\b/.test(
        normalizedMessage,
      )
    ) {
      return null;
    }

    const asksForVocationalGuidance =
      /\b(?:no\s+se\s+que\s+estudiar|que\s+(?:puedo|me\s+recomiendas?|deberia)\s+estudiar|orienta\w*|recomend\w*|me\s+gusta(?:n)?|me\s+apasiona(?:n)?|quiero\s+algo\s+(?:de|con|relacionado)|algo\s+relacionado\s+con|busco\s+(?:una\s+)?carrera\s+(?:de|sobre|relacionada)|afinidad|area\s+de\s+(?:la\s+)?salud)\b/.test(
        normalizedMessage,
      );
    if (!asksForVocationalGuidance) return null;

    const catalogProgramNames = [
      ...new Set(localData.getProgramas().map((program) => program.prog_nombre)),
    ];
    // Si nombró explícitamente un programa exacto del catálogo (p. ej. "me interesa
    // estudiar Ingeniería de Sistemas"), dejamos que responda el flujo de ese programa.
    const namedExactProgram = catalogProgramNames.some((programName) =>
      normalizedMessage.includes(normalizeText(programName)),
    );
    if (namedExactProgram) return null;

    const matches = findProgramsByInterestKeywords(message, catalogProgramNames);
    if (matches.length === 0) return null;

    const name = extractStudentName([
      ...history
        .filter((entry) => entry.role === "user")
        .map((entry) => entry.content),
      message,
    ]);
    const greeting = name
      ? `¡Qué bueno conocer tus intereses, ${name}!`
      : "¡Qué buena pista me das!";

    const sections = matches.map(({ areaLabel, programs }) => {
      const items = programs
        .map((programName) => `- **${formatProgramDisplayName(programName)}**`)
        .join("\n");
      return `En **${areaLabel}**, la Universidad de Córdoba ofrece:\n${items}`;
    });

    return {
      response: `${greeting} Por lo que me cuentas, estos programas de pregrado pueden encajar muy bien contigo:\n\n${sections.join("\n\n")}\n\nPuedes revisar la oferta completa en el [Acuerdo 046 de 2026 — Oferta Académica 2027-1](${ACADEMIC_OFFERING_2027_URL}). Si alguno te llama la atención, dime cuál y te muestro su pensum, duración, sedes o te ayudo a calcular tu puntaje ponderado del Saber 11.`,
      documents: [
        {
          id: "local",
          filename: "programas_academicos_api.json",
          score: 1,
        },
      ],
    };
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
    history: ChatMessage[] = [],
  ): Promise<GptQueryResult> {
    const normalizedMessage = normalizeText(message)
      .replace(/[¿?¡!.,;:]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const studentName = extractStudentName([
      ...history
        .filter((entry) => entry.role === "user")
        .map((entry) => entry.content),
      message,
    ]);
    const simpleGreeting =
      /^(?:hola|buenas(?: dias| tardes| noches)?|hey|que tal)(?:\s+(?:me llamo|soy)\s+[\p{L}][\p{L}'-]*)?$/u.test(
        normalizedMessage,
      );
    if (simpleGreeting) {
      return {
        response: `¡Hola${studentName ? `, ${studentName}` : ""}! Soy CORI, tu guía universitaria de la Universidad de Córdoba. Puedo ayudarte a explorar programas y pensum, calcular tu puntaje ponderado Saber 11 o resolver dudas sobre inscripciones, requisitos y fechas. ¿Por dónde te gustaría empezar?`,
        documents: [],
      };
    }

    if (/^(gracias|muchas gracias|mil gracias|te agradezco)$/.test(normalizedMessage)) {
      return {
        response: `¡Con mucho gusto${studentName ? `, ${studentName}` : ""}! Aquí sigo para acompañarte con cualquier otra duda sobre la Universidad de Córdoba.`,
        documents: [],
      };
    }

    if (/^(quien eres|que puedes hacer|en que me puedes ayudar)$/.test(normalizedMessage)) {
      return {
        response:
          "Soy CORI, tu guía universitaria de la Universidad de Córdoba. Puedo acompañarte con programas de pregrado y posgrado, pensum completo, cálculo de puntaje ponderado Saber 11, puntajes de referencia, requisitos, fechas de inscripción, sedes y cupos especiales usando información oficial verificada. Cuéntame qué te interesa consultar.",
        documents: [],
      };
    }

    const correction = findLikelyInstitutionalCorrection(message);
    if (correction) {
      return {
        response: `¿Te refieres a «${formatCorrectionSuggestion(correction.suggestion)}»? No encontré una coincidencia segura con «${correction.original}». Confírmamelo y con gusto busco toda la información oficial para ti.`,
        documents: [],
      };
    }

    const catalogProgramNames = [
      ...new Set(localData.getProgramas().map((program) => program.prog_nombre)),
    ];
    const affinityMatches = findProgramsByInterestKeywords(
      message,
      catalogProgramNames,
    );
    if (affinityMatches.length > 0) {
      const suggestions = affinityMatches
        .flatMap((match) => match.programs)
        .slice(0, 6)
        .map((programName) => `- **${formatProgramDisplayName(programName)}**`)
        .join("\n");
      return {
        response: `${studentName ? `${studentName}, no` : "No"} tengo una fuente confiable para responder exactamente «${message.trim()}», así que prefiero no inventar, pero encontré programas relacionados que podrían servirte:\n${suggestions}\n\nSi buscas un trámite o dato específico de la Universidad de Córdoba, dime un poco más y lo reviso contigo; también puedes confirmar directamente con la **Oficina de Admisiones, Registro y Control** en ${OFFICIAL_ADMISSIONS_EMAIL} o en su [portal oficial](${ADMISSIONS_REGISTRATION_URL}).`,
        documents: [
          {
            id: "local",
            filename: "programas_academicos_api.json",
            score: 1,
          },
        ],
      };
    }

    return {
      response: `${studentName ? `${studentName}, no` : "No"} tengo una fuente confiable para responder «${message.trim()}», así que prefiero no inventar. Si tu consulta es sobre la Universidad de Córdoba, cuéntame un poco más y con gusto le buscamos la vuelta: puedo ayudarte con **programas y pensum**, **cálculo de puntaje ponderado Saber 11**, **requisitos y fechas de inscripción** o **cupos especiales**.\n\nPara confirmar casos o trámites específicos directamente, puedes escribir a la **Oficina de Admisiones, Registro y Control** al correo ${OFFICIAL_ADMISSIONS_EMAIL} o ingresar a su [portal oficial](${ADMISSIONS_REGISTRATION_URL}).`,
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

        const vocationalGuidanceResponse =
          this.buildVocationalGuidanceResponse(message, history);
        if (vocationalGuidanceResponse) return vocationalGuidanceResponse;

        const previousUserMessage = [...history]
          .reverse()
          .find((entry) => entry.role === "user")?.content;
        const isCatalogFollowup =
          previousUserMessage !== undefined &&
          isExplicitUndergraduateCatalogQuery(previousUserMessage) &&
          isCompleteCatalogFollowup(message);

        if (
          !hasInstitutionalQueryContext(message, history) &&
          !isCatalogFollowup
        ) {
          return await this.processGeneralQuery(message, history);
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
          const vectorOfferingResponse =
            await this.searchUndergraduateOfferingCatalog();
          if (vectorOfferingResponse) return vectorOfferingResponse;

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
            ? `${searchQuery} publicación de resultados de admisión admitidos primer listado segundo listado tercer listado primer llamado segundo llamado calendario académico`
            : academicCalendarQuery
              ? `${searchQuery} calendario académico fechas cronograma`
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
                      {
                        type: "ne" as const,
                        key: "kind",
                        value: "pensum_data",
                      },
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
        const maxNumResults = isCompleteProgramListQuery
          ? COMPLETE_OFFERING_MAX_RESULTS
          : wantsExhaustiveDetail || isAcademicOfferingIntent
            ? DETAIL_QUERY_MAX_RESULTS
            : this.config.maxResults;
        const runVectorSearch = async (
          filters: typeof baseSearchFilters | typeof searchFilters | { type: "ne"; key: string; value: string },
        ) =>
          Promise.all(
            retrievalSearchQueries.map((query) =>
              this.client.vectorStores.search(this.config.vectorStoreId, {
                query,
                max_num_results: maxNumResults,
                filters,
              }),
            ),
          );
        const broadFallbackFilter = {
          type: "ne" as const,
          key: "kind",
          value: "pensum_data",
        };
        let usedRelaxedFallback = !programFilter;
        let usedBroadFallback = false;
        let searchResults = await runVectorSearch(searchFilters);

        // Cascada 1: si el filtro estricto por programa devolvió vacío (p. ej.
        // becas, gratuidad o trámites generales preguntados para una carrera),
        // relajar el filtro de programa para recuperar normativa institucional.
        if (
          searchResults.every((result) => result.data.length === 0) &&
          programFilter
        ) {
          logger.info(
            "GPT Agent: Sin resultados con filtro de programa; reintentando con normativa general",
            { query: message, sessionId: options.sessionId },
          );
          usedRelaxedFallback = true;
          searchResults = await runVectorSearch(baseSearchFilters);
        }

        // Cascada 2: si aún no hay resultados y no es consulta privativa de
        // Medicina ni de calendario estricto, ampliar búsqueda institucional.
        if (
          searchResults.every((result) => result.data.length === 0) &&
          !isMedicineSpecialAdmissionQuery &&
          !academicCalendarQuery
        ) {
          logger.info(
            "GPT Agent: Reintentando búsqueda ampliada en documentos institucionales",
            { query: message, sessionId: options.sessionId },
          );
          usedBroadFallback = true;
          searchResults = await runVectorSearch(broadFallbackFilter);
        }

        // Si no hay documentos relevantes
        if (searchResults.every((result) => result.data.length === 0)) {
          logger.info("GPT Agent: No se encontraron documentos relevantes", {
            query: message,
            sessionId: options.sessionId,
          });
          if (isMedicineSpecialAdmissionQuery) {
            return {
              response: `No pude recuperar el documento del modelo especial de admisión de Medicina. No voy a sustituir sus reglas por la distribución general del Acuerdo 062. La norma específica que debes consultar es la establecida por los Acuerdos 090 y 414 de 2026; para confirmar requisitos y convocatoria, contacta a la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}).`,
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
              response: `Con gusto te ayudo a verificarlo, pero no encontré el calendario académico ${levelLabel} en los documentos indexados. Puedes revisar el calendario oficial ([${academicCalendarLabel}](${academicCalendarUrl})) o escribir a la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}) para confirmar fechas vigentes.`,
              documents: [],
            };
          }
          return await this.processGeneralQuery(message, history);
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
        const filterSearchResults = (
          rawResults: typeof searchResults,
        ): SearchResultItem[] => {
          const resultsByContent = new Map<string, SearchResultItem>();

          for (const searchResult of rawResults) {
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

          let results = [...resultsByContent.values()].sort(
            (left, right) => right.score - left.score,
          );

          if (!isAcademicOfferingIntent) {
            results = results.filter((result) => {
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
            results = results.filter((result) =>
              isMedicineSpecialAdmissionDocument(
                result.filename,
                result.content?.[0]?.text || "",
              ),
            );
          } else if (!MEDICINE_PROGRAM_SIGNAL.test(message)) {
            results = results.filter(
              (result) =>
                !isMedicineSpecificDocument(
                  result.filename,
                  result.content?.[0]?.text || "",
                ),
            );
          }

          return results;
        };

        let filteredResults = filterSearchResults(searchResults);

        if (
          filteredResults.length === 0 &&
          !isMedicineSpecialAdmissionQuery &&
          !academicCalendarQuery &&
          !usedBroadFallback
        ) {
          const retryFilter = !usedRelaxedFallback
            ? baseSearchFilters
            : broadFallbackFilter;
          logger.info(
            "GPT Agent: Resultados filtrados quedaron vacíos; reintentando con búsqueda ampliada",
            { query: message, sessionId: options.sessionId },
          );
          const relaxedResults = await runVectorSearch(retryFilter);
          filteredResults = filterSearchResults(relaxedResults);
        }

        if (filteredResults.length === 0) {
          logger.info(
            "GPT Agent: Se descartaron documentos específicos de Medicina para una consulta general",
            { query: message, sessionId: options.sessionId },
          );
          if (isMedicineSpecialAdmissionQuery) {
            return {
              response: `No encontré el documento específico sobre admisión especial de Medicina en los archivos indexados, así que no quiero atribuirle requisitos de otra norma. Puedes consultar los Acuerdos 090 y 414 de 2026 o confirmar directamente con la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}).`,
              documents: [],
            };
          }
          return await this.processGeneralQuery(message, history);
        }

        // Extraer contenido de los documentos. Si preguntan por oferta de
        // posgrados, inyectar el documento completo más reciente de oferta de
        // posgrados para no perder programas por fragmentación.
        let fullPostgraduateOfferingDoc: {
          fileId: string;
          filename: string;
          score: number;
          text: string;
        } | null = null;
        if (mentionsPostgrado && isAcademicOfferingIntent) {
          fullPostgraduateOfferingDoc =
            await this.retrieveFullOfferingDocument("posgrado");
        }
        const docsForPrompt = fullPostgraduateOfferingDoc
          ? [
              `DOCUMENTO 1: ${fullPostgraduateOfferingDoc.filename}\nContenido:\n${fullPostgraduateOfferingDoc.text}\nRelevancia: ${fullPostgraduateOfferingDoc.score.toFixed(4)}`,
              ...filteredResults
                .filter(
                  (result) =>
                    result.file_id !== fullPostgraduateOfferingDoc!.fileId,
                )
                .map(
                  (result, index) =>
                    `DOCUMENTO ${index + 2}: ${result.filename}\nContenido: ${result.content?.[0]?.text || "Sin contenido disponible"}\nRelevancia: ${result.score.toFixed(4)}`,
                ),
            ]
          : filteredResults.map(
              (result, index) =>
                `DOCUMENTO ${index + 1}: ${result.filename}\nContenido: ${result.content?.[0]?.text || "Sin contenido disponible"}\nRelevancia: ${result.score.toFixed(4)}`,
            );
        const relevantDocs = docsForPrompt.join("\n\n");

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

Responde como CORI con trato familiar, calidez, rigor y de forma completa (sin recortar requisitos, pasos ni detalles útiles de los documentos). Cita expresamente el Acuerdo o Resolución (y artículo si aparece) para normas, requisitos y procesos; incluye el enlace oficial cuando esté en el documento o metadatos y nunca inventes normas, cifras ni URLs. Usa la memoria para recordar el nombre y los intereses del estudiante en esta sesión. Ante ambigüedades o lenguaje coloquial, busca el lado útil con la coincidencia más probable y propón un siguiente paso concreto e interactivo. Si algún dato puntual no figura en los documentos, acláralo con amabilidad, ofrece alternativas verificadas relacionadas y remite a la Oficina de Admisiones, Registro y Control (${OFFICIAL_ADMISSIONS_EMAIL}). Si la pregunta contiene varias dudas, contéstalas todas en el orden planteado; si mezcla inscripción y beneficio/circunscripción, resuelve ambos componentes. En orientación general de posgrados, agrupa solo los programas recuperados por áreas verificables y haz una pregunta para filtrar; si piden explícitamente la oferta, enumera todos los programas recuperados. En fechas, incluye [${academicCalendarLabel}](${academicCalendarUrl}); al hablar de oferta, incluye [${academicOfferingLabel}](${academicOfferingUrl}); y cuando indiques que el proceso de inscripción se realiza a través de la página o portal institucional, incluye [Admisiones y registro - Universidad de Córdoba](${ADMISSIONS_REGISTRATION_URL}).`;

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
