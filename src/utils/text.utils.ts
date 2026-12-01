/**
 * Normaliza texto para búsquedas (sin acentos, minúsculas)
 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function cleanExtractedDocumentText(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function splitCompoundQuestion(message: string): string[] {
  const normalizedMessage = normalizeText(message).replace(/¿/g, "").trim();
  const parts = normalizedMessage
    .split(
      /[?;]+\s*(?=(?:y\s+)?(?:donde|como|cuando|cuanto|cual(?:es)?|que|quien|por\s+que|para\s+que|puedo|debo|necesito|hay|es)\b)|\s+(?:y|ademas|tambien)\s+(?=(?:donde|como|cuando|cuanto|cual(?:es)?|que|quien|por\s+que|para\s+que)\b)/,
    )
    .map((part) => part.replace(/^\s*(?:y|ademas|tambien)\s+/, "").trim())
    .filter(Boolean);

  return parts.length > 1 ? parts : [message];
}

export function isCompoundQuestion(message: string): boolean {
  return splitCompoundQuestion(message).length > 1;
}

const INSTITUTIONAL_QUERY_SYNONYMS: Array<{
  pattern: RegExp;
  terms: string[];
}> = [
  {
    pattern:
      /\bpin\b|\bderechos?\s+de\s+inscripcion\b|\bpagos?\s+de\s+inscripcion\b|\binscripciones?\b/,
    terms: ["PIN", "derecho de inscripción", "inscripción", "pago de inscripción"],
  },
  {
    pattern:
      /\bindios?\b|\bindigenas?\b|\bcomunidades?\s+indigenas?\b|\bcircunscripcion\s+especial\s+indigena\b/,
    terms: [
      "indígena",
      "comunidades indígenas",
      "circunscripción especial indígena",
    ],
  },
  {
    pattern:
      /\bafros?\b|\bafrocolombian[oa]s?\b|\bafrodescendientes?\b|\bcomunidades?\s+afro\w*\b|\bpalenquer[oa]s?\b/,
    terms: [
      "comunidades afrocolombianas",
      "personas afrodescendientes",
      "cupos especiales",
      "Acuerdo 062 de 2020",
    ],
  },
  {
    pattern:
      /\bdesplazad[oa]s?\b|\bvictimas?\s+del\s+conflicto\s+armado\b|\bpoblacion\s+desplazada\b|\bcircunscripcion\s+especial\b/,
    terms: [
      "víctimas del conflicto armado",
      "población desplazada",
      "circunscripción especial",
    ],
  },
  {
    pattern:
      /\bdeportistas?\b|\bartistas?\b|\bveteranos?\b|\bdiscapacidad(?:es)?\b|\braizales?\b|\brrom\b/,
    terms: [
      "cupos especiales",
      "Acuerdo 062 de 2020",
      "requisitos del grupo poblacional",
    ],
  },
  {
    pattern:
      /\bhomolog\w*\b|\bconvalid\w*\b|\breconocim\w*\s+(?:de\s+)?(?:materias|asignaturas|creditos)\b|\bvalidar\s+(?:materias|asignaturas)\b|\bcambiar(?:me)?\s+de\s+(?:carrera|programa)\b|\btraslad\w*\b|\btransferenc\w*\b/,
    terms: [
      "homologación de asignaturas",
      "reconocimiento de créditos",
      "traslado interno",
      "transferencia externa",
    ],
  },
  {
    pattern:
      /\b(?:gratuidad|matricula\s+cero|gratis|becas?|exoneraci\w*|descuentos?|apoyo\s+economico|no\s+tengo\s+plata|sin\s+recursos)\b/,
    terms: [
      "política de gratuidad",
      "exoneración de matrícula",
      "becas y apoyos económicos",
      "bienestar universitario",
    ],
  },
  {
    pattern:
      /\b(?:papeles|soportes?|certificados?|diploma|acta\s+de\s+grado|documentacion)\b/,
    terms: [
      "documentos requeridos",
      "soportes de inscripción y matrícula",
      "requisitos documentales",
    ],
  },
  {
    pattern:
      /\b(?:horarios?|jornadas?|nocturn[oa]|de\s+noche|sabad[oa]s?|fines?\s+de\s+semana|virtual(?:es)?|a\s+distancia|trabajar\s+y\s+estudiar)\b/,
    terms: [
      "jornada diurna",
      "jornada nocturna",
      "jornada tarde - noche",
      "modalidad presencial o distancia",
      "horarios de clase",
    ],
  },
  {
    pattern:
      /\b(?:gradu\w*|trabajo\s+de\s+grado|tesis|practicas?\s+profesionales?|pasantia|requisito\s+de\s+grado|idioma\s+extranjero)\b/,
    terms: [
      "requisitos de grado",
      "opciones de grado",
      "prácticas académicas",
      "requisito de inglés",
    ],
  },
  {
    pattern:
      /\b(?:bienestar|comedor|restaurante|psicolog\w*|salud\s+estudiantil|deporte\s+universitario|biblioteca|carnet)\b/,
    terms: [
      "Bienestar Universitario",
      "servicios estudiantiles",
      "apoyo académico y socioeconómico",
    ],
  },
];

export interface VocationalInterestMatch {
  areaLabel: string;
  programs: string[];
}

const VOCATIONAL_INTEREST_CLUSTERS: Array<{
  areaLabel: string;
  pattern: RegExp;
  programKeywords: string[];
}> = [
  {
    areaLabel: "ciencias agropecuarias y cuidado animal",
    pattern:
      /\b(?:animales?|mascotas?|perros?|gatos?|ganad\w*|veterinari\w*|peces?|acuicult\w*|campo|agro\w*|plantas?|cultiv\w*|agricult\w*)\b/,
    programKeywords: [
      "MEDICINA VETERINARIA Y ZOOTECNIA",
      "ACUICULTURA",
      "INGENIERÍA AGRONÓMICA",
      "BIOLOGÍA",
    ],
  },
  {
    areaLabel: "ciencias de la salud",
    pattern:
      /\b(?:salud|medic\w*|hospital\w*|clinica\w*|enfermer\w*|pacientes?|farmaci\w*|medicamentos?|laboratorio\s+clinico|bacteriolog\w*)\b/,
    programKeywords: [
      "MEDICINA",
      "ENFERMERÍA",
      "BACTERIOLOGÍA",
      "TECNOLOGÍA EN REGENCIA DE FARMACIA",
      "ADMINISTRACION EN SALUD",
    ],
  },
  {
    areaLabel: "tecnología, programación y sistemas",
    pattern:
      /\b(?:programaci[oó]n|programar|software|computador\w*|sistemas|tecnolog[ií]a|web|codigo|desarrollo|informatic\w*|inteligencia\s+artificial|apps?)\b/,
    programKeywords: [
      "INGENIERÍA DE SISTEMAS",
      "TECNOLOGÍA EN DESARROLLO DE SOFTWARE",
      "TÉCNICO PROFESIONAL EN PROGRAMACIÓN WEB",
      "LICENCIATURA EN INFORMATICA",
    ],
  },
  {
    areaLabel: "ciencias exactas, datos y matemáticas",
    pattern:
      /\b(?:numeros?|matematic\w*|estadistic\w*|datos|analitica|fisic\w*|quimic\w*)\b/,
    programKeywords: [
      "MATEMÁTICAS",
      "ESTADÍSTICA",
      "FÍSICA",
      "QUÍMICA",
    ],
  },
  {
    areaLabel: "ingenierías, industria y alimentos",
    pattern:
      /\b(?:ingenier\w*|maquinas?|mecanic\w*|industria\w*|procesos|fabric\w*|alimentos?|nutrici\w*|produccion)\b/,
    programKeywords: [
      "INGENIERÍA INDUSTRIAL",
      "INGENIERÍA MECÁNICA",
      "INGENIERÍA DE ALIMENTOS",
      "INGENIERÍA AMBIENTAL",
      "INGENIERÍA DE SISTEMAS",
    ],
  },
  {
    areaLabel: "medio ambiente y naturaleza",
    pattern:
      /\b(?:medio\s+ambiente|ambiental\w*|naturaleza|ecolog\w*|biodiversidad|geograf\w*|territorio|clima)\b/,
    programKeywords: [
      "INGENIERÍA AMBIENTAL",
      "BIOLOGÍA",
      "GEOGRAFÍA",
      "LICENCIATURA EN CIENCIAS NATURALES Y EDUCACIÓN AMBIENTAL",
    ],
  },
  {
    areaLabel: "derecho, finanzas y negocios",
    pattern:
      /\b(?:leyes|abogad\w*|justicia|juridic\w*|negocios?|finanzas?|empres\w*|economi\w*|comercio|administraci\w*)\b/,
    programKeywords: [
      "DERECHO",
      "ADMINISTRACIÓN EN FINANZAS Y NEGOCIOS INTERNACIONALES",
      "ADMINISTRACION EN SALUD",
    ],
  },
  {
    areaLabel: "educación, idiomas, arte y deporte",
    pattern:
      /\b(?:ensenar|docencia|profesor\w*|maestr[oa]s?|ninos?|infantil|idiomas?|ingles|literatura|espanol|arte|artistic\w*|musica|deporte\w*|entrenar|educacion\s+fisica)\b/,
    programKeywords: [
      "LICENCIATURA EN EDUCACIÓN INFANTIL",
      "LICENCIATURA EN LENGUAS EXTRANJERAS CON ENFASIS EN INGLES",
      "LICENCIATURA EN LITERATURA Y LENGUA CASTELLANA",
      "LICENCIATURA EN CIENCIAS SOCIALES",
      "LICENCIATURA EN EDUCACION ARTISTICA",
      "LICENCIATURA EN EDUCACIÓN FÍSICA RECREACIÓN Y DEPORTE",
      "LICENCIATURA EN CIENCIAS NATURALES Y EDUCACIÓN AMBIENTAL",
      "LICENCIATURA EN INFORMATICA",
    ],
  },
];

export function findProgramsByInterestKeywords(
  message: string,
  catalogProgramNames: string[],
): VocationalInterestMatch[] {
  const normalizedMessage = normalizeText(message);
  const catalogByNormalized = new Map<string, string>();
  for (const name of catalogProgramNames) {
    catalogByNormalized.set(normalizeText(name), name);
  }

  const matches: VocationalInterestMatch[] = [];
  for (const cluster of VOCATIONAL_INTEREST_CLUSTERS) {
    if (!cluster.pattern.test(normalizedMessage)) continue;
    const programs = cluster.programKeywords
      .map((candidate) => catalogByNormalized.get(normalizeText(candidate)))
      .filter((program): program is string => Boolean(program));
    if (programs.length > 0) {
      matches.push({ areaLabel: cluster.areaLabel, programs });
    }
  }
  return matches;
}

export function expandInstitutionalQuery(query: string): string {
  const normalizedQuery = normalizeText(query);
  const equivalents = new Set<string>();

  for (const group of INSTITUTIONAL_QUERY_SYNONYMS) {
    if (group.pattern.test(normalizedQuery)) {
      group.terms.forEach((term) => equivalents.add(term));
    }
  }

  return equivalents.size > 0
    ? `${query}\nTérminos equivalentes para búsqueda: ${[...equivalents].join("; ")}`
    : query;
}

export function hasSpecialAdmissionIntent(query: string): boolean {
  const normalizedQuery = normalizeText(query);
  return /\bacuerdo\s*062\b|\bcupos?\s+especial(?:es)?\b|\bcircunscripcion(?:\s+especial)?\b|\bindios?\b|\bindigenas?\b|\bdesplazad[oa]s?\b|\bvictimas?\s+del\s+conflicto\b|\bafros?\b|\bafrocolombian[oa]s?\b|\bafrodescendientes?\b|\bcomunidades?\s+(?:afro\w*|indigenas?|palenquer\w*)\b|\bpalenquer[oa]s?\b|\braizales?\b|\brrom\b|\bdiscapacidad(?:es)?\b|\bdeportistas?\b|\bartistas?\b|\bveteranos?\b/i.test(
    normalizedQuery,
  );
}

/**
 * Normalización más agresiva para texto extraído con OCR (AWS Textract)
 * Remueve acentos, símbolos y normaliza espacios para búsqueda tolerante a errores
 */
