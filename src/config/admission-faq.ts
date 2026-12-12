import {
  hasSpecialAdmissionIntent,
  normalizeText,
} from "../utils/text.utils";
import {
  isAcademicOfferingQuery,
  isMedicineSpecialAdmissionQuery,
} from "../utils/admission-intent.utils";

/**
 * FAQ de Admisión Cacheadas
 * - featured: 3 preguntas siempre visibles
 * - faq: 5 preguntas adicionales en selector
 * - archive: preguntas adicionales con respuestas para búsqueda
 */

interface FAQItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

export const ADMISSIONS_REGISTRATION_URL =
  "https://unicordoba.edu.co/admisiones-y-registro/";
export const ACADEMIC_CALENDAR_2027_URL =
  "https://unicordoba.edu.co/wp-content/uploads/2026/10/calendario-academico-2027.pdf";
export const ACADEMIC_OFFERING_2027_URL =
  "https://unicordoba.edu.co/wp-content/uploads/2026/10/Acuerdo-046-2026.pdf";
export const POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL =
  "https://unicordoba.edu.co/wp-content/uploads/2026/10/calendario-postgrados-20271.pdf";
export const POSTGRADUATE_ACADEMIC_OFFERING_2027_URL =
  "https://unicordoba.edu.co/wp-content/uploads/2026/10/oferta-postgrados-20271.pdf";
export const SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL =
  "https://repositorio.unicordoba.edu.co/bitstreams/0069eb64-ef68-4e3e-b25a-fb6678e8d9c5/download";
export const SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL =
  "https://repositorio.unicordoba.edu.co/entities/publication/48f4f8d0-9115-4c3f-8fc0-448fac587d78";
export const GENERAL_ADMISSION_AGREEMENT_URL =
  "https://www.unicordoba.edu.co/wp-content/uploads/2021/01/acuerdo-011.pdf";
export const MEDICINE_CUPOS_AGREEMENT_URL =
  "https://unicordoba.edu.co/wp-content/uploads/2026/09/Acuerdo-N%C2%B0090-de-2026.pdf";
export const OFFICIAL_ADMISSIONS_OFFICE =
  "Oficina de Admisiones, Registro y Control";
export const OFFICIAL_ADMISSIONS_EMAIL =
  "admisionesyregistro@correo.unicordoba.edu.co";

const PREGRADO_2027_I_REGISTRATION_START = Date.UTC(2026, 9, 15);
const PREGRADO_2027_I_REGISTRATION_END = Date.UTC(2026, 10, 27);

export function getPregradoRegistrationPeriodAnswer(
  now: Date = new Date(),
  registrationPeriod = "Del 15 de octubre al 27 de noviembre de 2026",
): string {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const status =
    today < PREGRADO_2027_I_REGISTRATION_START
      ? "El periodo se abrirá el 15 de octubre de 2026."
      : today <= PREGRADO_2027_I_REGISTRATION_END
        ? "El periodo está abierto y cierra el 27 de noviembre de 2026."
        : "Ese plazo ya cerró el 27 de noviembre de 2026.";

  return `Para pregrado 2027-I, el calendario académico fijó la etapa «Inscripción y pago» ${registrationPeriod}. ${status} Para próximas convocatorias, verifica las fechas en el portal de la ${OFFICIAL_ADMISSIONS_OFFICE} (${ADMISSIONS_REGISTRATION_URL}) y en el [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}).`;
}

function replaceAcademicLink(
  answer: string,
  sourceUrl: string,
  label: string,
  targetUrl: string,
): string {
  const escapedSourceUrl = sourceUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markdownLink = new RegExp(
    `\\[[^\\]]+\\]\\(${escapedSourceUrl}\\)`,
    "g",
  );
  return answer
    .replace(markdownLink, `[${label}](${targetUrl})`)
    .split(sourceUrl)
    .join(targetUrl);
}

