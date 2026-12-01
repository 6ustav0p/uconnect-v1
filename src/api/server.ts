/**
 * API REST Server para UConnect
 * Expone el chatbot y datos académicos para consumo desde frontend
 */

import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "crypto";
import {
  database,
  chatRepository,
  metricsRepository,
  pepRepository,
  pepParserService,
  pepUploadService,
  gptAgentService,
  gptVectorStoreService,
  documentIngestionService,
  faqService,
  faqKbAdminService,
  localDataService,
} from "../services";
import { config } from "../config";
import {
  isRegistrationPortalQuery,
  isRegistrationSupportQuery,
  hasSpecialAdmissionIntent,
  isAcademicCalendarQuery,
  isMedicineSpecialAdmissionQuery,
  isAcademicLevelFollowup as isAcademicLevelReply,
  isCalendarLevelFollowup,
  isAcademicOfferingQuery,
  isEthnicAdmissionBenefitQuery,
  isEthnicAdmissionProcessQuery,
  isGeneralAdmissionRequirementsQuery,
  isCompoundQuestion,
  isRegistrationPurchaseQuery,
  isRegistrationStepsQuery,
  isStudentProcedureQuery,
  logger,
  normalizeAcademicLevelFollowup,
  normalizeText,
  findLikelyInstitutionalCorrection,
  splitCompoundQuestion,
} from "../utils";
import multer from "multer";
import {
  ADMISSION_GUIDED_QUESTIONS,
  CORI_WELCOME_MESSAGE,
} from "../config/prompts";
import {
  ensureMandatoryAcademicLinks,
  getRegistrationCostAndPurchaseAnswer,
  getRegistrationCostAnswer,
  getRegistrationPortalAnswer,
  getRegistrationSupportAnswer,
} from "../config/admission-faq";
import { createAdminAuthMiddleware } from "./admin-auth";

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const configuredCorsOrigin = process.env.CORS_ORIGIN?.trim();
const CORS_ORIGIN =
  configuredCorsOrigin || (config.env === "production" ? false : "*");

// ============================================
// MIDDLEWARE
// ============================================

// Seguridad básica
app.use(helmet());

// CORS
app.use(
  cors({
    origin: CORS_ORIGIN,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// Parse JSON
app.use(express.json({ limit: "10kb" }));

// Rate limiting para el chat (30 req/min)
const chatLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minuto
  max: 30,
  message: {
    error: true,
    code: "RATE_LIMIT",
    message: "Demasiadas solicitudes. Intenta de nuevo en un minuto.",
  },
});

const ACADEMIC_LEVEL_KEYWORDS =
  /pregrado|pregado|posgrado|postgrado|maestr[ií]a|doctorado|especializaci[oó]n/i;
const PREGRADO_LEVEL_KEYWORDS = /pregrado|pregado/i;
const POSTGRADO_KEYWORDS =
  /posgrado|postgrado|maestr[ií]a|doctorado|especializaci[oó]n/i;
const ACADEMIC_LEVEL_CLARIFICATION =
  /¿?te refieres a pregrado o a posgrado\?/i;
const ACADEMIC_LEVEL_SENSITIVE_QUERY =
  /inscrip|matr[ií]cula|fecha|calendario|clases?|inici\w*|estudiantes?\s+(nuevos?|antiguos?)|cupo|admisi[oó]n|pensum|materias|asignaturas|programas?|carreras?|requisit|costos?|duraci[oó]n/i;
const SPECIAL_ADMISSION_CONTEXT =
  /beneficios?|cupos?\s+(?:especial(?:es)?|poblacional(?:es)?)|comunidades?\s+(?:afro|palenquer|ind[ií]gen)|indios?|desplazad[oa]s?|v[ií]ctimas?|circunscripci[oó]n/i;
const REGISTRATION_COST_QUERY =
  /(?:valor|costo|precio|cuanto|vale)[\s\S]{0,80}\b(?:pin|inscripcion|matricula)\b|\b(?:pin|inscripcion|matricula)\b[\s\S]{0,80}(?:valor|costo|precio|cuanto|vale)|derecho\s+de\s+inscripcion/i;
const ADMISSION_SCORE_QUERY =
  /cu[aá]nto\s+(?:debo|necesito|hay\s+que)\s+sacar|puntajes?\s+(?:de\s+)?referencia|puntaje|icfes|saber\s*11|ponderad|simulador|nota\s+de\s+corte|corte\s+(?:de\s+)?(?:admisi[oó]n|ingreso)?|(?:saqu[eé]|obtuve|tengo)\s+\d{2,3}[\s\S]{0,80}(?:pruebas|pasar|ingresar|entrar)/i;

function isAdmissionScoreQuery(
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

  const cleanedMessage = normalizedMessage.replace(/[.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  const examYearReply =
    /\b20(?:0[6-9]|1\d|2\d)\b/.test(cleanedMessage) &&
    /\b(?:presente|hice|rendi|prueba|examen|periodo|ano)\b/.test(
      cleanedMessage,
    ) &&
    !/\b(?:posgrados?|postgrados?|oferta|convocatoria|calendario|inscripcion(?:es)?)\b/.test(
      cleanedMessage,
    );
  const standaloneYearOrPeriodReply =
    /^(?:(?:la|lo)\s+)?(?:(?:presente|hice|rendi|fue)\s+)?(?:en\s+(?:el\s+)?)?20(?:0[6-9]|1\d|2\d)(?:[-\s]*(?:i|ii))?$/.test(
      cleanedMessage,
    ) ||
    /^(?:fue\s+)?(?:en\s+(?:el\s+)?)?(?:periodo\s+)?(?:i|ii|1|2|primero?|primer\s+periodo|segundo(?:\s+periodo)?)$/.test(
      cleanedMessage,
    );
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
    /^(?:(?:y|ok|si)\s+)?(?:(?:saque|obtuve|tengo|me dio)\s+)?\d{1,3}(?:[.,]\d+)?\s*(?:puntos?)?$/.test(
      cleanedMessage,
    ) ||
    examYearReply ||
    standaloneYearOrPeriodReply ||
    scoreComparisonFollowup
  );
}

function isRegistrationCostQuery(message: string): boolean {
  return REGISTRATION_COST_QUERY.test(normalizeText(message));
}

function hasPregradoAdmissionsContext(
  message: string,
  history: Array<{ role: string; content: string }>,
): boolean {
  if (POSTGRADO_KEYWORDS.test(message)) return false;

  const conversation = history.map((item) => item.content).join("\n");
  return (
    !POSTGRADO_KEYWORDS.test(conversation) &&
    SPECIAL_ADMISSION_CONTEXT.test(conversation)
  );
}

function hasPregradoConversationContext(
  message: string,
  history: Array<{ role: string; content: string }>,
): boolean {
  if (POSTGRADO_KEYWORDS.test(message)) return false;
  const previousUserMessages = history
    .filter((item) => item.role === "user")
    .map((item) => item.content);
  const previousLevel = previousUserMessages
    .reverse()
    .find((content) => ACADEMIC_LEVEL_KEYWORDS.test(content));
  const hasPregradoAcademicTopic = previousUserMessages.some((content) =>
    /pensum|carreras?|programas?|ingenier[ií]a|licenciatura/i.test(content),
  );

  return Boolean(
    PREGRADO_LEVEL_KEYWORDS.test(message) ||
      (previousLevel && PREGRADO_LEVEL_KEYWORDS.test(previousLevel)) ||
      hasPregradoAcademicTopic,
  );
}

function getPendingAcademicLevelQuestion(
  history: Array<{ role: string; content: string }>,
): string | undefined {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (
      item.role !== "assistant" ||
      !ACADEMIC_LEVEL_CLARIFICATION.test(item.content)
    ) {
      continue;
    }

    for (let previousIndex = index - 1; previousIndex >= 0; previousIndex -= 1) {
      const previous = history[previousIndex];
      if (previous.role === "user") return previous.content;
    }
  }

  return undefined;
}

function getChatResponseCacheKey(message: string): string {
  const normalized = normalizeText(message)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `chat-response:v6:${normalized}`;
}

async function invalidateChatResponseCacheSafe(): Promise<void> {
  try {
    await chatRepository.invalidateCache();
  } catch (error) {
    logger.warn("No se pudo invalidar la caché de respuestas", {
      error: (error as Error).message,
    });
  }
}

function needsAcademicLevelClarification(
  message: string,
  history: Array<{ role: string; content: string }>,
): boolean {
  if (isAdmissionScoreQuery(message, history)) return false;
  if (isStudentProcedureQuery(message)) return false;
  if (isRegistrationSupportQuery(message)) return false;
  if (hasSpecialAdmissionIntent(message)) return false;
  if (isRegistrationCostQuery(message)) return false;
  // El producto está orientado a aspirantes y la oferta pública local es de
  // pregrado; una consulta genérica de carreras debe poder resolverse sin
  // bloquearse con una aclaración de nivel.
  if (
    /programas?|carreras?/i.test(message) &&
    !POSTGRADO_KEYWORDS.test(message)
  ) {
    return false;
  }
  if (!ACADEMIC_LEVEL_SENSITIVE_QUERY.test(message)) return false;
  if (ACADEMIC_LEVEL_KEYWORDS.test(message)) return false;
  if (hasPregradoAdmissionsContext(message, history)) return false;
  if (hasPregradoConversationContext(message, history)) return false;

  const previousUserMessages = history
    .filter((item) => item.role === "user")
    .map((item) => item.content);
  if (
    previousUserMessages.some((content) =>
      ACADEMIC_LEVEL_KEYWORDS.test(content),
    )
  ) {
    return false;
  }

  const program = localDataService.buscarProgramaPorKeyword(message);
  if (!program) return true;

  const matchingPrograms = localDataService.getProgramas(program, "");
  return (
    matchingPrograms.length === 0 ||
    matchingPrograms.some((item) =>
      /maestr[ií]a|doctorado|especializaci[oó]n/i.test(item.prog_nombre),
    )
  );
}

// Logging de requests
app.use((req: Request, _res: Response, next: NextFunction) => {
  logger.info(`${req.method} ${req.path}`, {
    query: req.query,
    ip: req.ip,
  });
  next();
});

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB limit
});