export function normalizeForOCR(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Quitar acentos
    .replace(/[^a-z0-9\s]/g, " ") // Reemplazar símbolos por espacio
    .replace(/\s+/g, " ") // Normalizar espacios múltiples
    .trim();
}

/**
 * Compara dos strings ignorando acentos y mayúsculas
 */
export function fuzzyMatch(source: string, target: string): boolean {
  const normalizedSource = normalizeText(source);
  const normalizedTarget = normalizeText(target);
  return (
    normalizedSource.includes(normalizedTarget) ||
    normalizedTarget.includes(normalizedSource)
  );
}

/**
 * Calcula similitud entre dos strings (0-1)
 */
export function calculateSimilarity(str1: string, str2: string): number {
  const s1 = normalizeText(str1);
  const s2 = normalizeText(str2);

  if (s1 === s2) return 1;
  if (s1.length === 0 || s2.length === 0) return 0;

  // Levenshtein distance
  const matrix: number[][] = [];

  for (let i = 0; i <= s1.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= s2.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }

  const maxLength = Math.max(s1.length, s2.length);
  return 1 - matrix[s1.length][s2.length] / maxLength;
}

const INSTITUTIONAL_CORRECTION_TERMS = [
  "inscripcion",
  "matricula",
  "pregrado",
  "posgrado",
  "sede",
  "campus",
  "facultad",
  "programa",
  "carrera",
  "pensum",
  "calendario",
  "admision",
  "requisito",
  "oferta",
  "cupo",
  "medicina",
  "semestre",
  "puntaje",
  "documento",
  "convocatoria",
];