export function ensureMandatoryAcademicLinks(
  answer: string,
  query: string,
): string {
  const normalizedQuery = normalizeText(query);
  const isPostgraduateQuery =
    /\bpos(?:t)?grados?\b|\bmaestrias?\b|\bdoctorados?\b|\bespecializacion(?:es)?\b|\bespecialidades?\b/.test(
      normalizedQuery,
    );
  const calendarUrl = isPostgraduateQuery
    ? POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL
    : ACADEMIC_CALENDAR_2027_URL;
  const calendarLabel = isPostgraduateQuery
    ? "Calendario Académico de Posgrados 2027-1"
    : "Calendario Académico 2027";
  const offeringUrl = isPostgraduateQuery
    ? POSTGRADUATE_ACADEMIC_OFFERING_2027_URL
    : ACADEMIC_OFFERING_2027_URL;
  const offeringLabel = isPostgraduateQuery
    ? "Oferta de Posgrados 2027-1"
    : "Oferta Académica 2027-1";
  const asksForOffering = isAcademicOfferingQuery(normalizedQuery);
  let response = answer;
  if (!asksForOffering) {
    response = response
      .replace(
        /\n{2,}(?:ahora,\s*)?(?:en cuanto a\s+)?(?:la\s+)?oferta(?:\s+acad[eé]mica|\s+de\s+posgrados?)?[\s\S]*$/i,
        "",
      )
      .replace(
        /\s*(?:y\s+)?(?:el\s+)?\[[^\]]*(?:acuerdo[-\s]*046|oferta(?:\s+acad[eé]mica|\s+de\s+posgrados?))[\s\S]*?\]\([^)]*\)/gi,
        "",
      )
      .replace(/\s+y\s*(?=[.,])/g, "")
      .trim();
  }
  if (isPostgraduateQuery) {
    response = replaceAcademicLink(
      response,
      ACADEMIC_CALENDAR_2027_URL,
      calendarLabel,
      calendarUrl,
    );
    response = replaceAcademicLink(
      response,
      ACADEMIC_OFFERING_2027_URL,
      offeringLabel,
      offeringUrl,
    );
  }

  const links: string[] = [];
  if (
    isMedicineSpecialAdmissionQuery(normalizedQuery) &&
    !response.includes(MEDICINE_CUPOS_AGREEMENT_URL)
  ) {
    links.push(
      `[Acuerdo No. 090 de 2026 — cupos de Medicina](${MEDICINE_CUPOS_AGREEMENT_URL})`,
    );
  }

  const mentionsAdmissionsOffice =
    /oficina[\s\S]{0,40}admisiones|admisiones[\s\S]{0,40}registro/i.test(
      answer,
    );
  const statesMissingInformation =
    /no tengo una fuente confiable|no pude recuperar|no encontr[eé]\s+(?:el\s+documento|la\s+norma|informaci[oó]n\s+verificable)/i.test(
      answer,
    );

  if (
    /\b(fechas?|cronogramas?|plazos?|calendario|periodo|semestre|cuando|hasta cuando|hasta que dia|que dia)\b/.test(
      normalizedQuery,
    ) &&
    !response.includes(calendarUrl)
  ) {
    links.push(`[${calendarLabel}](${calendarUrl})`);
  }

  if (
    asksForOffering &&
    !response.includes(offeringUrl)
  ) {
    links.push(`[${offeringLabel}](${offeringUrl})`);
  }

  const normalizedResponse = normalizeText(response);
  const isRegistrationProcessTopic =
    /\b(inscrib\w*|inscripcion(?:es)?|preinscripcion(?:es)?|postul\w*|pin|derechos?\s+de\s+inscripcion)\b/.test(
      normalizedQuery,
    ) ||
    /\b(inscrib\w*|inscripcion(?:es)?|preinscripcion(?:es)?|derechos?\s+de\s+inscripcion)\b/.test(
      normalizedResponse,
    );
  const mentionsWebOrPortalProcess =
    /\b(pagina|portal|sitio\s+web|web|plataforma|formulario|en\s+linea|virtual)\b/.test(
      normalizedResponse,
    );
  if (
    isRegistrationProcessTopic &&
    mentionsWebOrPortalProcess &&
    !response.includes(ADMISSIONS_REGISTRATION_URL)
  ) {
    links.push(
      `[Admisiones y registro - Universidad de Córdoba](${ADMISSIONS_REGISTRATION_URL})`,
    );
  }

  if (
    (mentionsAdmissionsOffice || statesMissingInformation) &&
    !answer.includes(OFFICIAL_ADMISSIONS_EMAIL)
  ) {
    links.push(
      `Contacto ${OFFICIAL_ADMISSIONS_OFFICE}: ${OFFICIAL_ADMISSIONS_EMAIL}`,
    );
  }

  const mentionsSpecialAdmissionAgreement =
    /\bacuerdo\s*(?:n[°º]\s*)?062\b/i.test(response);
  if (
    !isMedicineSpecialAdmissionQuery(normalizedQuery) &&
    (hasSpecialAdmissionIntent(normalizedQuery) ||
      mentionsSpecialAdmissionAgreement)
  ) {
    response = response.replace(
      /\[([^\]]*acuerdo[^\]]*062[^\]]*)\]\(([^)]+)\)/gi,
      (link, label: string, url: string) =>
        url === SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL
          ? link
          : `[${label}](${SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL})`,
    );
    response = response.replace(
      /\[([^\]]*(?:ficha|repositorio)[^\]]*acuerdo[^\]]*062[^\]]*)\]\(([^)]+)\)/gi,
      (link, label: string, url: string) =>
        url === SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL
          ? link
          : `[${label}](${SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL})`,
    );
    if (!response.includes(SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL)) {
      links.push(
        `[Descargar el Acuerdo 062 de 2020](${SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL})`,
      );
    }
    if (!response.includes(SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL)) {
      links.push(
        `[Consultar la ficha del Acuerdo 062 en el repositorio institucional](${SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL})`,
      );
    }
  }

  return links.length > 0
    ? `${response.trim()}\n\n${links.join("\n")}`
    : response;
}

