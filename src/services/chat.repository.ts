import { Chat, IChat, CacheEntry, ICacheEntry } from "../models";
import { config } from "../config";
import { logger, generateCacheKey } from "../utils";
import { ChatMessage, ChatbotResponse } from "../types";
import { metricsRepository } from "./metrics.repository";

export class ChatRepository {
  private readonly sessions = new Map<
    string,
    { messages: ChatMessage[]; lastActivityAt: number }
  >();
  private readonly sessionIdleTTLms = 30 * 60 * 1000;
  private readonly maxMessagesPerSession = 100;

  // ============================================
  // OPERACIONES DE CHAT
  // ============================================

  /**
   * Crea una sesión en memoria sin persistir su historial en MongoDB.
   */
  async getOrCreateChat(sessionId: string, _userId?: string): Promise<void> {
    this.removeExpiredSessions();
    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, {
        messages: [],
        lastActivityAt: Date.now(),
      });
      logger.debug("Nueva sesión efímera creada", { sessionId });
    }
  }

  /**
   * Agrega un mensaje solo a la sesión efímera en memoria.
   */
  async addMessage(
    sessionId: string,
    role: "user" | "assistant",
    content: string,
    _metadata?: {
      tokensUsed?: { input: number; output: number };
      intent?: string[];
      sources?: string[];
      processingTime?: number;
    },
  ): Promise<void> {
    await this.getOrCreateChat(sessionId);
    const session = this.sessions.get(sessionId)!;
    const message: ChatMessage = {
      role,
      content,
      timestamp: new Date(),
    };
    session.messages.push(message);
    if (session.messages.length > this.maxMessagesPerSession) {
      session.messages.splice(
        0,
        session.messages.length - this.maxMessagesPerSession,
      );
    }
    session.lastActivityAt = Date.now();
    logger.debug("Mensaje agregado al chat", { sessionId, role });
  }

  /**
   * Obtiene el historial activo en memoria; los mensajes nunca se recuperan de MongoDB.
   */
  async getHistory(sessionId: string, limit?: number): Promise<ChatMessage[]> {
    this.removeExpiredSessions();
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    session.lastActivityAt = Date.now();
    return limit ? session.messages.slice(-limit) : [...session.messages];
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
    await Chat.deleteOne({ sessionId });
  }

  /**
   * Obtiene chats recientes de un usuario
   */
  async getUserChats(userId: string, limit = 10): Promise<IChat[]> {
    return Chat.find({ userId })
      .sort({ "metadata.lastActivity": -1 })
      .limit(limit)
      .select("-messages")
      .lean();
  }

  /**
   * Elimina chats antiguos (limpieza)
   */
  async cleanOldChats(daysOld: number): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOld);

    const result = await Chat.deleteMany({
      "metadata.lastActivity": { $lt: cutoffDate },
    });

    logger.info("Chats antiguos eliminados", {
      count: result.deletedCount,
      daysOld,
    });
    return result.deletedCount;
  }

  // ============================================
  // OPERACIONES DE CACHÉ
  // ============================================

  /**
   * Obtiene entrada de caché
   */
  async getCached<T>(key: string): Promise<T | null> {
    const entry = await CacheEntry.findOneAndUpdate(
      { key, expiresAt: { $gt: new Date() } },
      { $inc: { hitCount: 1 } },
      { returnDocument: "after" },
    );

    if (entry) {
      logger.debug("Cache hit", { key, hitCount: entry.hitCount });
      return entry.data as T;
    }

    return null;
  }

  /**
   * Guarda entrada en caché
   */
  async setCache<T>(
    key: string,
    data: T,
    type: "query_result" | "api_response" | "frequent_answer",
    ttlSeconds?: number,
  ): Promise<void> {
    const ttl = ttlSeconds || config.chatbot.cacheTTLSeconds;
    const expiresAt = new Date(Date.now() + ttl * 1000);

    await CacheEntry.findOneAndUpdate(
      { key },
      {
        key,
        type,
        data,
        hitCount: 0,
        createdAt: new Date(),
        expiresAt,
      },
      { upsert: true },
    );

    logger.debug("Cache set", { key, type, ttl });
  }

  /**
   * Obtiene respuestas frecuentes más populares
   */
  async getPopularCachedAnswers(limit = 10): Promise<ICacheEntry[]> {
    return CacheEntry.find({
      type: "frequent_answer",
      expiresAt: { $gt: new Date() },
    })
      .sort({ hitCount: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * Limpia caché expirado manualmente
   */
  async cleanExpiredCache(): Promise<number> {
    const result = await CacheEntry.deleteMany({
      expiresAt: { $lt: new Date() },
    });

    logger.info("Caché expirado eliminado", { count: result.deletedCount });
    return result.deletedCount;
  }

  async invalidateCache(): Promise<number> {
    const result = await CacheEntry.deleteMany({});
    logger.info("Caché invalidado", { count: result.deletedCount });
    return result.deletedCount;
  }

  // ============================================
  // ESTADÍSTICAS
  // ============================================

  /**
   * Obtiene estadísticas generales
   */
  async getStats(): Promise<{
    totalChats: number;
    totalMessages: number;
    totalTokensUsed: number;
    cacheEntries: number;
    cacheHits: number;
    metrics: {
      usage: Awaited<ReturnType<typeof metricsRepository.getUsageSummary>>;
      feedback: Awaited<ReturnType<typeof metricsRepository.getFeedbackSummary>>;
    };
  }> {
    const [cacheStats, usage, feedback] = await Promise.all([
      CacheEntry.aggregate([
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            totalHits: { $sum: "$hitCount" },
          },
        },
      ]),
      metricsRepository.getUsageSummary(),
      metricsRepository.getFeedbackSummary(),
    ]);

    const cache = cacheStats[0] || { count: 0, totalHits: 0 };

    return {
      totalChats: usage.totals.sessions,
      totalMessages:
        usage.totals.questions + usage.totals.assistantResponses,
      totalTokensUsed:
        usage.totals.totalTokensInput + usage.totals.totalTokensOutput,
      cacheEntries: cache.count,
      cacheHits: cache.totalHits,
      metrics: {
        usage,
        feedback,
      },
    };
  }

  /**
   * Obtiene el número total de chats
   */
  async getChatCount(): Promise<number> {
    return Chat.countDocuments();
  }

  private removeExpiredSessions(now = Date.now()): void {
    for (const [sessionId, session] of this.sessions) {
      if (now - session.lastActivityAt >= this.sessionIdleTTLms) {
        this.sessions.delete(sessionId);
      }
    }
  }
}

// Singleton
export const chatRepository = new ChatRepository();