const VALID_INSTITUTIONAL_WORD_FORMS = new Set([
  "inscripciones",
  "matriculas",
  "matricular",
  "matricularse",
  "matriculado",
  "matriculada",
  "matriculados",
  "pregrados",
  "posgrados",
  "postgrado",
  "postgrados",
  "sedes",
  "facultades",
  "programas",
  "programacion",
  "programar",
  "programador",
  "programadores",
  "carreras",
  "calendarios",
  "admisiones",
  "admitido",
  "admitida",
  "admitidos",
  "admitidas",
  "admitir",
  "requisitos",
  "ofertas",
  "ofertan",
  "ofertado",
  "ofertada",
  "ofertados",
  "ofertadas",
  "ofrecen",
  "cupos",
  "semestres",
  "semestral",
  "semestrales",
  "puntajes",
  "puntuacion",
  "documentos",
  "documentacion",
  "documental",
  "convocatorias",
  "inscrito",
  "inscrita",
  "inscritos",
  "inscritas",
  "inscribir",
  "inscribirse",
  "inscribo",
  "inscriben",
  "medico",
  "medica",
  "medicos",
  "medicas",
  "medicamentos",
  "campo",
  "campos",
  "desde",
  "puede",
  "puedo",
  "pueden",
  "cuerpo",
]);

