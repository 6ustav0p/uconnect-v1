/**
 * Herramientas verificadas para el agente CORI.
 * Permiten que CORI consulte fuentes locales y documentales exactas
 * para redactar respuestas completas, cercanas e interactivas sin alucinar.
 */

import { tool } from "@openai/agents";
import { z } from "zod";
import {
  ACADEMIC_CALENDAR_2027_URL,
  ACADEMIC_OFFERING_2027_URL,
  ADMISSIONS_REGISTRATION_URL,
  OFFICIAL_ADMISSIONS_EMAIL,
  OFFICIAL_ADMISSIONS_OFFICE,
  POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL,
  POSTGRADUATE_ACADEMIC_OFFERING_2027_URL,
  getEthnicAdmissionBenefitAnswer,
  getEthnicAdmissionProcessAnswer,
  getGeneralAdmissionRequirementsAnswer,
  getMultipleProgramAnswer,
  getPregradoRegistrationPeriodAnswer,
  getRegistrationCostAndPurchaseAnswer,
  getRegistrationPortalAnswer,
  getRegistrationStepsAnswer,
  getRegistrationSupportAnswer,
} from "../config/admission-faq";
import {
  expandInstitutionalQuery,
  findProgramsByInterestKeywords,
  normalizeText,
} from "../utils";
import { localDataService } from "./local-data.service";

export const academicCatalogTool = tool({
  name: "consultar_programas_y_pensum",
  description:
    "Consulta programas académicos verificados de la Universidad de Córdoba, sus facultades, sedes y pensum (duración, créditos o materias de un semestre), o busca programas afines según intereses del estudiante (por ejemplo: animales, salud, programación, leyes, educación).",
  parameters: z.object({
    program: z.string().nullable(),
    interestQuery: z.string().nullable(),
    semester: z.string().nullable(),
  }),
  execute: async ({ program, interestQuery, semester }) => {
    const allPregrado = localDataService.getProgramas();
    const uniqueNames = [
      ...new Set(allPregrado.map((entry) => entry.prog_nombre)),
    ].sort();

    if (program) {
      const matched = localDataService.findProgramInQuery(program);
      if (!matched) {
        return JSON.stringify({
          found: false,
          message: `No encontré un programa exacto para "${program}" en el catálogo local.`,
          offeringUrl: ACADEMIC_OFFERING_2027_URL,
        });
      }

      const pensum = localDataService.getPensumCompleto(matched.prog_nombre);
      const requestedSemester = semester?.match(/\d+/)?.[0];
      const subjects =
        pensum && requestedSemester
          ? (pensum.semestres[requestedSemester] || []).map((item) => ({
              materia: item.materia,
              codigo: item.codigo_materia,
              creditos: item.creditos,
            }))
          : undefined;

      const firstSubject = pensum
        ? Object.values(pensum.semestres).flat()[0]
        : undefined;
      return JSON.stringify({
        found: true,
        program: matched.prog_nombre,
        faculty: matched.facultad_nombre,
        totalSemesters: pensum ? Object.keys(pensum.semestres).length : null,
        totalCredits: pensum?.creditosTotales ?? null,
        campus: firstSubject?.unid_nombre ?? null,
        shift: pensum?.jornada ?? null,
        ...(subjects ? { semester: requestedSemester, subjects } : {}),
        offeringUrl: ACADEMIC_OFFERING_2027_URL,
      });
    }

    if (interestQuery) {
      const affinityMatches = findProgramsByInterestKeywords(
        interestQuery,
        uniqueNames,
      );
      return JSON.stringify({
        found: affinityMatches.length > 0,
        affinityMatches,
        offeringUrl: ACADEMIC_OFFERING_2027_URL,
      });
    }

    return JSON.stringify({
      found: true,
      totalUndergraduatePrograms: uniqueNames.length,
      programs: uniqueNames,
      campuses: localDataService.getSedes(),
      offeringUrl: ACADEMIC_OFFERING_2027_URL,
    });
  },
});