export const ADMISSION_FAQ: {
  featured: FAQItem[];
  faq: FAQItem[];
  archive: FAQItem[];
} = {
  featured: [
    {
      id: "q1",
      category: "Inscripciones",
      question:
        "¿Cuándo se abren las inscripciones para los programas de pregrado?",
      answer: `${getPregradoRegistrationPeriodAnswer()}\n\nSi necesitas orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`,
    },
    {
      id: "q2",
      category: "Inscripciones",
      question:
        "¿Dónde puedo realizar el proceso de inscripción a la Universidad de Córdoba?",
      answer:
        `La inscripción se realiza de forma virtual desde el portal oficial de la ${OFFICIAL_ADMISSIONS_OFFICE}: ${ADMISSIONS_REGISTRATION_URL}\n\nIngresa al enlace, selecciona la convocatoria y sigue las instrucciones del formulario. Usa únicamente los canales institucionales y no entregues tus datos a intermediarios. Para orientación, contacta ${OFFICIAL_ADMISSIONS_EMAIL}.`,
    },
    {
      id: "q3",
      category: "Inscripciones",
      question: "¿Cuál es el valor del PIN o derecho de inscripción?",
      answer:
        `Para la convocatoria de pregrado 2027-I, el PIN o derecho de inscripción tiene un valor de $175.100. Verifica siempre el valor publicado por la Universidad en la convocatoria vigente antes de realizar el pago. Para obtenerlo, inicia el formulario en el [portal oficial de inscripción](${ADMISSIONS_REGISTRATION_URL}); allí se genera el volante de liquidación con los medios de pago habilitados.`,
    },
  ],

  faq: [
    {
      id: "q4",
      category: "Inscripciones",
      question: "¿Qué documentos necesito para realizar la inscripción?",
      answer:
        `Los documentos dependen de la convocatoria y modalidad. Si solicitas un cupo especial, revisa los soportes del grupo correspondiente en el Acuerdo 062 de 2020 y la convocatoria vigente; no puedo confirmar una lista sin identificar tu modalidad. Puedes iniciar el proceso en el portal de la ${OFFICIAL_ADMISSIONS_OFFICE}: ${ADMISSIONS_REGISTRATION_URL}\n\nPara orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`,
    },
    {
      id: "q5",
      category: "Inscripciones",
      question: "¿Cómo sé si mi inscripción quedó correctamente registrada?",
      answer:
        `Al completar el formulario, revisa la confirmación enviada al correo registrado y conserva el token o comprobante generado por el sistema. Estos datos permiten consultar o modificar la información cuando el sistema lo habilite. Portal oficial: ${ADMISSIONS_REGISTRATION_URL}`,
    },
    {
      id: "q9",
      category: "Requisitos de Admisión",
      question: "¿Cuál es el puntaje mínimo del examen Saber 11 para ingresar?",
      answer:
        "La selección se realiza con la metodología de ponderación definida para cada programa. Consulta los criterios, las áreas y los puntajes de referencia publicados para la convocatoria vigente; un puntaje histórico no garantiza la admisión.",
    },
    {
      id: "q14",
      category: "Resultados y Matrícula",
      question: "¿Dónde puedo consultar los resultados de admisión?",
      answer:
        `Los resultados se consultan en el portal de la ${OFFICIAL_ADMISSIONS_OFFICE}: ${ADMISSIONS_REGISTRATION_URL}. Revisa la fecha de publicación en el [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}). Para orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`,
    },
    {
      id: "q26",
      category: "Puntajes y Ponderación",
      question:
        "¿Dónde encuentro los puntajes de referencia y el simulador de ponderado de la Universidad de Córdoba?",
      answer:
        "Puedes consultar y descargar las herramientas oficiales para calcular el puntaje ponderado y revisar los puntajes históricos:\n- Simulador de promedio ponderado / Puntajes históricos (Archivo 1): https://drive.google.com/uc?export=download&id=1gGAAJJyBuJ8qjbkOOppEh0wBlOfRyyue\n- Simulador de promedio ponderado / Puntajes históricos (Archivo 2): https://drive.google.com/uc?export=download&id=19qet5I99Jb4Ljs3XuujKvJByFiV5Lbqk\nDescarga los archivos y ábrelos con Excel para utilizar todas sus funcionalidades. Los puntajes históricos son orientativos y no garantizan la admisión en una convocatoria futura.",
    },
  ],

  archive: [
    {
      id: "q6",
      category: "Inscripciones",
      question: "¿Puedo inscribirme a más de un programa académico?",
      answer:
        "En la Universidad de Córdoba (Unicórdoba), cada aspirante puede inscribirse formalmente a un solo programa académico por convocatoria o periodo de admisión.",
    },
    {
      id: "q7",
      category: "Inscripciones",
      question:
        "¿Qué debo hacer si cometí un error al diligenciar el formulario de inscripción?",
      answer:
        `Si la convocatoria permite modificar los datos, utiliza la opción habilitada en el sistema con el token de inscripción. Si no tienes el token o no puedes realizar el cambio, contacta a la ${OFFICIAL_ADMISSIONS_OFFICE} en ${OFFICIAL_ADMISSIONS_EMAIL}. Portal oficial: ${ADMISSIONS_REGISTRATION_URL}`,
    },
    {
      id: "q8",
      category: "Inscripciones",
      question:
        "¿Qué sucede si no puedo finalizar mi inscripción dentro de las fechas establecidas?",
      answer:
        `Una inscripción incompleta o realizada después del cierre de la convocatoria no participa en el proceso de admisión, salvo que la Universidad publique una instrucción diferente. Revisa las fechas e instrucciones en: ${ADMISSIONS_REGISTRATION_URL}`,
    },
    {
      id: "q10",
      category: "Requisitos de Admisión",
      question:
        "¿Se tienen en cuenta otras pruebas o criterios además del Saber 11?",
      answer:
        "Algunos programas o modalidades pueden tener requisitos o pruebas adicionales. Revisa la convocatoria vigente y la información específica del programa al que deseas ingresar.",
    },
    {
      id: "q12",
      category: "Requisitos de Admisión",
      question:
        "¿Existen cupos especiales para comunidades indígenas, afrodescendientes o víctimas del conflicto?",
      answer:
        `Los cupos y modalidades especiales están regulados por el Acuerdo 062 de 2020. Los grupos habilitados, requisitos y documentos deben verificarse en el texto del Acuerdo y en la convocatoria vigente. Para orientación, contacta ${OFFICIAL_ADMISSIONS_OFFICE}: ${OFFICIAL_ADMISSIONS_EMAIL}.\n\n[Descargar el Acuerdo 062 de 2020](${SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL})\n[Consultar la ficha del Acuerdo 062 en el repositorio institucional](${SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL})`,
    },
    {
      id: "q15",
      category: "Resultados y Matrícula",
      question: "¿Qué debo hacer si fui admitido en la universidad?",
      answer:
        "Revisa el correo registrado y la circular o instrucciones oficiales del proceso de admisión. Allí se indican los documentos, pasos y plazos para legalizar la matrícula.",
    },
    {
      id: "q16",
      category: "Resultados y Matrícula",
      question:
        "¿Cuáles son los pasos para realizar la matrícula académica y financiera?",
      answer:
        "Sigue las instrucciones de matrícula publicadas para tu convocatoria en las plataformas institucionales. El procedimiento puede variar según se trate de un estudiante nuevo o antiguo; consulta allí la liquidación, los medios de pago y la forma de registrar las asignaturas.",
    },
    {
      id: "q17",
      category: "Resultados y Matrícula",
      question:
        "¿Qué ocurre si no realizo la matrícula dentro de las fechas establecidas?",
      answer:
        "El incumplimiento de los plazos puede ocasionar la pérdida del cupo o impedir la formalización de la matrícula. Verifica las consecuencias y las alternativas en la convocatoria o comunicación oficial.",
    },
    {
      id: "q18",
      category: "Resultados y Matrícula",
      question: "¿Puedo aplazar mi ingreso si fui admitido?",
      answer:
        `La posibilidad de aplazar el ingreso depende de la normativa y de las condiciones de la convocatoria vigente. Revisa el Acuerdo o Resolución aplicable y el plazo en el [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}); para orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`,
    },
    {
      id: "q19",
      category: "Costos y Financiación",
      question: "¿Cuánto cuesta estudiar en la Universidad de Córdoba?",
      answer:
        "El valor de la matrícula y de otros derechos depende de la liquidación individual y de las condiciones vigentes. Consulta el valor que genere la plataforma institucional; no tomes como referencia valores de periodos anteriores.",
    },
    {
      id: "q21",
      category: "Costos y Financiación",
      question:
        "¿Existen becas o programas de apoyo económico para estudiantes?",
      answer:
        "La Universidad puede aplicar programas de gratuidad o apoyos económicos sujetos a requisitos. Consulta la convocatoria y las condiciones vigentes para saber si cumples los criterios. Estos beneficios no necesariamente cubren todos los derechos pecuniarios.",
    },
  ],
};