const VALID_INSTITUTIONAL_DERIVATION =
  /^(?:inscrib|inscrit|matricul|program|ofert|document|semestr|admit|medic|convoc|pregrad|posgrad|postgrad)(?:ar|er|ir|arme|arse|arte|arnos|irme|irse|irte|irnos|ado|ada|ados|adas|ido|ida|idos|idas|acion|aciones|al|ales|ando|iendo|an|en|o|a|os|as|e|es|ico|ica|icos|icas|amento|amentos|dor|dora|dores|doras)$/;

export function findLikelyInstitutionalCorrection(
  text: string,
): { original: string; suggestion: string } | null {
  const words = new Set(
    normalizeForOCR(text)
      .split(/\s+/)
      .filter((word) => word.length >= 5),
  );
  let bestMatch:
    | { original: string; suggestion: string; score: number }
    | undefined;

  for (const word of words) {
    if (
      VALID_INSTITUTIONAL_WORD_FORMS.has(word) ||
      INSTITUTIONAL_CORRECTION_TERMS.includes(word) ||
      VALID_INSTITUTIONAL_DERIVATION.test(word)
    ) {
      continue;
    }

    const matches = INSTITUTIONAL_CORRECTION_TERMS.map((term) => ({
      term,
      score: calculateSimilarity(word, term),
      minScore: term.length <= 6 ? 0.8 : 0.63,
    }))
      .filter((match) => match.term !== word && match.score >= match.minScore)
      .sort((left, right) => right.score - left.score);
    const closest = matches[0];
    if (
      !closest ||
      (matches[1] && closest.score - matches[1].score < 0.08)
    ) {
      continue;
    }

    if (!bestMatch || closest.score > bestMatch.score) {
      bestMatch = {
        original: word,
        suggestion: closest.term,
        score: closest.score,
      };
    }
  }

  return bestMatch
    ? {
        original: bestMatch.original,
        suggestion: bestMatch.suggestion,
      }
    : null;
}

