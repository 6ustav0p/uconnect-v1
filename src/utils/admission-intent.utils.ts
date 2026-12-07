import {
  hasSpecialAdmissionIntent,
  normalizeText,
} from "./text.utils";

const REGISTRATION_CONTEXT =
  /\b(?:inscrip\w*|registro|matricul\w*|portal|pin|pago)\b/;
const REGISTRATION_SUPPORT_SIGNAL =
  /\b(?:problema\w*|inconveniente\w*|error\w*|falla\w*|reclamo\w*|queja\w*|soporte|reportar|reporte|incidente\w*|no puedo|no me deja|no funciona|rechazad[oa]|bloquead[oa]|caid[oa]|no aparece|no carga|no confirma|ayuda|asistencia)\b/;
const REGISTRATION_PORTAL_QUERY =
  /(?:donde|como|cual\s+es|via|enlace|link|liga|portal|pagina)[\s\S]{0,80}(?:inscrib|inscripcion|registro)/;
const REGISTRATION_PURCHASE_QUERY =
  /\b(?:donde|como)\b[\s\S]{0,80}\b(?:compr\w*|pag\w*|adquir\w*|obten\w*|consig\w*)\b|\b(?:comprar|pagar|adquirir|obtener|conseguir)\b|\bvolante(?:\s+de\s+liquidacion)?\b|\bmedio(?:s)?\s+de\s+pago\b/;

export function isRegistrationSupportQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    REGISTRATION_CONTEXT.test(normalizedMessage) &&
    REGISTRATION_SUPPORT_SIGNAL.test(normalizedMessage)
  );
}

export function isStudentProcedureQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return /\bhomolog\w*\b|\bconvalid\w*\b|\breconocim\w*\s+(?:de\s+)?(?:materias|asignaturas|creditos)\b|\bvalidar\s+(?:materias|asignaturas)\b|\btraslad\w*\s+(?:intern[oa]|de\s+programa)\b|\btransferenc\w*\s+extern\w*\b/.test(
    normalizedMessage,
  );
}

export function isRegistrationPortalQuery(message: string): boolean {
  return (
    !hasSpecialAdmissionIntent(message) &&
    !isRegistrationSupportQuery(message) &&
    REGISTRATION_PORTAL_QUERY.test(normalizeText(message))
  );
}

export function isRegistrationPurchaseQuery(message: string): boolean {
  return REGISTRATION_PURCHASE_QUERY.test(normalizeText(message));
}

export function isRegistrationStepsQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    !hasSpecialAdmissionIntent(message) &&
    !isRegistrationSupportQuery(message) &&
    /\b(?:pasos?|proceso|como|que debo hacer|que necesito hacer)\b/.test(
      normalizedMessage,
    ) &&
    /\b(?:inscrib\w*|inscripcion|registro|formulario)\b/.test(
      normalizedMessage,
    )
  );
}

export function isEthnicAdmissionProcessQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    /\b(?:indigena|afro\w*|palenquer\w*|raizal\w*|rrom)\b/.test(
      normalizedMessage,
    ) &&
    /\b(?:requisit\w*|document\w*|soport\w*|pasos?|inscrib\w*|inscripcion|registro|postul\w*|aplic\w*|tramite|presentar)\b/.test(
      normalizedMessage,
    )
  );
}

export function isEthnicAdmissionBenefitQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    /\b(?:indigena|afro\w*|palenquer\w*|raizal\w*|rrom)\b/.test(
      normalizedMessage,
    ) &&
    /\b(?:benefici\w*|exoneraci\w*|cupos?|ayuda(?:s)?|apoyo(?:s)?)\b/.test(
      normalizedMessage,
    )
  );
}

export function isGeneralAdmissionRequirementsQuery(
  message: string,
): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    !hasSpecialAdmissionIntent(message) &&
    !/\bpos(?:t)?grados?\b|\bmaestrias?\b|\bdoctorados?\b|\bespecializacion(?:es)?\b/.test(
      normalizedMessage,
    ) &&
    /\b(?:requisit\w*|document\w*|soport\w*|que necesito|que debo presentar|que piden)\b/.test(
      normalizedMessage,
    ) &&
    /\b(?:ingres\w*|admis\w*|pregrado|aspirant\w*|inscrip\w*)\b/.test(
      normalizedMessage,
    )
  );
}

