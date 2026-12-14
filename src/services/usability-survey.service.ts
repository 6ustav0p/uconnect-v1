import { randomUUID } from "crypto";
import {
  UsabilitySurvey,
  USABILITY_CAMPUSES,
  USABILITY_USER_PROFILES,
  type UsabilityCampus,
  type UsabilityUserProfile,
} from "../models/usability-survey.model";

export type UsabilityInterpretation =
  | "Muy alta"
  | "Alta"
  | "Media"
  | "Baja"
  | "Muy baja"
  | "Sin datos";

export type UsabilityDimensionKey =
  | "q1_suitability"
  | "q2_learnability"
  | "q3_operability"
  | "q4_error_protection"
  | "q5_interface_accessibility";

export interface UsabilityDimensionMeta {
  key: UsabilityDimensionKey;
  code: string;
  label: string;
  question: string;
}

export const USABILITY_DIMENSIONS: readonly UsabilityDimensionMeta[] = [
  {
    key: "q1_suitability",
    code: "Q1",
    label: "Adecuación y reconocibilidad",
    question:
      "Comprendí fácilmente el propósito de CORI y los trámites de Admisiones, Registro y Control en los que me puede ayudar.",
  },
  {
    key: "q2_learnability",
    code: "Q2",
    label: "Capacidad de aprendizaje",
    question:
      "Pude interactuar con el chatbot y entender sus respuestas de forma intuitiva, sin necesidad de instrucciones previas.",
  },
  {
    key: "q3_operability",
    code: "Q3",
    label: "Operabilidad",
    question:
      "La conversación fue ágil y las respuestas proporcionadas resolvieron mis dudas de forma directa y útil.",
  },
  {
    key: "q4_error_protection",
    code: "Q4",
    label: "Protección frente a errores",
    question:
      "Cuando escribí una consulta incompleta o fuera del alcance de Admisiones, el asistente manejó la situación claramente sin dar información confusa.",
  },
  {
    key: "q5_interface_accessibility",
    code: "Q5",
    label: "Estética y accesibilidad",
    question:
      "La interfaz del chat es visualmente clara, fácil de leer y cómoda de usar desde mi dispositivo.",
  },
] as const;

export interface UsabilitySurveyInput {
  session_id?: string | null;
  user_profile: UsabilityUserProfile;
  campus?: UsabilityCampus | null;
  q1_suitability: number;
  q2_learnability: number;
  q3_operability: number;
  q4_error_protection: number;
  q5_interface_accessibility: number;
  comments?: string | null;
}

export interface UsabilitySurveyRecord {
  id: string;
  session_id: string | null;
  user_profile: UsabilityUserProfile;
  campus: UsabilityCampus | null;
  q1_suitability: number;
  q2_learnability: number;
  q3_operability: number;
  q4_error_protection: number;
  q5_interface_accessibility: number;
  average_score: number;
  comments: string | null;
  created_at: string;
}

export interface UsabilityDimensionMetric {
  key: UsabilityDimensionKey;
  code: string;
  label: string;
  question: string;
  average: number;
  usabilityIndexPercent: number;
  interpretation: UsabilityInterpretation;
  distribution: Record<"1" | "2" | "3" | "4" | "5", number>;
}

export interface UsabilityMetricsFilters {
  user_profile?: UsabilityUserProfile;
  campus?: UsabilityCampus;
  from?: string;
  to?: string;
}