/**
 * Servicio para buscar respuestas en caché
 */
export function getFAQAnswer(questionId: string): string | null {
  for (const section of [
    ADMISSION_FAQ.featured,
    ADMISSION_FAQ.faq,
    ADMISSION_FAQ.archive,
  ]) {
    const item = section.find((q) => q.id === questionId);
    if (item) return item.answer;
  }
  return null;
}

/**
 * Respuesta canónica para consultas sobre el PIN o derecho de inscripción.
 * Se mantiene en la FAQ estática para que la respuesta no dependa de que el
 * banco vectorial esté disponible o de que la consulta mencione "programa".
 */
export function getRegistrationCostAnswer(): string {
  return (
    getFAQAnswer("q3") ??
    "Para la convocatoria de pregrado vigente, consulta el valor publicado por la Universidad en la convocatoria oficial antes de realizar el pago."
  );
}

export function getRegistrationCostAndPurchaseAnswer(): string {
  return getRegistrationCostAnswer();
}

export function getRegistrationPortalAnswer(): string {
  return (
    `La inscripción se realiza de forma virtual en el portal oficial de la ${OFFICIAL_ADMISSIONS_OFFICE}:\n\n` +
    `[Ir al portal de inscripción](${ADMISSIONS_REGISTRATION_URL})\n\n` +
    `Selecciona la convocatoria correspondiente y sigue las instrucciones del formulario. Usa únicamente los canales institucionales. Para orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`
  );
}