export const officialFaqTool = tool({
  name: "consultar_faq_institucional",
  description:
    "Obtiene información oficial verificada y enlaces institucionales sobre inscripciones, valor del PIN, pasos, requisitos generales, fechas de pregrado, múltiples programas, soporte de inscripción o beneficios/requisitos de circunscripciones étnicas (Acuerdo 062).",
  parameters: z.object({
    topic: z.enum([
      "costo_pin",
      "portal_inscripcion",
      "pasos_inscripcion",
      "requisitos_generales",
      "fechas_inscripcion_pregrado",
      "multiples_programas",
      "soporte_inscripcion",
      "beneficios_etnicos",
      "requisitos_etnicos",
      "contacto_admisiones",
    ]),
    queryContext: z.string().nullable(),
  }),
  execute: async ({ topic, queryContext }) => {
    const context = queryContext || "";
    switch (topic) {
      case "costo_pin":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getRegistrationCostAndPurchaseAnswer(),
        });
      case "portal_inscripcion":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getRegistrationPortalAnswer(),
        });
      case "pasos_inscripcion":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getRegistrationStepsAnswer(),
        });
      case "requisitos_generales":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getGeneralAdmissionRequirementsAnswer(),
        });
      case "fechas_inscripcion_pregrado":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getPregradoRegistrationPeriodAnswer(),
        });
      case "multiples_programas":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getMultipleProgramAnswer(),
        });
      case "soporte_inscripcion":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getRegistrationSupportAnswer(),
        });
      case "beneficios_etnicos":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getEthnicAdmissionBenefitAnswer(context),
        });
      case "requisitos_etnicos":
        return JSON.stringify({
          source: "admission-faq.ts",
          answer: getEthnicAdmissionProcessAnswer(context),
        });
      case "contacto_admisiones":
      default:
        return JSON.stringify({
          office: OFFICIAL_ADMISSIONS_OFFICE,
          email: OFFICIAL_ADMISSIONS_EMAIL,
          portalUrl: ADMISSIONS_REGISTRATION_URL,
          pregradoCalendarUrl: ACADEMIC_CALENDAR_2027_URL,
          posgradoCalendarUrl: POSTGRADUATE_ACADEMIC_CALENDAR_2027_URL,
          pregradoOfferingUrl: ACADEMIC_OFFERING_2027_URL,
          posgradoOfferingUrl: POSTGRADUATE_ACADEMIC_OFFERING_2027_URL,
        });
    }
  },
});

export interface VectorSearchSnippet {
  filename: string;
  score: number;
  content: string;
}

export function createDocumentSearchTool(
  searchDocuments: (
    query: string,
    academicLevel: "pregrado" | "posgrado" | null,
  ) => Promise<VectorSearchSnippet[]>,
) {
  return tool({
    name: "buscar_documentos_institucionales",
    description:
      "Busca fragmentos adicionales en los documentos oficiales indexados (acuerdos, resoluciones, calendarios, oferta, reglamentos) cuando una pregunta compuesta o seguimiento requiera soporte documental extra.",
    parameters: z.object({
      query: z.string(),
      academicLevel: z.enum(["pregrado", "posgrado"]).nullable(),
    }),
    execute: async ({ query, academicLevel }) => {
      const expandedQuery = expandInstitutionalQuery(query);
      const snippets = await searchDocuments(expandedQuery, academicLevel);
      if (snippets.length === 0) {
        return JSON.stringify({
          found: false,
          message:
            "No se encontraron fragmentos adicionales para esa búsqueda; orienta al usuario sin inventar datos y remite a la Oficina de Admisiones, Registro y Control.",
          office: OFFICIAL_ADMISSIONS_OFFICE,
          email: OFFICIAL_ADMISSIONS_EMAIL,
          portalUrl: ADMISSIONS_REGISTRATION_URL,
        });
      }

      const normalizedQuery = normalizeText(query);
      return JSON.stringify({
        found: true,
        query: normalizedQuery,
        documents: snippets.slice(0, 6),
      });
    },
  });
}