// ============================================
// HEALTH CHECK
// ============================================

app.get("/api/health", async (_req: Request, res: Response) => {
  const dbConnected = database.getConnectionStatus();
  const gptConfigured = Boolean(
    config.openai.apiKey && config.openai.vectorStoreId,
  );

  res.json({
    status: dbConnected && gptConfigured ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    services: {
      database: dbConnected ? "connected" : "disconnected",
      gpt: gptConfigured ? "configured" : "unconfigured",
    },
  });
});

function normalizeOptionalId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeMetricsDays(value: unknown, fallback = 30): number {
  if (typeof value !== "string" && typeof value !== "number") {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;

  return Math.min(Math.max(Math.trunc(parsed), 1), 365);
}

function normalizeFeedbackCategory(
  value: unknown,
): import("../models").FeedbackCategory {
  const allowed = new Set([
    "accuracy",
    "clarity",
    "speed",
    "completeness",
    "tone",
    "other",
  ]);

  if (typeof value !== "string") return "other";

  const normalized = value.trim().toLowerCase();
  return allowed.has(normalized) ? (normalized as import("../models").FeedbackCategory) : "other";
}

function parseBooleanLike(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "si", "sí"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return undefined;
}

async function trackConversationTurnSafe(input: {
  sessionId: string;
  userId?: string;
  route: "faq" | "documents" | "general";
  tokensUsed?: { input: number; output: number };
  responseTimeMs?: number;
}) {
  try {
    await metricsRepository.trackConversationTurn(input);
  } catch (error) {
    logger.warn("No se pudieron registrar métricas de conversación", {
      error: (error as Error).message,
      sessionId: input.sessionId,
    });
  }
}

async function ensureSessionMetricsSafe(
  sessionId: string,
  userId?: string,
) {
  try {
    await metricsRepository.ensureSession(sessionId, userId);
  } catch (error) {
    logger.warn("No se pudieron inicializar métricas de sesión", {
      error: (error as Error).message,
      sessionId,
    });
  }
}

async function shouldPromptRatingSafe(sessionId: string): Promise<boolean> {
  try {
    const metric = await metricsRepository.findSessionMetric(sessionId);
    return (
      (metric?.exchangeCount || 0) >= 3 &&
      (metric?.feedbackCount || 0) === 0
    );
  } catch (error) {
    logger.warn("No se pudo verificar el umbral de calificación", {
      error: (error as Error).message,
      sessionId,
    });
    return false;
  }
}

// ============================================
// ESTADÍSTICAS
// ============================================

app.get("/api/stats", async (_req: Request, res: Response) => {
  try {
    const stats = await chatRepository.getStats();
    res.json(stats);
  } catch (error) {
    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo estadísticas",
    });
  }
});

// ============================================
// CHAT ENDPOINTS
// ============================================

// Crear nueva sesión
async function getSuggestedQuestionsSafe(): Promise<string[]> {
  try {
    const featured = await faqService.listByTier("featured");
    const questions = featured
      .map((q) => q.question)
      .filter(Boolean)
      .slice(0, 3);

    return questions.length > 0 ? questions : ADMISSION_GUIDED_QUESTIONS;
  } catch {
    return ADMISSION_GUIDED_QUESTIONS;
  }
}

app.post("/api/chat/session", async (_req: Request, res: Response) => {
  const sessionId = randomUUID();
  const userId = sessionId;
  await chatRepository.getOrCreateChat(sessionId, userId);
  await ensureSessionMetricsSafe(sessionId, userId);
  const suggestedQuestions = await getSuggestedQuestionsSafe();
  res.status(201).json({
    sessionId,
    userId,
    welcomeMessage: CORI_WELCOME_MESSAGE,
    suggestedQuestions,
  });
});