export function getRegistrationStepsAnswer(): string {
  return (
    `Para inscribirte a pregrado:\n` +
    `1. Ingresa al [portal oficial de la ${OFFICIAL_ADMISSIONS_OFFICE}](${ADMISSIONS_REGISTRATION_URL}) y selecciona la convocatoria.\n` +
    "2. Completa el formulario y carga los documentos que solicite esa convocatoria.\n" +
    "3. Paga en línea o genera el volante y paga por uno de los medios habilitados.\n" +
    "4. Verifica en el sistema que el estado de tu solicitud figure como «Inscrito».\n\n" +
    `Consulta las fechas en el [Calendario Académico 2027](${ACADEMIC_CALENDAR_2027_URL}). Para orientación, escribe a ${OFFICIAL_ADMISSIONS_EMAIL}.`
  );
}

export function getGeneralAdmissionRequirementsAnswer(): string {
  return (
    "Para la admisión regular a pregrado, los requisitos generales son:\n" +
    "- Ser bachiller.\n" +
    "- Haber presentado las Pruebas Saber 11.\n" +
    "- Completar el formulario, aportar los documentos solicitados para la convocatoria y pagar los derechos de inscripción dentro del plazo.\n\n" +
    "La inscripción solo queda completa cuando el sistema confirma el estado «Inscrito». Algunos programas o modalidades pueden tener condiciones adicionales; verifica la convocatoria vigente.\n\n" +
    `[Consulta el portal oficial de la ${OFFICIAL_ADMISSIONS_OFFICE}](${ADMISSIONS_REGISTRATION_URL}) y el [Acuerdo 011 de 2017 sobre selección y admisión](${GENERAL_ADMISSION_AGREEMENT_URL}).`
  );
}