/**
 * Extrae palabras clave relevantes de un texto
 */
export function extractKeywords(text: string): string[] {
  const stopWords = new Set([
    "el",
    "la",
    "los",
    "las",
    "un",
    "una",
    "unos",
    "unas",
    "de",
    "del",
    "al",
    "a",
    "en",
    "con",
    "por",
    "para",
    "que",
    "cual",
    "cuales",
    "como",
    "donde",
    "cuando",
    "es",
    "son",
    "tiene",
    "tienen",
    "hay",
    "puede",
    "pueden",
    "me",
    "te",
    "se",
    "nos",
    "les",
    "lo",
    "le",
    "y",
    "o",
    "pero",
    "si",
    "no",
    "mas",
    "menos",
    "este",
    "esta",
    "estos",
    "estas",
    "ese",
    "esa",
    "mi",
    "tu",
    "su",
    "mis",
    "tus",
    "sus",
    "quiero",
    "necesito",
    "busco",
    "quisiera",
    "podria",
    "puedo",
    "saber",
    "conocer",
    "informacion",
    "sobre",
    "acerca",
  ]);

  const words = normalizeText(text)
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !stopWords.has(word));

  return [...new Set(words)];
}

/**
 * Trunca texto para optimizar tokens
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}

/**
 * Extrae fragmentos relevantes de un texto largo basándose en palabras clave de la consulta
 * Usa búsqueda semántica simple para encontrar las secciones más relevantes
 *
 * @param text Texto completo (ej: rawText del PEP)
 * @param query Pregunta del usuario
 * @param maxLength Máximo de caracteres a retornar
 * @returns Fragmentos relevantes concatenados
 */