// Enviar mensaje al chat
app.post("/api/chat", chatLimiter, async (req: Request, res: Response) => {
  try {
    const { sessionId, message, userId } = req.body;

    // Validaciones
    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El campo 'message' es requerido",
      });
    }

    if (message.length > 1000) {
      return res.status(400).json({
        error: true,
        code: "MESSAGE_TOO_LONG",
        message: "El mensaje no puede exceder 1000 caracteres",
      });
    }

    const requestedSessionId = normalizeOptionalId(sessionId);
    const requestedUserId = normalizeOptionalId(userId);

    const activeSessionId =
      requestedSessionId || requestedUserId || randomUUID();
    const activeUserId = requestedUserId || activeSessionId;

    await chatRepository.getOrCreateChat(activeSessionId, activeUserId);
    await ensureSessionMetricsSafe(activeSessionId, activeUserId);
    const trimmedMessage = message.trim();
    const startedAt = Date.now();
    const responseMessageId = randomUUID();
    const history = await chatRepository.getHistory(activeSessionId, 50);
    const latestUserMessage = [...history]
      .reverse()
      .find((item) => item.role === "user");
    const pendingAcademicLevelQuestion = getPendingAcademicLevelQuestion(history);
    const isAcademicLevelFollowup =
      Boolean(pendingAcademicLevelQuestion) &&
      isAcademicLevelReply(trimmedMessage);
    const calendarLevelFollowup = isCalendarLevelFollowup(
      trimmedMessage,
      pendingAcademicLevelQuestion,
    );
    const registrationSupportFollowup =
      isAcademicLevelReply(trimmedMessage) &&
      Boolean(
        pendingAcademicLevelQuestion &&
          isRegistrationSupportQuery(pendingAcademicLevelQuestion),
      );
    const registrationSupportQuery =
      isRegistrationSupportQuery(trimmedMessage) ||
      registrationSupportFollowup;
    const studentProcedureLevelFollowup =
      isAcademicLevelReply(trimmedMessage) &&
      Boolean(
        latestUserMessage &&
          isStudentProcedureQuery(latestUserMessage.content),
      );

    if (registrationSupportQuery && !isCompoundQuestion(trimmedMessage)) {
      const supportContext = isRegistrationSupportQuery(trimmedMessage)
        ? trimmedMessage
        : pendingAcademicLevelQuestion || trimmedMessage;
      const supportAnswer = ensureMandatoryAcademicLinks(
        getRegistrationSupportAnswer(),
        supportContext,
      );

      await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
      await chatRepository.addMessage(
        activeSessionId,
        "assistant",
        supportAnswer,
        { sources: ["FAQ"] },
      );
      await trackConversationTurnSafe({
        sessionId: activeSessionId,
        userId: activeUserId,
        route: "faq",
        responseTimeMs: Date.now() - startedAt,
        tokensUsed: { input: 0, output: 0 },
      });

      return res.json({
        sessionId: activeSessionId,
        userId: activeUserId,
        messageId: responseMessageId,
        shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
        response: {
          message: supportAnswer,
          sources: ["FAQ"],
          tokensUsed: { input: 0, output: 0 },
          engine: "local-chat",
          route: "faq",
        },
      });
    }

    const mixedSpecialAdmissionQuery =
      (hasSpecialAdmissionIntent(trimmedMessage) &&
        /inscrip|pin|pago|registro/i.test(normalizeText(trimmedMessage))) ||
      isEthnicAdmissionProcessQuery(trimmedMessage) ||
      isEthnicAdmissionBenefitQuery(trimmedMessage);
    const admissionGuidanceQuery =
      isAcademicCalendarQuery(trimmedMessage) ||
      isMedicineSpecialAdmissionQuery(trimmedMessage) ||
      isStudentProcedureQuery(trimmedMessage) ||
      Boolean(findLikelyInstitutionalCorrection(trimmedMessage)) ||
      /\b(?:sede|campus)\b/.test(normalizeText(trimmedMessage)) ||
      calendarLevelFollowup ||
      isEthnicAdmissionBenefitQuery(trimmedMessage) ||
      isGeneralAdmissionRequirementsQuery(trimmedMessage) ||
      isRegistrationStepsQuery(trimmedMessage) ||
      isAcademicOfferingQuery(trimmedMessage);
    const faqMatch = await faqService.match(trimmedMessage);
    if (
      faqMatch &&
      (faqMatch.score === 1 || faqMatch.score >= 0.9) &&
      !isCompoundQuestion(trimmedMessage) &&
      !isRegistrationCostQuery(trimmedMessage) &&
      !mixedSpecialAdmissionQuery &&
      !admissionGuidanceQuery &&
      !isAdmissionScoreQuery(trimmedMessage, history)
    ) {
      const faqAnswer = ensureMandatoryAcademicLinks(
        faqMatch.answer,
        trimmedMessage,
      );
      await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
      await chatRepository.addMessage(
        activeSessionId,
        "assistant",
        faqAnswer,
        { sources: ["FAQ KB"] },
      );
      await trackConversationTurnSafe({
        sessionId: activeSessionId,
        userId: activeUserId,
        route: "faq",
        responseTimeMs: Date.now() - startedAt,
        tokensUsed: { input: 0, output: 0 },
      });

      return res.json({
        sessionId: activeSessionId,
        userId: activeUserId,
        messageId: responseMessageId,
        shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
        response: {
          message: faqAnswer,
          sources: ["FAQ KB"],
          tokensUsed: { input: 0, output: 0 },
          engine: "local-chat",
          route: "faq",
        },
      });
    }

    const lastUserMessage = latestUserMessage;
    const inheritsPregradoAdmissionsContext = hasPregradoAdmissionsContext(
      trimmedMessage,
      history,
    );
    const inheritsPregradoConversationContext = hasPregradoConversationContext(
      trimmedMessage,
      history,
    );
    const admissionScoreMessage = isAdmissionScoreQuery(
      trimmedMessage,
      history,
    );
    const routedMessage = isAcademicLevelFollowup
      ? `${pendingAcademicLevelQuestion} ${normalizeAcademicLevelFollowup(trimmedMessage)}`
      : studentProcedureLevelFollowup && latestUserMessage
        ? `${latestUserMessage.content} ${normalizeAcademicLevelFollowup(trimmedMessage)}`
      : admissionScoreMessage
        ? trimmedMessage
      : inheritsPregradoAdmissionsContext || inheritsPregradoConversationContext
        ? `${trimmedMessage} pregrado`
      : trimmedMessage;
    const admissionGroupContext = [...history]
      .reverse()
      .find(
        (item) =>
          item.role === "user" &&
          /v[ií]ctima|ind[ií]gena|afro|palenquer|raizal|rrom|deportista|veterano|discapacidad/i.test(
            item.content,
          ),
      )?.content;
    const routedMessageWithAdmissionGroup =
      admissionGroupContext &&
      /requisitos?|documentos?|soportes?|pasos?|inscrib\w*|inscripci[oó]n|registro|postul\w*|aplic\w*|tramite/i.test(
        trimmedMessage,
      )
        ? `${routedMessage}\nContexto del grupo de admisión: ${admissionGroupContext}`
        : routedMessage;
    const hasPostgradoContext =
      POSTGRADO_KEYWORDS.test(routedMessage) ||
      (lastUserMessage ? POSTGRADO_KEYWORDS.test(lastUserMessage.content) : false);

    if (needsAcademicLevelClarification(trimmedMessage, history)) {
      const clarification =
        "¿Te refieres a pregrado o a posgrado? La información puede variar según el nivel académico.";

      await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
      await chatRepository.addMessage(
        activeSessionId,
        "assistant",
        clarification,
        { sources: [] },
      );
      await trackConversationTurnSafe({
        sessionId: activeSessionId,
        userId: activeUserId,
        route: "general",
        responseTimeMs: Date.now() - startedAt,
        tokensUsed: { input: 0, output: 0 },
      });

      return res.json({
        sessionId: activeSessionId,
        userId: activeUserId,
        messageId: responseMessageId,
        shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
        response: {
          message: clarification,
          tokensUsed: { input: 0, output: 0 },
          engine: "local-chat",
          route: "clarification",
        },
      });
    }

    const isRegistrationCostAndPurchaseQuery =
      isRegistrationCostQuery(routedMessage) &&
      isRegistrationPurchaseQuery(routedMessage) &&
      splitCompoundQuestion(routedMessage).length === 2;
    if (
      isRegistrationCostQuery(routedMessage) &&
      (!isCompoundQuestion(routedMessage) ||
        isRegistrationCostAndPurchaseQuery) &&
      !hasPostgradoContext &&
      !hasSpecialAdmissionIntent(routedMessage)
    ) {
      const registrationCostResponse = ensureMandatoryAcademicLinks(
        isRegistrationPurchaseQuery(routedMessage)
          ? getRegistrationCostAndPurchaseAnswer()
          : getRegistrationCostAnswer(),
        routedMessage,
      );

      await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
      await chatRepository.addMessage(
        activeSessionId,
        "assistant",
        registrationCostResponse,
        { sources: ["FAQ"] },
      );
      await trackConversationTurnSafe({
        sessionId: activeSessionId,
        userId: activeUserId,
        route: "faq",
        responseTimeMs: Date.now() - startedAt,
        tokensUsed: { input: 0, output: 0 },
      });

      return res.json({
        sessionId: activeSessionId,
        userId: activeUserId,
        messageId: responseMessageId,
        shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
        response: {
          message: registrationCostResponse,
          sources: ["FAQ"],
          tokensUsed: { input: 0, output: 0 },
          engine: "local-chat",
          route: "faq",
        },
      });
    }

    if (
      isRegistrationPortalQuery(routedMessage) &&
      !isCompoundQuestion(routedMessage) &&
      !hasPostgradoContext &&
      !hasSpecialAdmissionIntent(routedMessage)
    ) {
      const registrationPortalResponse = ensureMandatoryAcademicLinks(
        getRegistrationPortalAnswer(),
        routedMessage,
      );

      await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
      await chatRepository.addMessage(
        activeSessionId,
        "assistant",
        registrationPortalResponse,
        { sources: ["FAQ"] },
      );
      await trackConversationTurnSafe({
        sessionId: activeSessionId,
        userId: activeUserId,
        route: "faq",
        responseTimeMs: Date.now() - startedAt,
        tokensUsed: { input: 0, output: 0 },
      });

      return res.json({
        sessionId: activeSessionId,
        userId: activeUserId,
        messageId: responseMessageId,
        shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
        response: {
          message: registrationPortalResponse,
          sources: ["FAQ"],
          tokensUsed: { input: 0, output: 0 },
          engine: "local-chat",
          route: "faq",
        },
      });
    }

    const cacheKey = getChatResponseCacheKey(routedMessageWithAdmissionGroup);
    const isCampusOrCatalogQuery =
      isAcademicOfferingQuery(routedMessageWithAdmissionGroup) ||
      /\b(?:sede|campus)\b/.test(
        normalizeText(routedMessageWithAdmissionGroup),
      ) ||
      Boolean(
        findLikelyInstitutionalCorrection(routedMessageWithAdmissionGroup),
      );
    const hasDeterministicAdmissionAnswer =
      isEthnicAdmissionBenefitQuery(routedMessageWithAdmissionGroup) ||
      isEthnicAdmissionProcessQuery(routedMessageWithAdmissionGroup) ||
      isGeneralAdmissionRequirementsQuery(routedMessageWithAdmissionGroup) ||
      isRegistrationStepsQuery(routedMessageWithAdmissionGroup) ||
      isMedicineSpecialAdmissionQuery(routedMessageWithAdmissionGroup) ||
      isCampusOrCatalogQuery;
    const canUseChatResponseCache =
      history.length === 0 &&
      cacheKey.length > 14 &&
      !isAdmissionScoreQuery(routedMessageWithAdmissionGroup, history) &&
      !isStudentProcedureQuery(routedMessageWithAdmissionGroup) &&
      !/\b(?:pensum|malla\s+curricular|materias|asignaturas|duraci[oó]n)\b/.test(
        normalizeText(routedMessageWithAdmissionGroup),
      ) &&
      !hasDeterministicAdmissionAnswer;
    if (config.chatbot.cacheEnabled && canUseChatResponseCache) {
      try {
        const cached =
          await chatRepository.getCached<
            Awaited<ReturnType<typeof gptAgentService.processQuery>>
          >(cacheKey);

        if (
          cached &&
          typeof cached.response === "string" &&
          Array.isArray(cached.documents)
        ) {
          const cachedResponse = ensureMandatoryAcademicLinks(
            cached.response,
            routedMessageWithAdmissionGroup,
          );
          await chatRepository.addMessage(
            activeSessionId,
            "user",
            trimmedMessage,
          );
          await chatRepository.addMessage(
            activeSessionId,
            "assistant",
            cachedResponse,
            { sources: cached.documents.map((document) => document.filename) },
          );
          await trackConversationTurnSafe({
            sessionId: activeSessionId,
            userId: activeUserId,
            route: "documents",
            responseTimeMs: Date.now() - startedAt,
            tokensUsed: { input: 0, output: 0 },
          });

          return res.json({
            sessionId: activeSessionId,
            userId: activeUserId,
            messageId: responseMessageId,
            shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
            response: {
              message: cachedResponse,
              engine: "gpt-rag",
              route: "documents",
            },
          });
        }
      } catch (error) {
        logger.warn("No se pudo consultar la caché de respuestas", {
          error: (error as Error).message,
        });
      }
    }

    const gptResult = await gptAgentService.processQuery(
      routedMessageWithAdmissionGroup,
      {
        sessionId: activeSessionId,
        history,
      },
    );
    const responseText = ensureMandatoryAcademicLinks(
      gptResult.response,
      routedMessageWithAdmissionGroup,
    );

    if (config.chatbot.cacheEnabled && canUseChatResponseCache) {
      try {
        await chatRepository.setCache(
          cacheKey,
          { ...gptResult, response: responseText },
          "query_result",
          config.chatbot.chatResponseCacheTTLSeconds,
        );
      } catch (error) {
        logger.warn("No se pudo guardar la respuesta en caché", {
          error: (error as Error).message,
        });
      }
    }

    await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
    await chatRepository.addMessage(
      activeSessionId,
      "assistant",
      responseText,
      {
        sources: gptResult.documents.map((doc) => doc.filename),
      },
    );

    await trackConversationTurnSafe({
      sessionId: activeSessionId,
      userId: activeUserId,
      route: "documents",
      responseTimeMs: Date.now() - startedAt,
      tokensUsed: { input: 0, output: 0 },
    });

    res.json({
      sessionId: activeSessionId,
      userId: activeUserId,
      messageId: responseMessageId,
      shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
      response: {
        message: responseText,
        engine: "gpt-rag",
        route: "documents",
      },
    });
  } catch (error) {
    logger.error("Error en /api/chat", { error: (error as Error).message });

    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error procesando el mensaje. Intenta de nuevo.",
    });
  }
});

