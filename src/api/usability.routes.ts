import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import {
  USABILITY_CAMPUSES,
  USABILITY_USER_PROFILES,
  type UsabilityCampus,
  type UsabilityUserProfile,
} from "../models/usability-survey.model";
import { usabilitySurveyService } from "../services/usability-survey.service";
import { createAdminAuthMiddleware } from "./admin-auth";
import { logger } from "../utils";

const likertScoreSchema = z.number().int().min(1).max(5);

const createUsabilitySurveySchema = z.object({
  session_id: z.string().trim().max(128).optional().nullable(),
  user_profile: z.enum(USABILITY_USER_PROFILES),
  campus: z
    .union([z.enum(USABILITY_CAMPUSES), z.literal(""), z.null()])
    .optional()
    .transform((value) => (value ? (value as UsabilityCampus) : null)),
  q1_suitability: likertScoreSchema,
  q2_learnability: likertScoreSchema,
  q3_operability: likertScoreSchema,
  q4_error_protection: likertScoreSchema,
  q5_interface_accessibility: likertScoreSchema,
  comments: z
    .string()
    .trim()
    .max(500, "El comentario no puede superar los 500 caracteres.")
    .optional()
    .nullable()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

const surveySubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: true,
    code: "RATE_LIMIT",
    message:
      "Has enviado demasiadas evaluaciones en poco tiempo. Intenta nuevamente más tarde.",
  },
});

function parseOptionalProfile(value: unknown): UsabilityUserProfile | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return (USABILITY_USER_PROFILES as readonly string[]).includes(trimmed)
    ? (trimmed as UsabilityUserProfile)
    : undefined;
}

function parseOptionalCampus(value: unknown): UsabilityCampus | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return (USABILITY_CAMPUSES as readonly string[]).includes(trimmed)
    ? (trimmed as UsabilityCampus)
    : undefined;
}

function parseOptionalDateString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function createUsabilityRouter(): Router {
  const router = Router();
  const adminAuth = createAdminAuthMiddleware();

  router.post(
    "/survey",
    surveySubmitLimiter,
    async (req: Request, res: Response) => {
      try {
        const parsed = createUsabilitySurveySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: true,
            code: "VALIDATION_ERROR",
            message:
              "Datos de evaluación inválidos. Verifica que las 5 preguntas tengan un puntaje entero entre 1 y 5 y que el perfil sea válido.",
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const saved = await usabilitySurveyService.createSurvey(parsed.data);

        logger.info("Encuesta de usabilidad ISO/IEC 25010 registrada", {
          id: saved.id,
          user_profile: saved.user_profile,
          campus: saved.campus,
          average_score: saved.average_score,
        });

        res.status(201).json({
          success: true,
          data: saved,
        });
      } catch (error) {
        logger.error("Error en POST /api/usability/survey", {
          error: (error as Error).message,
        });
        res.status(500).json({
          error: true,
          code: "USABILITY_SURVEY_ERROR",
          message: "No se pudo guardar la evaluación de usabilidad.",
        });
      }
    },
  );

  router.get("/metrics", adminAuth, async (req: Request, res: Response) => {
    try {
      const user_profile = parseOptionalProfile(req.query.user_profile);
      const campus = parseOptionalCampus(req.query.campus);
      const from = parseOptionalDateString(
        req.query.from ?? req.query.startDate,
      );
      const to = parseOptionalDateString(req.query.to ?? req.query.endDate);

      const report = await usabilitySurveyService.getMetrics({
        user_profile,
        campus,
        from,
        to,
      });

      res.json(report);
    } catch (error) {
      logger.error("Error en GET /api/usability/metrics", {
        error: (error as Error).message,
      });
      res.status(500).json({
        error: true,
        code: "USABILITY_METRICS_ERROR",
        message: "No se pudieron calcular las métricas de usabilidad.",
      });
    }
  });

  return router;
}
