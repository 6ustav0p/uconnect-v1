import OpenAI from "openai";
import { toFile } from "openai/uploads";
import { config } from "../config";
import { logger } from "../utils";

type FileObject = OpenAI.FileObject;

export type VectorStoreFileInfo = {
  id: string;
  createdAt: number;
  status: string;
  usageBytes: number;
  attributes?: Record<string, string | number | boolean> | null;
  lastError?: {
    code: string;
    message: string;
  } | null;
};

export type VectorStoreDocument = {
  id: string;
  filename: string;
  created_at: number;
  bytes: number;
  status: string;
};

export type VectorStoreDocumentsPage = {
  data: VectorStoreDocument[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
};

const VECTOR_STORE_ID = config.openai.vectorStoreId;
const UPLOAD_MAX_ATTEMPTS = 3;

function isConnectionError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (/connection error|fetch failed|socket|econnreset|etimedout/i.test(
      error.message,
    ) ||
      Boolean((error as Error & { cause?: unknown }).cause))
  );
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 404
  );
}

async function withUploadRetry<T>(
  operation: () => Promise<T>,
  operationName: string,
): Promise<T> {
  for (let attempt = 1; attempt <= UPLOAD_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const canRetry = isConnectionError(error) && attempt < UPLOAD_MAX_ATTEMPTS;
      if (!canRetry) throw error;

      const delayMs = attempt * 2000;
      logger.warn(
        `[VectorStore] ${operationName} falló por conexión; reintentando (${attempt + 1}/${UPLOAD_MAX_ATTEMPTS})`,
        { error: error instanceof Error ? error.message : "Error desconocido" },
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error(`[VectorStore] ${operationName} agotó los reintentos.`);
}

export class GptVectorStoreService {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({ apiKey: config.openai.apiKey });
  }

  /**
   * Uploads a file to OpenAI, adds it to the vector store, and polls until processing is complete.
   * @param fileBuffer The file content as a Buffer.
   * @param fileName The name of the file.
   * @param options Optional attributes to set on the vector store file.
   * @returns The completed FileObject.
   */
  async uploadAndPoll(
    fileBuffer: Buffer,
    fileName: string,
    options?: { attributes?: Record<string, string | number | boolean> },
  ): Promise<FileObject> {
    logger.info(`[VectorStore] Uploading file "${fileName}" to OpenAI.`);
    const uploadFile = await toFile(fileBuffer, fileName);
    const file = await withUploadRetry(
      () =>
        this.client.files.create({
          file: uploadFile,
          purpose: "assistants",
        }),
      `subida del archivo "${fileName}"`,
    );
    logger.info(
      `[VectorStore] File uploaded with ID: ${file.id}. Adding to vector store.`,
    );

    const vectorStoreFile = await withUploadRetry(
      () =>
        this.client.vectorStores.files.create(VECTOR_STORE_ID, {
          file_id: file.id,
          attributes: options?.attributes ?? undefined,
        }),
      `asociación del archivo "${fileName}" al Vector Store`,
    );
    logger.info(
      `[VectorStore] File ${file.id} added to store. Polling for completion...`,
    );

    // Poll for completion
    const pollInterval = 5000; // 5 seconds
    const maxAttempts = 24; // 2 minutes
    let attempts = 0;

    while (attempts < maxAttempts) {
      const updatedFile = await this.client.vectorStores.files.retrieve(
        VECTOR_STORE_ID,
        vectorStoreFile.id,
      );

      if (updatedFile.status === "completed") {
        logger.info(`[VectorStore] File ${file.id} processing complete.`);
        // The file object from vector store files retrieve is different, so we get the main one
        return this.client.files.retrieve(file.id);
      }

      if (updatedFile.status === "failed") {
        const errorMessage = updatedFile.last_error?.message || "Unknown error";
        logger.error(`[VectorStore] File ${file.id} processing failed.`, {
          error: errorMessage,
        });
        throw new Error(`File processing failed: ${errorMessage}`);
      }

      attempts++;
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    throw new Error(`File processing timed out for file ID: ${file.id}`);
  }

  /** Lists one cursor-based page of files attached to the vector store. */
  async listFiles(options: {
    after?: string;
    limit?: number;
  } = {}): Promise<VectorStoreDocumentsPage> {
    const limit = options.limit ?? 20;
    logger.info(`[VectorStore] Listing files for store ID: ${VECTOR_STORE_ID}`, {
      after: options.after,
      limit,
    });
    const vectorStoreFiles =
      await this.client.vectorStores.files.list(VECTOR_STORE_ID, {
        after: options.after,
        limit,
        order: "desc",
      });

    const files = await Promise.all(
      vectorStoreFiles.data.map(async (vsFile) => {
        try {
          const file = await this.client.files.retrieve(vsFile.id);
          return {
            id: file.id,
            filename: file.filename,
            created_at: file.created_at,
            bytes: file.bytes,
            status: vsFile.status,
          };
        } catch (error) {
          logger.warn(
            `[VectorStore] Could not retrieve file ${vsFile.id}, it might have been deleted from OpenAI but not the store.`,
            {
              error:
                error instanceof Error ? error.message : "Error desconocido",
            },
          );
          return {
            id: vsFile.id,
            filename: `Archivo sin metadatos (${vsFile.id})`,
            created_at: vsFile.created_at,
            bytes: vsFile.usage_bytes,
            status: vsFile.status,
          };
        }
      }),
    );

    const lastFile =
      vectorStoreFiles.data[vectorStoreFiles.data.length - 1];
    const hasMore = vectorStoreFiles.has_more && Boolean(lastFile);

    return {
      data: files,
      total: files.length,
      hasMore,
      nextCursor: hasMore && lastFile ? lastFile.id : null,
    };
  }

  /**
   * Lists vector store file objects (includes status + attributes).
   */
  async listVectorStoreFiles(): Promise<VectorStoreFileInfo[]> {
    logger.info(
      `[VectorStore] Listing vector store files for store ID: ${VECTOR_STORE_ID}`,
    );
    // La página por defecto del SDK trae ~20 resultados; con más archivos
    // que eso (ya pasamos de 40), un archivo reciente puede quedar fuera
    // de esa primera página. Se itera con el async iterator del SDK, que
    // pagina automáticamente, en vez de leer solo vectorStoreFiles.data.
    const vectorStoreFiles =
      await this.client.vectorStores.files.list(VECTOR_STORE_ID, {
        limit: 100,
      });
    const files: any[] = [];
    for await (const file of vectorStoreFiles) {
      files.push(file);
    }
    return files.map((file: any) => ({
      id: file.id,
      createdAt: file.created_at,
      status: file.status,
      usageBytes: file.usage_bytes,
      attributes: file.attributes ?? null,
      lastError: file.last_error
        ? {
            code: file.last_error.code,
            message: file.last_error.message,
          }
        : null,
    }));
  }

  /**
   * Retrieves the parsed text contents of a vector store file.
   */
  async getVectorStoreFileText(vectorStoreFileId: string): Promise<string> {
    const page = await this.client.vectorStores.files.content(
      VECTOR_STORE_ID,
      vectorStoreFileId,
    );

    const parts = (page.data || [])
      .map((item: any) => (typeof item.text === "string" ? item.text : ""))
      .filter(Boolean);

    return parts.join("\n").trim();
  }

  /**
   * Deletes a file from the vector store and from OpenAI.
   * @param fileId The ID of the file to delete.
   */
  async deleteFile(fileId: string): Promise<void> {
    logger.info(
      `[VectorStore] Deleting file ${fileId} from store ${VECTOR_STORE_ID}.`,
    );
    try {
      await this.client.vectorStores.files.del(VECTOR_STORE_ID, fileId);
      logger.info(
        `[VectorStore] File ${fileId} detached from store. Deleting from OpenAI.`,
      );
    } catch (error) {
      if (!isNotFoundError(error)) {
        logger.error(`[VectorStore] Error detaching file ${fileId}:`, {
          error: error instanceof Error ? error.message : "Error desconocido",
        });
        throw error;
      }
      logger.warn(
        `[VectorStore] File ${fileId} was already absent from the vector store.`,
      );
    }

    try {
      await this.client.files.del(fileId);
      logger.info(`[VectorStore] File ${fileId} deleted successfully.`);
    } catch (error) {
      if (!isNotFoundError(error)) {
        logger.error(`[VectorStore] Error deleting file ${fileId}:`, {
          error: error instanceof Error ? error.message : "Error desconocido",
        });
        throw error;
      }
      logger.warn(`[VectorStore] File ${fileId} was already absent from OpenAI.`);
    }
  }
}

export const gptVectorStoreService = new GptVectorStoreService();