// Obtener historial de chat
app.get("/api/chat/:sessionId/history", async (req: Request, res: Response) => {
  try {
    const sessionId = req.params.sessionId as string;
    const limitRaw = Array.isArray(req.query.limit)
      ? req.query.limit[0]
      : req.query.limit;
    const limit = parseInt(limitRaw as string) || 50;

    const messages = await chatRepository.getHistory(sessionId, limit);

    if (!messages || messages.length === 0) {
      return res.status(404).json({
        error: true,
        code: "SESSION_NOT_FOUND",
        message: "Sesión no encontrada o sin mensajes",
      });
    }

    res.json({
      sessionId,
      messages,
    });
  } catch (error) {
    logger.error("Error en /api/chat/:sessionId/history", {
      error: (error as Error).message,
    });

    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo historial",
    });
  }
});

// Finalizar y liberar una sesión efímera.
const deleteChatSessionHandler = async (req: Request, res: Response) => {
  try {
    const sessionParam = Array.isArray(req.params.sessionId)
      ? req.params.sessionId[0]
      : req.params.sessionId;
    const sessionId = String(sessionParam || "").trim();
    if (!sessionId) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El parámetro 'sessionId' es requerido",
      });
    }

    await chatRepository.deleteSession(sessionId);
    await metricsRepository.closeSession(sessionId);

    return res.json({
      message: "Sesión finalizada y liberada correctamente",
    });
  } catch (error) {
    logger.error("Error finalizando sesión", {
      error: (error as Error).message,
    });
    return res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error finalizando sesión",
    });
  }
};

