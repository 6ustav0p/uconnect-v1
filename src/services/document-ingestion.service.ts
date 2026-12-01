import { randomUUID } from "crypto";
import OpenAI from "openai";
import { cleanExtractedDocumentText, logger } from "../utils";
import { gptVectorStoreService } from "./gpt-vector-store.service";
import { s3Service } from "./s3.service";
import { textractService } from "./textract.service";

type VectorStoreUploadOptions = {
  attributes?: Record<string, string | number | boolean>;
};

type UploadResult = {
  file: OpenAI.FileObject;
  processingMethod: "direct" | "textract-ocr";
};

export class DocumentIngestionService {
  private isPdf(fileName: string, contentType: string): boolean {
    return (
      /\.pdf$/i.test(fileName) ||
      contentType.split(";")[0].trim().toLowerCase() === "application/pdf"
    );
  }

  private sanitizeFileName(fileName: string): string {
    return fileName.replace(/[^a-zA-Z0-9._-]/g, "_") || "document.pdf";
  }

  private buildOcrMarkdown(fileName: string, text: string): string {
    const title = fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");
    return [
      `# ${title}`,
      "",
      `Documento fuente: ${fileName}`,
      "Formato: PDF",
      "Extracción: OCR con AWS Textract",
      "",
      text,
      "",
    ].join("\n");
  }

  async uploadAndPoll(
    fileBuffer: Buffer,
    fileName: string,
    contentType: string,
    options?: VectorStoreUploadOptions,
  ): Promise<UploadResult> {
    if (!this.isPdf(fileName, contentType)) {
      return {
        file: await gptVectorStoreService.uploadAndPoll(
          fileBuffer,
          fileName,
          options,
        ),
        processingMethod: "direct",
      };
    }

    const safeFileName = this.sanitizeFileName(fileName);
    const s3Key = `${s3Service.getPrefix()}/admin-document-ocr/${randomUUID()}/${safeFileName}`;
    let cleanupRequired = false;

    try {
      cleanupRequired = true;
      await s3Service.putBufferObject(s3Key, fileBuffer, "application/pdf");
      const { text } = await textractService.extractTextFromS3(s3Key);
      const cleanedText = cleanExtractedDocumentText(text);
      if (!cleanedText) {
        throw new Error(
          `AWS Textract no pudo extraer texto legible del PDF "${safeFileName}".`,
        );
      }

      const markdown = this.buildOcrMarkdown(safeFileName, cleanedText);
      const markdownFileName = `${safeFileName.replace(/\.pdf$/i, "")}.ocr.md`;
      return {
        file: await gptVectorStoreService.uploadAndPoll(
          Buffer.from(markdown, "utf-8"),
          markdownFileName,
          options,
        ),
        processingMethod: "textract-ocr",
      };
    } finally {
      if (cleanupRequired) {
        try {
          await s3Service.deleteObject(s3Key);
        } catch (error) {
          logger.warn("No se pudo eliminar el PDF temporal de S3", {
            s3Key,
            error: error instanceof Error ? error.message : "Error desconocido",
          });
        }
      }
    }
  }
}

export const documentIngestionService = new DocumentIngestionService();