export function getEthnicAdmissionProcessAnswer(query: string): string {
  const normalizedQuery = normalizeText(query);
  const group = /\bindigena\b/.test(normalizedQuery)
    ? "comunidades indígenas"
    : /\bpalenquer/.test(normalizedQuery)
      ? "comunidades palenqueras"
      : /\braizal/.test(normalizedQuery)
        ? "comunidades raizales"
        : /\brrom\b/.test(normalizedQuery)
          ? "pueblo Rrom"
          : "comunidades afrodescendientes";

  return (
    `Para postularte por la circunscripción especial de ${group}, revisa el Acuerdo 062 de 2020 y la convocatoria vigente. El proceso requiere el aval o acreditación de la autoridad o representante competente de la comunidad; la autoridad correspondiente remite a Admisiones la relación de aspirantes y los soportes en las fechas establecidas.\n\n` +
    "También debes cumplir las condiciones generales de admisión, haber presentado Saber 11 y pagar los derechos de inscripción. Los documentos y su formato exacto dependen de la convocatoria; confírmalos antes de enviar la solicitud.\n\n" +
    `[Portal de inscripción](${ADMISSIONS_REGISTRATION_URL}) · [Descargar el Acuerdo 062 de 2020](${SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL}) · [Ficha en el repositorio institucional](${SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL})\n\n` +
    `Si necesitas confirmar un soporte, consulta a la ${OFFICIAL_ADMISSIONS_OFFICE}: ${OFFICIAL_ADMISSIONS_EMAIL}.`
  );
}