app.delete("/api/chat/session/:sessionId", deleteChatSessionHandler);
app.delete("/api/chat/:sessionId", deleteChatSessionHandler);

const chatFeedbackHandler = async (req: Request, res: Response) => {
  try {
    const sessionParam = req.params.sessionId;
    const sessionId =
      normalizeOptionalId(sessionParam) ||
      normalizeOptionalId(req.body?.sessionId);
    if (!sessionId) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El campo 'sessionId' es requerido",
      });
    }

    const userId = normalizeOptionalId(req.body?.userId);
    const requestedType =
      typeof req.body?.type === "string"
        ? req.body.type.trim().toLowerCase()
        : undefined;
    const reaction =
      requestedType === "thumbs_up" || requestedType === "thumbs_down"
        ? requestedType
        : undefined;
    if (
      requestedType &&
      !["rating", "thumbs", "comment", "thumbs_up", "thumbs_down"].includes(
        requestedType,
      )
    ) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El campo 'type' debe ser rating, thumbs_up o thumbs_down",
      });
    }

    const scoreRaw = req.body?.rating ?? req.body?.score;
    const score =
      typeof scoreRaw === "number"
        ? scoreRaw
        : typeof scoreRaw === "string" && scoreRaw.trim()
          ? Number(scoreRaw)
          : undefined;
    const helpful =
      reaction === "thumbs_up"
        ? true
        : reaction === "thumbs_down"
          ? false
          : parseBooleanLike(req.body?.helpful);
    const resolved = parseBooleanLike(req.body?.resolved) ?? false;
    const comment =
      typeof req.body?.comment === "string"
        ? req.body.comment.trim()
        : undefined;
    const messageId = normalizeOptionalId(req.body?.messageId);
    const query =
      typeof req.body?.query === "string" ? req.body.query.trim() : undefined;
    const response =
      typeof req.body?.response === "string"
        ? req.body.response.trim()
        : undefined;
    const category = normalizeFeedbackCategory(req.body?.category);
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((tag: unknown) => String(tag).trim()).filter(Boolean)
      : [];
    const routeRaw = req.body?.route;
    const providedRoute =
      typeof routeRaw === "string" &&
      ["faq", "documents", "general"].includes(routeRaw.trim().toLowerCase())
        ? (routeRaw.trim().toLowerCase() as "faq" | "documents" | "general")
        : undefined;
    const sessionMetric = await metricsRepository.findSessionMetric(sessionId);
    const route = providedRoute ?? sessionMetric?.lastRoute ?? "general";
    const effectiveUserId = userId || sessionMetric?.userId;
    const isRating = requestedType === "rating" || score !== undefined;

    if (
      reaction &&
      (!messageId || !query || !response)
    ) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message:
          "El feedback puntual requiere 'messageId', 'query' y 'response'",
      });
    }

    if (isRating && (score === undefined || !Number.isInteger(score))) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "La calificación general debe ser un entero de 1 a 5",
      });
    }

    if (isRating && score !== undefined && (score < 1 || score > 5)) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "La calificación general debe estar entre 1 y 5",
      });
    }

    if (isRating && (sessionMetric?.exchangeCount || 0) < 3) {
      return res.status(403).json({
        error: true,
        code: "RATING_NOT_AVAILABLE",
        message:
          "La calificación general se habilita después de al menos tres intercambios efectivos",
      });
    }

    const hasCommentSignal = typeof comment === "string" && comment.length > 0;
    if (
      !isRating &&
      !reaction &&
      typeof helpful !== "boolean" &&
      !hasCommentSignal &&
      typeof req.body?.resolved !== "boolean" &&
      typeof req.body?.resolved !== "string"
    ) {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message:
          "Envía una señal de feedback: 'thumbs_up', 'thumbs_down', 'rating' o 'comment'",
      });
    }

    if (
      (comment && comment.length > 1000) ||
      (query && query.length > 1000) ||
      (response && response.length > 10000)
    ) {
      return res.status(400).json({
        error: true,
        code: "FEEDBACK_TOO_LONG",
        message:
          "El comentario o la consulta exceden 1000 caracteres o la respuesta excede 10000 caracteres",
      });
    }

    const feedback = await metricsRepository.recordFeedback({
      sessionId,
      messageId,
      userId: effectiveUserId,
      route,
      type: reaction ? "thumbs" : isRating ? "rating" : undefined,
      reaction,
      score,
      helpful,
      resolved,
      category,
      comment,
      query,
      response,
      tags,
    });

    return res.status(201).json({
      message: "Feedback registrado correctamente",
      data: feedback,
    });
  } catch (error) {
    logger.error("Error en POST /api/chat/feedback", {
      error: (error as Error).message,
    });
    return res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error registrando feedback",
    });
  }
};

app.post("/api/chat/feedback", chatFeedbackHandler);
app.post("/api/chat/:sessionId/feedback", chatFeedbackHandler);

// ============================================
// FAQ ENDPOINTS (Banco de preguntas)
// ============================================

// Listar preguntas frecuentes disponibles (featured + faq)
app.get("/api/faq/questions", async (req: Request, res: Response) => {
  try {
    const includeArchiveRaw = req.query.includeArchive;
    const includeArchiveValue = Array.isArray(includeArchiveRaw)
      ? includeArchiveRaw[0]
      : includeArchiveRaw;
    const includeArchive =
      includeArchiveValue === undefined
        ? true
        : includeArchiveValue === "true" || includeArchiveValue === "1";

    const [featured, faq, archive] = await Promise.all([
      faqService.listByTier("featured"),
      faqService.listByTier("faq"),
      includeArchive ? faqService.listByTier("archive") : Promise.resolve([]),
    ]);

    res.json(
      includeArchive
        ? {
            featured,
            faq,
            archive,
            total: featured.length + faq.length + archive.length,
          }
        : {
            featured,
            faq,
            total: featured.length + faq.length,
          },
    );
  } catch (error) {
    logger.error("Error en GET /api/faq/questions", {
      error: (error as Error).message,
    });
    res.status(503).json({
      error: true,
      code: "FAQ_KB_UNAVAILABLE",
      message:
        "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
    });
  }
});

// Buscar preguntas frecuentes por texto (retorna top N con score)
app.get("/api/faq/search", async (req: Request, res: Response) => {
  try {
    const q = req.query.q;

    if (!q || typeof q !== "string") {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El parámetro 'q' es requerido",
      });
    }

    if (q.length > 200) {
      return res.status(400).json({
        error: true,
        code: "QUERY_TOO_LONG",
        message: "El parámetro 'q' no puede exceder 200 caracteres",
      });
    }

    const limitRaw = req.query.limit;
    const limit = typeof limitRaw === "string" ? parseInt(limitRaw, 10) : 5;

    const results = await faqService.search(q, limit);

    res.json({
      query: q,
      results,
      total: results.length,
    });
  } catch (error) {
    logger.error("Error en GET /api/faq/search", {
      error: (error as Error).message,
    });

    res.status(503).json({
      error: true,
      code: "FAQ_KB_UNAVAILABLE",
      message:
        "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
    });
  }
});