export interface UsabilityMetricsReport {
  filters: {
    user_profile: UsabilityUserProfile | null;
    campus: UsabilityCampus | null;
    from: string | null;
    to: string | null;
  };
  summary: {
    totalResponses: number;
    overallAverage: number;
    standardDeviation: number;
    usabilityIndexPercent: number;
    interpretation: UsabilityInterpretation;
  };
  dimensions: UsabilityDimensionMetric[];
  responses: UsabilitySurveyRecord[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function interpretUsabilityScore(
  score: number | null,
): UsabilityInterpretation {
  if (score === null || !Number.isFinite(score) || score <= 0) {
    return "Sin datos";
  }
  const rounded = round2(score);
  if (rounded >= 4.21) return "Muy alta";
  if (rounded >= 3.41) return "Alta";
  if (rounded >= 2.61) return "Media";
  if (rounded >= 1.81) return "Baja";
  return "Muy baja";
}

export function calculateUsabilityIndex(average: number): number {
  if (!Number.isFinite(average) || average <= 0) return 0;
  const clamped = Math.min(Math.max(((average - 1) / 4) * 100, 0), 100);
  return round2(clamped);
}

export function computeUsabilityMetrics(
  rawRecords: Array<{
    id: string;
    session_id?: string | null;
    user_profile: UsabilityUserProfile;
    campus?: UsabilityCampus | null;
    q1_suitability: number;
    q2_learnability: number;
    q3_operability: number;
    q4_error_protection: number;
    q5_interface_accessibility: number;
    comments?: string | null;
    created_at: Date | string;
  }>,
  filters: UsabilityMetricsFilters = {},
): UsabilityMetricsReport {
  const responses: UsabilitySurveyRecord[] = rawRecords.map((record) => {
    const avg = round2(
      (record.q1_suitability +
        record.q2_learnability +
        record.q3_operability +
        record.q4_error_protection +
        record.q5_interface_accessibility) /
        5,
    );
    const createdAtIso =
      record.created_at instanceof Date
        ? record.created_at.toISOString()
        : new Date(record.created_at).toISOString();

    return {
      id: record.id,
      session_id: record.session_id ?? null,
      user_profile: record.user_profile,
      campus: record.campus ?? null,
      q1_suitability: record.q1_suitability,
      q2_learnability: record.q2_learnability,
      q3_operability: record.q3_operability,
      q4_error_protection: record.q4_error_protection,
      q5_interface_accessibility: record.q5_interface_accessibility,
      average_score: avg,
      comments: record.comments ?? null,
      created_at: createdAtIso,
    };
  });

  const totalResponses = responses.length;

  const dimensions: UsabilityDimensionMetric[] = USABILITY_DIMENSIONS.map(
    (dim) => {
      const distribution: Record<"1" | "2" | "3" | "4" | "5", number> = {
        "1": 0,
        "2": 0,
        "3": 0,
        "4": 0,
        "5": 0,
      };
      let sum = 0;

      for (const item of responses) {
        const value = item[dim.key];
        sum += value;
        const key = String(value) as "1" | "2" | "3" | "4" | "5";
        if (key in distribution) {
          distribution[key] += 1;
        }
      }

      const average = totalResponses > 0 ? round2(sum / totalResponses) : 0;
      return {
        key: dim.key,
        code: dim.code,
        label: dim.label,
        question: dim.question,
        average,
        usabilityIndexPercent:
          totalResponses > 0 ? calculateUsabilityIndex(average) : 0,
        interpretation:
          totalResponses > 0 ? interpretUsabilityScore(average) : "Sin datos",
        distribution,
      };
    },
  );

  let overallAverage = 0;
  let standardDeviation = 0;
  if (totalResponses > 0) {
    const respondentAverages = responses.map(
      (item) =>
        (item.q1_suitability +
          item.q2_learnability +
          item.q3_operability +
          item.q4_error_protection +
          item.q5_interface_accessibility) /
        5,
    );
    const mean =
      respondentAverages.reduce((acc, value) => acc + value, 0) /
      totalResponses;
    overallAverage = round2(mean);

    if (totalResponses > 1) {
      const variance =
        respondentAverages.reduce(
          (acc, value) => acc + Math.pow(value - mean, 2),
          0,
        ) /
        (totalResponses - 1);
      standardDeviation = round2(Math.sqrt(variance));
    }
  }

  return {
    filters: {
      user_profile: filters.user_profile ?? null,
      campus: filters.campus ?? null,
      from: filters.from ?? null,
      to: filters.to ?? null,
    },
    summary: {
      totalResponses,
      overallAverage,
      standardDeviation,
      usabilityIndexPercent:
        totalResponses > 0 ? calculateUsabilityIndex(overallAverage) : 0,
      interpretation:
        totalResponses > 0
          ? interpretUsabilityScore(overallAverage)
          : "Sin datos",
    },
    dimensions,
    responses,
  };
}

function parseDateBoundary(
  value: string | undefined,
  endOfDay: boolean,
): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    return endOfDay
      ? new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 23, 59, 59, 999))
      : new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 0, 0, 0, 0));
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export class UsabilitySurveyService {
  async createSurvey(
    input: UsabilitySurveyInput,
  ): Promise<UsabilitySurveyRecord> {
    const created = await UsabilitySurvey.create({
      id: randomUUID(),
      session_id: input.session_id?.trim() || null,
      user_profile: input.user_profile,
      campus: input.campus ?? null,
      q1_suitability: input.q1_suitability,
      q2_learnability: input.q2_learnability,
      q3_operability: input.q3_operability,
      q4_error_protection: input.q4_error_protection,
      q5_interface_accessibility: input.q5_interface_accessibility,
      comments: input.comments?.trim() || null,
      created_at: new Date(),
    });

    const average_score = round2(
      (created.q1_suitability +
        created.q2_learnability +
        created.q3_operability +
        created.q4_error_protection +
        created.q5_interface_accessibility) /
        5,
    );

    return {
      id: created.id,
      session_id: created.session_id ?? null,
      user_profile: created.user_profile,
      campus: created.campus ?? null,
      q1_suitability: created.q1_suitability,
      q2_learnability: created.q2_learnability,
      q3_operability: created.q3_operability,
      q4_error_protection: created.q4_error_protection,
      q5_interface_accessibility: created.q5_interface_accessibility,
      average_score,
      comments: created.comments ?? null,
      created_at: created.created_at.toISOString(),
    };
  }

  async getMetrics(
    filters: UsabilityMetricsFilters = {},
  ): Promise<UsabilityMetricsReport> {
    const query: Record<string, unknown> = {};

    if (
      filters.user_profile &&
      USABILITY_USER_PROFILES.includes(filters.user_profile)
    ) {
      query.user_profile = filters.user_profile;
    }

    if (filters.campus && USABILITY_CAMPUSES.includes(filters.campus)) {
      query.campus = filters.campus;
    }

    const fromDate = parseDateBoundary(filters.from, false);
    const toDate = parseDateBoundary(filters.to, true);
    if (fromDate || toDate) {
      const dateQuery: Record<string, Date> = {};
      if (fromDate) dateQuery.$gte = fromDate;
      if (toDate) dateQuery.$lte = toDate;
      query.created_at = dateQuery;
    }

    const docs = await UsabilitySurvey.find(query)
      .sort({ created_at: -1 })
      .lean();

    return computeUsabilityMetrics(docs, filters);
  }
}

export const usabilitySurveyService = new UsabilitySurveyService();