export function getEthnicAdmissionBenefitAnswer(query: string): string {
  const normalizedQuery = normalizeText(query);
  const groups: Array<{ singular: string; plural: string }> = [];
  if (/\bindigena\b/.test(normalizedQuery)) {
    groups.push({ singular: "indígena", plural: "indígenas" });
  }
  if (/\bafro\w*/.test(normalizedQuery)) {
    groups.push({
      singular: "afrodescendiente",
      plural: "afrodescendientes",
    });
  }
  if (/\bpalenquer\w*/.test(normalizedQuery)) {
    groups.push({ singular: "palenquera", plural: "palenqueras" });
  }
  if (/\braizal\w*/.test(normalizedQuery)) {
    groups.push({ singular: "raizal", plural: "raizales" });
  }
  if (/\brrom\b/.test(normalizedQuery)) {
    groups.push({ singular: "Rrom", plural: "Rrom" });
  }
  const pluralGroupNames = groups.map((group) => group.plural);
  const pluralGroupLabel =
    pluralGroupNames.length > 1
      ? `${pluralGroupNames.slice(0, -1).join(", ")} y ${pluralGroupNames[pluralGroupNames.length - 1]}`
      : pluralGroupNames[0];
  const groupDescription =
    groups.length > 1
      ? `las comunidades ${pluralGroupLabel}`
      : groups.length === 1
        ? `la comunidad ${groups[0].singular}`
        : "las comunidades reconocidas en el Acuerdo 062";

  return (
    `El Acuerdo 062 de 2020 contempla para ${groupDescription} un cupo semestral por programa de pregrado y la exoneración del pago de matrícula para un aspirante de cada población, sujeto al proceso oficial de selección. No es un beneficio automático: se aplica a quienes ingresan por esa circunscripción y cumplen las condiciones vigentes.\n\n` +
    "Para comunidades afrodescendientes o palenqueras, la acreditación debe provenir de la autoridad o representante competente de la comunidad. Los soportes, criterios y plazos exactos deben verificarse en la convocatoria vigente.\n\n" +
    `[Descargar el Acuerdo 062 de 2020](${SPECIAL_ADMISSION_AGREEMENT_DOWNLOAD_URL}) · [Consultar la ficha en el repositorio institucional](${SPECIAL_ADMISSION_AGREEMENT_REPOSITORY_URL})\n\n` +
    `Para confirmar el trámite, consulta a la ${OFFICIAL_ADMISSIONS_OFFICE}: ${OFFICIAL_ADMISSIONS_EMAIL}.`
  );
}

export function getRegistrationSupportAnswer(): string {
  return (
    `Si tienes un problema con tu inscripción, repórtalo a la ${OFFICIAL_ADMISSIONS_OFFICE} escribiendo a ${OFFICIAL_ADMISSIONS_EMAIL}. ` +
    "Indica el programa, la convocatoria, qué estabas intentando hacer y el mensaje de error; no incluyas contraseñas ni códigos de acceso.\n\n" +
    `Si necesitas volver al trámite, usa el [portal oficial de inscripción](${ADMISSIONS_REGISTRATION_URL}).`
  );
}

export function getAdmissionResultsAnswer(): string {
  return getFAQAnswer("q14") ??
    `Consulta los resultados de admisión en el portal oficial: ${ADMISSIONS_REGISTRATION_URL}`;
}

export function getMultipleProgramAnswer(): string {
  return (
    getFAQAnswer("q6") ??
    "En la Universidad de Córdoba (Unicórdoba), cada aspirante puede inscribirse formalmente a un solo programa académico por convocatoria o periodo de admisión."
  );
}

/**
 * Get featured questions for the initial greeting
 */
export function getFeaturedQuestions(): string[] {
  return ADMISSION_FAQ.featured.map((q) => q.question);
}

/**
 * Get featured + FAQ questions combined for selector
 */
export function getAvailableQuestions() {
  return {
    featured: ADMISSION_FAQ.featured.map((q) => ({
      id: q.id,
      question: q.question,
    })),
    faq: ADMISSION_FAQ.faq.map((q) => ({
      id: q.id,
      question: q.question,
    })),
  };
}