// Obtener respuesta de una pregunta FAQ por id
app.get("/api/faq/:questionId", async (req: Request, res: Response) => {
  try {
    const { questionId } = req.params;
    const id = Array.isArray(questionId) ? questionId[0] : questionId;

    const faq = await faqService.findById(id);

    if (!faq) {
      return res.status(404).json({
        error: true,
        code: "QUESTION_NOT_FOUND",
        message: `No se encontró respuesta para la pregunta: ${id}`,
      });
    }

    res.json({
      id,
      answer: faq.answer,
      cached: true,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error("Error en GET /api/faq/:questionId", {
      error: (error as Error).message,
    });
    res.status(503).json({
      error: true,
      code: "FAQ_KB_UNAVAILABLE",
      message:
        "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
    });
  }
});

// ============================================
// GPT AGENT ENDPOINT (RAG con OpenAI)
// ============================================

// Enviar mensaje al GPT Agent
app.post("/api/gpt/chat", chatLimiter, async (req: Request, res: Response) => {
  try {
    const { message, sessionId, userId } = req.body;

    // Validaciones
    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: true,
        code: "INVALID_REQUEST",
        message: "El campo 'message' es requerido",
      });
    }

    if (message.length > 1000) {
      return res.status(400).json({
        error: true,
        code: "MESSAGE_TOO_LONG",
        message: "El mensaje no puede exceder 1000 caracteres",
      });
    }

    const requestedSessionId = normalizeOptionalId(sessionId);
    const requestedUserId = normalizeOptionalId(userId);
    const activeSessionId =
      requestedSessionId || requestedUserId || randomUUID();
    const activeUserId = requestedUserId || activeSessionId;
    const trimmedMessage = message.trim();

    await chatRepository.getOrCreateChat(activeSessionId, activeUserId);
    await ensureSessionMetricsSafe(activeSessionId, activeUserId);
    const history = await chatRepository.getHistory(activeSessionId, 10);
    const startedAt = Date.now();
    const responseMessageId = randomUUID();

    // Procesar con GPT Agent
    const result = await gptAgentService.processQuery(trimmedMessage, {
      sessionId: activeSessionId,
      history,
    });

    await chatRepository.addMessage(activeSessionId, "user", trimmedMessage);
    await chatRepository.addMessage(
      activeSessionId,
      "assistant",
      result.response,
      {
        sources: result.documents.map((doc) => doc.filename),
      },
    );

    await trackConversationTurnSafe({
      sessionId: activeSessionId,
      userId: activeUserId,
      route: "documents",
      responseTimeMs: Date.now() - startedAt,
      tokensUsed: { input: 0, output: 0 },
    });

    res.json({
      sessionId: activeSessionId,
      userId: activeUserId,
      messageId: responseMessageId,
      shouldPromptRating: await shouldPromptRatingSafe(activeSessionId),
      response: result.response,
    });
  } catch (error) {
    logger.error("Error en /api/gpt/chat", { error: (error as Error).message });

    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error procesando el mensaje con GPT. Intenta de nuevo.",
    });
  }
});

// Verificar disponibilidad de GPT
app.get("/api/gpt/health", async (_req: Request, res: Response) => {
  try {
    const available = await gptAgentService.isAvailable();
    res.json({
      status: available ? "available" : "unavailable",
      provider: "openai",
    });
  } catch (error) {
    res.status(503).json({
      status: "error",
      provider: "openai",
    });
  }
});

// ============================================
// ADMIN - PEP (Perfil de Programa)
// ============================================

// Proteger todo /api/admin/* (auth + rol admin)
app.use("/api/admin", createAdminAuthMiddleware());

app.get("/api/admin/metrics/usage", async (req: Request, res: Response) => {
  try {
    const days = normalizeMetricsDays(req.query.days, 30);
    const usage = await metricsRepository.getUsageSummary({ days });
    res.json(usage);
  } catch (error) {
    logger.error("Error en GET /api/admin/metrics/usage", {
      error: (error as Error).message,
    });
    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo métricas de uso",
    });
  }
});

app.get("/api/admin/metrics/feedback", async (req: Request, res: Response) => {
  try {
    const days = normalizeMetricsDays(req.query.days, 30);
    const feedback = await metricsRepository.getFeedbackSummary({ days });
    res.json(feedback);
  } catch (error) {
    logger.error("Error en GET /api/admin/metrics/feedback", {
      error: (error as Error).message,
    });
    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo métricas de feedback",
    });
  }
});

app.get("/api/admin/metrics", async (req: Request, res: Response) => {
  try {
    const days = normalizeMetricsDays(req.query.days, 30);
    const overview = await metricsRepository.getOverview({ days });
    res.json(overview);
  } catch (error) {
    logger.error("Error en GET /api/admin/metrics", {
      error: (error as Error).message,
    });
    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo métricas",
    });
  }
});

// Parser JSON más grande solo para admin
const adminJsonParser = express.json({ limit: "500kb" });

// Parser para FAQ admin (respuestas pueden ser largas)
const adminFaqJsonParser = express.json({ limit: "200kb" });

// Crear o actualizar PEP (texto plano -> parseado a JSON)
app.post(
  "/api/admin/pep",
  adminJsonParser,
  async (req: Request, res: Response) => {
    try {
      const { programaId, programaNombre, contenido } = req.body;

      // Validaciones
      if (!programaId || typeof programaId !== "string") {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'programaId' es requerido",
        });
      }

      if (!programaNombre || typeof programaNombre !== "string") {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'programaNombre' es requerido",
        });
      }

      if (!contenido || typeof contenido !== "string") {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'contenido' (texto plano del PEP) es requerido",
        });
      }

      // Parsear texto a JSON
      const pepProfile = pepParserService.parse(
        contenido,
        programaId,
        programaNombre,
      );

      // Guardar en MongoDB
      const saved = await pepRepository.upsert(pepProfile);
      await invalidateChatResponseCacheSafe();

      logger.info("PEP guardado", {
        programaId,
        programaNombre,
      });

      res.status(201).json({
        message: "PEP guardado correctamente",
        data: saved,
      });
    } catch (error) {
      logger.error("Error en POST /api/admin/pep", {
        error: (error as Error).message,
      });

      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error guardando PEP",
      });
    }
  },
);

// Obtener PEP por programaId
app.get("/api/admin/pep/:programaId", async (req: Request, res: Response) => {
  try {
    const { programaId } = req.params;

    // Asegurar que programaId sea string
    const id = Array.isArray(programaId) ? programaId[0] : programaId;
    const pep = await pepRepository.findByProgramaId(id);

    if (!pep) {
      return res.status(404).json({
        error: true,
        code: "PEP_NOT_FOUND",
        message: `No existe PEP para el programa: ${programaId}`,
      });
    }

    res.json({ data: pep });
  } catch (error) {
    logger.error("Error en GET /api/admin/pep/:programaId", {
      error: (error as Error).message,
    });

    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo PEP",
    });
  }
});

// Listar todos los PEPs
app.get("/api/admin/peps", async (_req: Request, res: Response) => {
  try {
    const peps = await pepRepository.findAll();

    res.json({
      data: peps,
      total: peps.length,
    });
  } catch (error) {
    logger.error("Error en GET /api/admin/peps", {
      error: (error as Error).message,
    });

    res.status(500).json({
      error: true,
      code: "INTERNAL_ERROR",
      message: "Error obteniendo PEPs",
    });
  }
});