export function extractRelevantChunks(
  text: string,
  query: string,
  maxLength: number = 4000,
): { text: string; foundKeywords: string[]; chunksUsed: number } {
  if (text.length <= maxLength) {
    return { text, foundKeywords: [], chunksUsed: 1 };
  }

  // Extraer palabras clave de la consulta
  const queryKeywords = extractKeywords(query);

  // Agregar variantes y palabras relacionadas comunes
  const expandedKeywords = new Set<string>();
  queryKeywords.forEach((kw) => {
    expandedKeywords.add(kw);
    // Agregar variantes según el término
    if (kw.includes("objetivo")) {
      expandedKeywords.add("objetivos");
      expandedKeywords.add("meta");
      expandedKeywords.add("metas");
      expandedKeywords.add("proposito");
      expandedKeywords.add("fin");
    }
    if (kw.includes("competencia")) {
      expandedKeywords.add("competencias");
      expandedKeywords.add("habilidad");
      expandedKeywords.add("habilidades");
      expandedKeywords.add("capacidad");
    }
    if (kw.includes("perfil")) {
      expandedKeywords.add("perfil");
      expandedKeywords.add("profesional");
      expandedKeywords.add("ocupacional");
      expandedKeywords.add("egresado");
    }
    if (kw.includes("mision") || kw.includes("vision")) {
      expandedKeywords.add("mision");
      expandedKeywords.add("vision");
      expandedKeywords.add("proposito");
    }
    if (kw.includes("campo")) {
      expandedKeywords.add("campos");
      expandedKeywords.add("ocupacional");
      expandedKeywords.add("laboral");
      expandedKeywords.add("trabajo");
    }
    if (kw.includes("linea") || kw.includes("investigacion")) {
      expandedKeywords.add("lineas");
      expandedKeywords.add("investigacion");
      expandedKeywords.add("investigativas");
      expandedKeywords.add("investigar");
    }
    if (kw.includes("principio")) {
      expandedKeywords.add("principios");
      expandedKeywords.add("valores");
      expandedKeywords.add("valor");
    }
    if (kw.includes("valor") || kw.includes("valores")) {
      expandedKeywords.add("valores");
      expandedKeywords.add("principios");
      expandedKeywords.add("principio");
    }
  });

  const keywords = Array.from(expandedKeywords);

  // Dividir texto en secciones
  let paragraphs: string[] = [];
  // Opción 1: Intentar dividir por secciones numeradas o títulos en mayúsculas
  const sectionPattern =
    /(?:^|\n)(?:[\d\.]+\s+[A-ZÑÁÉÍÓÚ][^\n]{5,}|[A-ZÑÁÉÍÓÚ\s]{10,})(?=\n)/gm;
  const matches = Array.from(text.matchAll(sectionPattern));

  if (matches.length > 2) {
    // Dividir por posiciones de títulos y capturar el contenido DESPUÉS del título
    for (let i = 0; i < matches.length; i++) {
      const titleStart = matches[i].index || 0;
      const contentStart = titleStart + matches[i][0].length; // Empezar DESPUÉS del título
      const end =
        i < matches.length - 1
          ? matches[i + 1].index || text.length
          : text.length;

      // Capturar título + contenido
      const section = text.slice(titleStart, end).trim();
      if (section.length > 150) {
        // Asegurar que hay contenido sustancial
        paragraphs.push(section);
      }
    }
  }

  // Opción 2: Dividir por párrafos dobles si no hay suficientes secciones
  if (paragraphs.length < 3) {
    const doubleNewlineParagraphs = text
      .split(/\n\n+/)
      .map((p) => p.trim())
      .filter((p) => p.length > 50);

    if (doubleNewlineParagraphs.length > 3) {
      paragraphs = doubleNewlineParagraphs;
    }
  }

  // Opción 3: Si aún no hay párrafos, dividir en chunks de tamaño fijo con superposición
  if (paragraphs.length < 3) {
    const chunkSize = 800; // Tamaño del chunk
    const overlap = 200; // Superposición entre chunks

    for (let i = 0; i < text.length; i += chunkSize - overlap) {
      const chunk = text.slice(i, i + chunkSize).trim();
      if (chunk.length > 100) {
        paragraphs.push(chunk);
      }
    }
  }

  // Calcular relevancia de cada párrafo
  interface ScoredChunk {
    text: string;
    score: number;
    matchedKeywords: string[];
  }

  const scoredChunks: ScoredChunk[] = paragraphs.map((paragraph) => {
    const normalizedParagraph = normalizeForOCR(paragraph); // Usar normalización tolerante a OCR
    let score = 0;
    const matchedKeywords: string[] = [];

    keywords.forEach((keyword) => {
      const normalizedKeyword = normalizeForOCR(keyword);
      // Búsqueda más flexible: substring match con regex tolerante a espacios
      const flexiblePattern = normalizedKeyword.replace(/\s+/g, "\\s+");
      const regex = new RegExp(flexiblePattern, "gi");
      const matches = normalizedParagraph.match(regex);

      if (matches && matches.length > 0) {
        // Más peso si la palabra aparece múltiples veces
        score += matches.length * 10;
        matchedKeywords.push(keyword);
      }
    });

    // 🔥 BONUS EXTRA-MASIVO para keywords que aparecen JUNTAS (proximidad)
    // "marco legal" junto es mucho más relevante que "marco" + "legal" separados
    if (keywords.length >= 2) {
      // Buscar pares de keywords en proximidad (hasta 50 chars de distancia)
      for (let i = 0; i < keywords.length - 1; i++) {
        for (let j = i + 1; j < keywords.length; j++) {
          const kw1 = normalizeForOCR(keywords[i]);
          const kw2 = normalizeForOCR(keywords[j]);

          // Crear regex que busque kw1 y kw2 con hasta 50 chars entre ellas
          const proximityPattern = new RegExp(
            `${kw1}.{0,50}${kw2}|${kw2}.{0,50}${kw1}`,
            "gi",
          );
          const proximityMatches = normalizedParagraph.match(proximityPattern);

          if (proximityMatches && proximityMatches.length > 0) {
            score += 50000; // BONUS GIGANTESCO para keywords en proximidad
          }
        }
      }
    }

    // 🔥 BONUS MASIVO si el chunk tiene TODAS las keywords del query
    // Esto es lo más importante - indica que la sección es directamente relevante
    if (matchedKeywords.length >= Math.min(3, keywords.length)) {
      score += 10000; // Bonus ENORME para secciones con todas las keywords
    } else if (matchedKeywords.length >= keywords.length * 0.6) {
      score += 1000; // Bonus grande para mayoría de keywords
    }

    // Bonus por longitud razonable (párrafos muy largos suelen ser más informativos)
    if (paragraph.length > 200 && paragraph.length < 2000) {
      score += 5;
    }

    // BONUS IMPORTANTE: Paragraphs con contenido sustancial (más de 300 chars)
    // Esto ayuda a priorizar secciones con contenido real sobre menciones en índices
    if (paragraph.length > 300) {
      score += 15; // Bonus alto para contenido sustancial
    }

    // PENALIZACIÓN para párrafos que parecen ser índices (muchos números, pocas palabras)
    const wordCount = paragraph.split(/\s+/).length;
    const numberCount = (paragraph.match(/\d+/g) || []).length;
    if (numberCount > wordCount * 0.3 && paragraph.length < 500) {
      score -= 20; // Penalizar fuertemente índices
    }

    return { text: paragraph, score, matchedKeywords };
  });

  // Ordenar por relevancia
  scoredChunks.sort((a, b) => b.score - a.score);

  // Tomar los chunks más relevantes hasta llenar maxLength
  const selectedChunks: ScoredChunk[] = [];
  let currentLength = 0;
  const allMatchedKeywords = new Set<string>();

  for (const chunk of scoredChunks) {
    if (chunk.score === 0) break; // No incluir chunks sin relevancia

    const chunkLength = chunk.text.length + 4; // +4 por "\n\n\n"

    // Si es el PRIMER chunk y tiene buen score, inclúyelo AUNQUE exceda el límite
    if (currentLength === 0 && chunk.score > 10) {
      // Truncar si es necesario
      const truncatedText =
        chunk.text.length > maxLength
          ? chunk.text.slice(0, maxLength - 3) + "..."
          : chunk.text;

      selectedChunks.push({
        text: truncatedText,
        score: chunk.score,
        matchedKeywords: chunk.matchedKeywords,
      });
      currentLength += truncatedText.length;
      chunk.matchedKeywords.forEach((kw) => allMatchedKeywords.add(kw));
    } else if (currentLength + chunkLength <= maxLength) {
      selectedChunks.push(chunk);
      currentLength += chunkLength;
      chunk.matchedKeywords.forEach((kw) => allMatchedKeywords.add(kw));
    } else {
      break;
    }
  }

  // Si no encontramos chunks relevantes, usar el inicio del texto
  if (selectedChunks.length === 0) {
    return {
      text: text.slice(0, maxLength - 3) + "...",
      foundKeywords: [],
      chunksUsed: 0,
    };
  }

  // Re-ordenar chunks en el orden original del texto para mantener coherencia
  const textPositions = selectedChunks.map((chunk) => ({
    chunk,
    position: text.indexOf(chunk.text),
  }));
  textPositions.sort((a, b) => a.position - b.position);

  const result = textPositions.map((tp) => tp.chunk.text).join("\n\n---\n\n");

  return {
    text: result,
    foundKeywords: Array.from(allMatchedKeywords),
    chunksUsed: selectedChunks.length,
  };
}

/**
 * Formatea datos para contexto de IA (reduce tokens)
 */
export function formatForContext<T>(
  data: T[],
  maxItems: number,
  keyFields: (keyof T)[],
): string {
  const truncated = data.slice(0, maxItems);

  return truncated
    .map((item) => {
      const parts = keyFields.map((key) => `${String(key)}: ${item[key]}`);
      return parts.join(" | ");
    })
    .join("\n");
}

/**
 * Genera hash simple para claves de caché
 */
export function generateCacheKey(
  prefix: string,
  params: Record<string, unknown>,
): string {
  const sortedParams = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");

  return `${prefix}:${Buffer.from(sortedParams).toString("base64").slice(0, 32)}`;
}

/**
 * Retry con backoff exponencial
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelay: number = 1000,
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;
      if (attempt < maxRetries - 1) {
        const delay = baseDelay * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError;
}

/**
 * Agrupa array por una propiedad
 */
export function groupBy<T>(array: T[], key: keyof T): Record<string, T[]> {
  return array.reduce(
    (groups, item) => {
      const groupKey = String(item[key]);
      if (!groups[groupKey]) {
        groups[groupKey] = [];
      }
      groups[groupKey].push(item);
      return groups;
    },
    {} as Record<string, T[]>,
  );
}