export function isAcademicOfferingQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  const programTerm =
    "(?:programas?|carreras?|pregrados?|pos(?:t)?grados?|maestrias?|doctorados?|especializaciones?)";

  return (
    /\boferta\s+academica\b/.test(normalizedMessage) ||
    (/\boferta\b|\blistado\s+de\b|\blista\s+de\b|\blistar\b|\benumerar\b/.test(
      normalizedMessage,
    ) &&
      new RegExp(`\\b${programTerm}\\b`).test(normalizedMessage)) ||
    new RegExp(
      `\\b(?:que|cuales)\\s+(?:(?:son|hay)\\s+)?(?:los|las)?\\s*${programTerm}\\b`,
    ).test(normalizedMessage) ||
    new RegExp(
      `\\b${programTerm}\\b[\\s\\S]{0,60}\\b(?:hay|ofrecen?|disponibles?|se\\s+ofertan)\\b`,
    ).test(normalizedMessage) ||
    /\bque\s+(?:puedo\s+)?estudiar\b|\b(?:opciones|alternativas)\s+(?:de\s+)?(?:estudio|programas?)\b/.test(
      normalizedMessage,
    )
  );
}

export function isAcademicCalendarQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    /\bcalendario\b|\bfechas?\b|\bcronogramas?\b|\bplazos?\b|\bperiodos?\b|\binici\w*\b/.test(
      normalizedMessage,
    ) ||
    /\b(?:primer|segundo|tercer|1er|2do|3er)\s+(?:listado|llamado)\b/.test(
      normalizedMessage,
    ) ||
    /\b(?:cuando|hasta\s+cuando|que\s+dia)\b[\s\S]{0,80}\b(?:clases?|semestre|periodo|matricul\w*|inscrip\w*|resultados?|admitidos?|listados?|llamados?|listas?|public\w*|salen?|cierr\w*|abr\w*|empiez\w*|comienz\w*|termin\w*|finaliz\w*|induccion|vacaciones|reintegro|grado|grados|habilitacion(?:es)?|cancelacion|pago|liquidacion)\b/.test(
      normalizedMessage,
    ) ||
    /\b(?:resultados?|admitidos?|listados?|llamados?)\b[\s\S]{0,80}\b(?:public\w*|salen?|fecha|cuando|dia)\b/.test(
      normalizedMessage,
    ) ||
    /\bclases?\b[\s\S]{0,40}\b(?:inician|empiezan|comienzan|terminan|finalizan)\b/.test(
      normalizedMessage,
    )
  );
}

export function isMedicineSpecialAdmissionQuery(message: string): boolean {
  const normalizedMessage = normalizeText(message);
  return (
    /\bmedicina\b(?!\s+veterinaria)|\bmedico\b/.test(normalizedMessage) &&
    /\bcupos?\b|\badmision\b|\bacuerdo\s*(?:no\.?\s*)?(?:062|090|414)\b|\brequisit\w*\b|\bponderacion\b|\bpuntajes?\b|\bsaber\s*11\b|\brural\b|\bminoritar\w*\b|\bcircunscripcion\b/.test(
      normalizedMessage,
    )
  );
}

const ACADEMIC_LEVEL_FOLLOWUP =
  /^(?:pregrado|pregado|posgrado|postgrado|maestria|doctorado|especializacion)$/;

export function normalizeAcademicLevelFollowup(message: string): string {
  const normalizedMessage = normalizeText(message)
    .replace(/^[¿¡\s]+|[?!.¡¿\s]+$/g, "")
    .replace(/^(?:(?:de|es|para)\s+|nivel\s+de\s+)/, "")
    .trim();
  return normalizedMessage === "pregado" ? "pregrado" : normalizedMessage;
}

export function isAcademicLevelFollowup(message: string): boolean {
  return ACADEMIC_LEVEL_FOLLOWUP.test(
    normalizeAcademicLevelFollowup(message),
  );
}

export function isCalendarLevelFollowup(
  message: string,
  pendingQuestion?: string,
): boolean {
  return (
    isAcademicLevelFollowup(message) &&
    Boolean(pendingQuestion && isAcademicCalendarQuery(pendingQuestion))
  );
}