// Eliminar PEP
app.delete(
  "/api/admin/pep/:programaId",
  async (req: Request, res: Response) => {
    try {
      const { programaId } = req.params;

      // Asegurar que programaId sea string
      const id = Array.isArray(programaId) ? programaId[0] : programaId;
      const deleted = await pepRepository.deleteByProgramaId(id);

      if (!deleted) {
        return res.status(404).json({
          error: true,
          code: "PEP_NOT_FOUND",
          message: `No existe PEP para el programa: ${programaId}`,
        });
      }

      logger.info("PEP eliminado", { programaId });
      await invalidateChatResponseCacheSafe();

      res.json({
        message: "PEP eliminado correctamente",
      });
    } catch (error) {
      logger.error("Error en DELETE /api/admin/pep/:programaId", {
        error: (error as Error).message,
      });

      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error eliminando PEP",
      });
    }
  },
);

// ============================================
// ADMIN - PEP UPLOADS (Textract + S3)
// ============================================

// Inicializar carga masiva (genera URLs pre-firmadas)
app.post(
  "/api/admin/pep-uploads/init",
  adminJsonParser,
  async (req: Request, res: Response) => {
    try {
      const { files } = req.body;

      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'files' debe ser un array con al menos 1 archivo",
        });
      }

      for (const file of files) {
        if (!file?.fileName || !file?.contentType) {
          return res.status(400).json({
            error: true,
            code: "INVALID_REQUEST",
            message: "Cada archivo debe incluir 'fileName' y 'contentType'",
          });
        }
      }

      const result = await pepUploadService.initUpload(files);

      res.status(201).json({
        message: "Upload inicializado",
        data: result,
      });
    } catch (error) {
      logger.error("Error en POST /api/admin/pep-uploads/init", {
        error: (error as Error).message,
      });

      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error inicializando upload",
      });
    }
  },
);

// Completar carga masiva (asigna programaId y dispara procesamiento)
app.post(
  "/api/admin/pep-uploads/complete",
  adminJsonParser,
  async (req: Request, res: Response) => {
    try {
      const { uploadId, mappings } = req.body;

      if (!uploadId || typeof uploadId !== "string") {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'uploadId' es requerido",
        });
      }

      if (!Array.isArray(mappings) || mappings.length === 0) {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El campo 'mappings' debe ser un array con al menos 1 item",
        });
      }

      const upload = await pepUploadService.completeUpload(uploadId, mappings);

      res.json({
        message: "Procesamiento iniciado",
        data: upload,
      });
    } catch (error) {
      logger.error("Error en POST /api/admin/pep-uploads/complete", {
        error: (error as Error).message,
      });

      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error completando upload",
      });
    }
  },
);

// Consultar estado de carga masiva
app.get(
  "/api/admin/pep-uploads/:uploadId",
  async (req: Request, res: Response) => {
    try {
      const { uploadId } = req.params;

      // Asegurar que uploadId sea string
      const id = Array.isArray(uploadId) ? uploadId[0] : uploadId;
      const upload = await pepUploadService.getUpload(id);

      if (!upload) {
        return res.status(404).json({
          error: true,
          code: "UPLOAD_NOT_FOUND",
          message: `No existe upload con ID: ${uploadId}`,
        });
      }

      res.json({ data: upload });
    } catch (error) {
      logger.error("Error en GET /api/admin/pep-uploads/:uploadId", {
        error: (error as Error).message,
      });

      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error obteniendo estado del upload",
      });
    }
  },
);

// ============================================
// ADMIN - GPT VECTOR STORE
// ============================================

// ============================================
// ADMIN - FAQ KB (CRUD)
// ============================================

// Obtener el KB actual (entries) + metadata del archivo seleccionado
app.get("/api/admin/faq-kb", async (req: Request, res: Response) => {
  try {
    const forceRefreshRaw = req.query.forceRefresh;
    const forceRefreshValue = Array.isArray(forceRefreshRaw)
      ? forceRefreshRaw[0]
      : forceRefreshRaw;
    const forceRefresh =
      forceRefreshValue === "true" || forceRefreshValue === "1";

    const kb = await faqKbAdminService.getKb({ forceRefresh });
    res.json(kb);
  } catch (error) {
    logger.error("Error en GET /api/admin/faq-kb", {
      error: (error as Error).message,
    });

    res.status(503).json({
      error: true,
      code: "FAQ_KB_UNAVAILABLE",
      message:
        "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
    });
  }
});

// Crear una nueva FAQ entry (sube un KB nuevo)
app.post(
  "/api/admin/faq-kb/entries",
  adminFaqJsonParser,
  async (req: Request, res: Response) => {
    try {
      const { tier, category, question, questions, answer, id, source } =
        req.body || {};

      const created = await faqKbAdminService.createEntry({
        id,
        tier,
        category,
        question,
        questions,
        answer,
        source,
      });
      await invalidateChatResponseCacheSafe();

      res.status(201).json({
        message: "FAQ creada correctamente",
        file: created.file,
        entry: created.entry,
      });
    } catch (error) {
      const message = (error as Error).message;
      logger.error("Error en POST /api/admin/faq-kb/entries", {
        error: message,
      });

      // Errores de validación/negocio -> 400
      const isValidation =
        message.includes("requerido") ||
        message.includes("Debe") ||
        message.includes("debe") ||
        message.includes("Ya existe") ||
        message.includes("tier");

      res.status(isValidation ? 400 : 503).json({
        error: true,
        code: isValidation ? "INVALID_REQUEST" : "FAQ_KB_UNAVAILABLE",
        message: isValidation
          ? message
          : "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
      });
    }
  },
);

// Actualizar una FAQ entry por id (sube un KB nuevo)
app.patch(
  "/api/admin/faq-kb/entries/:id",
  adminFaqJsonParser,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const safeId = Array.isArray(id) ? id[0] : id;

      const { tier, category, question, questions, answer, source, isActive } =
        req.body || {};

      const updated = await faqKbAdminService.updateEntry(safeId, {
        tier,
        category,
        question,
        questions,
        answer,
        source,
        isActive,
      });
      await invalidateChatResponseCacheSafe();

      res.json({
        message: "FAQ actualizada correctamente",
        file: updated.file,
        entry: updated.entry,
      });
    } catch (error) {
      const message = (error as Error).message;
      logger.error("Error en PATCH /api/admin/faq-kb/entries/:id", {
        error: message,
      });

      const isNotFound = message.includes("No existe una FAQ");
      const isValidation =
        isNotFound ||
        message.includes("requerido") ||
        message.includes("Debe") ||
        message.includes("debe") ||
        message.includes("tier");

      if (isNotFound) {
        return res.status(404).json({
          error: true,
          code: "QUESTION_NOT_FOUND",
          message,
        });
      }

      res.status(isValidation ? 400 : 503).json({
        error: true,
        code: isValidation ? "INVALID_REQUEST" : "FAQ_KB_UNAVAILABLE",
        message: isValidation
          ? message
          : "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
      });
    }
  },
);

// Eliminar una FAQ entry por id (soft delete: isActive=false; sube un KB nuevo)
app.delete(
  "/api/admin/faq-kb/entries/:id",
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const safeId = Array.isArray(id) ? id[0] : id;
      await faqKbAdminService.deleteEntry(safeId);
      await invalidateChatResponseCacheSafe();
      res.status(204).send();
    } catch (error) {
      const message = (error as Error).message;
      logger.error("Error en DELETE /api/admin/faq-kb/entries/:id", {
        error: message,
      });

      const isNotFound = message.includes("No existe una FAQ");
      if (isNotFound) {
        return res.status(404).json({
          error: true,
          code: "QUESTION_NOT_FOUND",
          message,
        });
      }

      res.status(503).json({
        error: true,
        code: "FAQ_KB_UNAVAILABLE",
        message:
          "Banco de preguntas no disponible. Verifica configuración de OpenAI y el archivo FAQ KB en el Vector Store.",
      });
    }
  },
);

// Listar vector store files (incluye status + attributes)
app.get(
  "/api/admin/vector-store/vector-files",
  async (_req: Request, res: Response) => {
    try {
      const files = await gptVectorStoreService.listVectorStoreFiles();
      res.json({
        data: files,
        total: files.length,
      });
    } catch (error) {
      logger.error("Error en GET /api/admin/vector-store/vector-files", {
        error: (error as Error).message,
      });
      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error listando vector store files",
      });
    }
  },
);

// Listar archivos en el Vector Store
app.get(
  "/api/admin/vector-store/files",
  async (req: Request, res: Response) => {
    try {
      const limitRaw = req.query.limit;
      const parsedLimit =
        typeof limitRaw === "string" ? Number(limitRaw) : 20;
      if (
        (limitRaw !== undefined &&
          (typeof limitRaw !== "string" ||
            !Number.isInteger(parsedLimit) ||
            parsedLimit < 1))
      ) {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El parámetro limit debe ser un entero positivo.",
        });
      }

      const afterRaw = req.query.after;
      if (afterRaw !== undefined && typeof afterRaw !== "string") {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message: "El parámetro after debe ser un cursor de texto.",
        });
      }

      const page = await gptVectorStoreService.listFiles({
        limit: Math.min(parsedLimit, 100),
        after:
          typeof afterRaw === "string" && afterRaw.trim()
            ? afterRaw.trim()
            : undefined,
      });
      res.json(page);
    } catch (error) {
      logger.error("Error en GET /api/admin/vector-store/files", {
        error: (error as Error).message,
      });
      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error listando archivos del Vector Store",
      });
    }
  },
);

// Subir un archivo al Vector Store
app.post(
  "/api/admin/vector-store/files",
  upload.single("file"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: true,
          code: "INVALID_REQUEST",
          message:
            "No se ha subido ningún archivo. Asegúrate de usar el campo 'file'.",
        });
      }

      const kindRaw = req.query.kind ?? req.body.kind;
      const kindValue = Array.isArray(kindRaw) ? kindRaw[0] : kindRaw;
      const kind = typeof kindValue === "string" ? kindValue.trim() : "";
      const academicLevelRaw = req.query.academicLevel ?? req.body.academicLevel;
      const academicLevelValue = Array.isArray(academicLevelRaw)
        ? academicLevelRaw[0]
        : academicLevelRaw;
      const academicLevel =
        academicLevelValue === "pregrado" ||
        academicLevelValue === "posgrado" ||
        academicLevelValue === "general"
          ? academicLevelValue
          : "";

      const attributes = {
        ...(kind ? { kind } : {}),
        ...(academicLevel ? { academic_level: academicLevel } : {}),
      };

      const ingestionResult = await documentIngestionService.uploadAndPoll(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        Object.keys(attributes).length > 0 ? { attributes } : undefined,
      );
      await invalidateChatResponseCacheSafe();

      res.status(201).json({
        message:
          ingestionResult.processingMethod === "textract-ocr"
            ? "PDF convertido a Markdown con OCR y procesado correctamente."
            : "Archivo subido y procesado correctamente.",
        kind: kind || undefined,
        academicLevel: academicLevel || undefined,
        processingMethod: ingestionResult.processingMethod,
        data: ingestionResult.file,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Error desconocido";
      logger.error("Error en POST /api/admin/vector-store/files", {
        error: errorMessage,
      });
      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: `Error subiendo archivo al Vector Store: ${errorMessage}`,
      });
    }
  },
);

// Eliminar un archivo del Vector Store
app.delete(
  "/api/admin/vector-store/files/:fileId",
  async (req: Request, res: Response) => {
    try {
      const { fileId } = req.params;
      const id = Array.isArray(fileId) ? fileId[0] : fileId;
      await gptVectorStoreService.deleteFile(id);
      await invalidateChatResponseCacheSafe();
      res.status(204).send();
    } catch (error) {
      logger.error("Error en DELETE /api/admin/vector-store/files/:fileId", {
        error: (error as Error).message,
      });
      res.status(500).json({
        error: true,
        code: "INTERNAL_ERROR",
        message: "Error eliminando archivo del Vector Store.",
      });
    }
  },
);

// ============================================
// 404 HANDLER
// ============================================

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: true,
    code: "NOT_FOUND",
    message: "Endpoint no encontrado",
  });
});

// ============================================
// ERROR HANDLER
// ============================================

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logger.error("Error no manejado", { error: err.message, stack: err.stack });

  res.status(500).json({
    error: true,
    code: "INTERNAL_ERROR",
    message: "Error interno del servidor",
  });
});

// ============================================
// INICIAR SERVIDOR
// ============================================

async function startServer() {
  try {
    console.log("\n🚀 Iniciando CORI API Server...\n");

    // Inicializar conexión a MongoDB para repositorios de chat/FAQ.
    await database.connect();
    await pepUploadService.recoverInterruptedUploads();

    // Iniciar servidor HTTP
    app.listen(PORT, () => {
      console.log(`
🎓 ========================================
   UCONNECT API - Universidad de Córdoba
========================================

✅ Servidor corriendo en: http://localhost:${PORT}
📚 Chat y FAQ: vector store + GPT

Endpoints disponibles:
  POST   /api/chat              - Enviar mensaje al chat GPT + vector store
  POST   /api/chat/session      - Crear nueva sesión
  GET    /api/chat/:id/history  - Historial de chat
  DELETE /api/chat/:id          - Finalizar sesión

FAQ (Preguntas Frecuentes Cacheadas):
  GET    /api/faq/questions     - Listar preguntas (featured + selector)
  GET    /api/faq/search        - Buscar preguntas por texto
  GET    /api/faq/:id           - Obtener respuesta cacheada

GPT Agent (OpenAI RAG):
  POST   /api/gpt/chat          - Enviar mensaje al GPT Agent
  GET    /api/gpt/health        - Estado del servicio GPT
  
Admin:
  GET    /api/stats             - Estadísticas
  GET    /api/health            - Health check
  POST   /api/admin/pep         - Crear/actualizar PEP
  GET    /api/admin/faq-kb       - Ver KB (admin)
  POST   /api/admin/faq-kb/entries - Crear FAQ (admin)
  PATCH  /api/admin/faq-kb/entries/:id - Editar FAQ (admin)
  DELETE /api/admin/faq-kb/entries/:id - Eliminar FAQ (admin)
  POST   /api/admin/vector-store/files - Subir documento
  GET    /api/admin/vector-store/files - Listar documentos
  DELETE /api/admin/vector-store/files/:id - Eliminar documento

CORS habilitado para: ${CORS_ORIGIN === false ? "deshabilitado" : CORS_ORIGIN}
      `);
    });

    // Graceful shutdown
    process.on("SIGINT", async () => {
      console.log("\n\n⏳ Cerrando servidor...");
      await database.disconnect();
      process.exit(0);
    });

    process.on("SIGTERM", async () => {
      await database.disconnect();
      process.exit(0);
    });
  } catch (error) {
    logger.error("Error iniciando servidor", {
      error: (error as Error).message,
    });
    process.exit(1);
  }
}

// Ejecutar si es el archivo principal
startServer();

export { app };
