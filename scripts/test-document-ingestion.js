const assert = require("node:assert/strict");

process.env.MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1/uconnect-test";
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "test-key";
process.env.OPENAI_VECTOR_STORE_ID =
  process.env.OPENAI_VECTOR_STORE_ID || "test-vector-store";

const { documentIngestionService } = require("../dist/services/document-ingestion.service");
const { gptVectorStoreService } = require("../dist/services/gpt-vector-store.service");
const { s3Service } = require("../dist/services/s3.service");
const { textractService } = require("../dist/services/textract.service");

async function main() {
  const uploadedFiles = [];
  const uploadedObjects = [];
  const deletedObjects = [];
  let extractedText =
    "\u0000  CAPÍTULO   UNO\r\n\r\n\r\nRequisitos del grupo";

  s3Service.getPrefix = () => "test-prefix";
  s3Service.putBufferObject = async (key, body, contentType) => {
    uploadedObjects.push({ key, body, contentType });
  };
  s3Service.deleteObject = async (key) => {
    deletedObjects.push(key);
  };
  textractService.extractTextFromS3 = async (key) => ({
    jobId: "test-job",
    text: extractedText,
  });
  gptVectorStoreService.uploadAndPoll = async (buffer, fileName, options) => {
    uploadedFiles.push({ buffer, fileName, options });
    return { id: `file-${uploadedFiles.length}`, filename: fileName };
  };

  const attributes = { kind: "admission", academic_level: "pregrado" };
  const pdfResult = await documentIngestionService.uploadAndPoll(
    Buffer.from("%PDF-1.7"),
    "Acuerdo-062.pdf",
    "application/pdf",
    { attributes },
  );

  assert.equal(pdfResult.processingMethod, "textract-ocr");
  assert.equal(uploadedObjects.length, 1);
  assert.equal(uploadedObjects[0].contentType, "application/pdf");
  assert.equal(uploadedFiles[0].fileName, "Acuerdo-062.ocr.md");
  assert.equal(uploadedFiles[0].options.attributes, attributes);
  assert.match(uploadedFiles[0].buffer.toString("utf-8"), /# Acuerdo 062/);
  assert.match(
    uploadedFiles[0].buffer.toString("utf-8"),
    /CAPÍTULO UNO\n\nRequisitos del grupo/,
  );
  assert.equal(deletedObjects.length, 1);

  const nonPdfResult = await documentIngestionService.uploadAndPoll(
    Buffer.from("# Texto"),
    "guia.md",
    "text/markdown",
  );
  assert.equal(nonPdfResult.processingMethod, "direct");
  assert.equal(uploadedFiles[1].fileName, "guia.md");
  assert.equal(uploadedObjects.length, 1);

  extractedText = "";
  await assert.rejects(
    documentIngestionService.uploadAndPoll(
      Buffer.from("%PDF-1.7"),
      "vacio.pdf",
      "application/pdf",
    ),
    /Textract no pudo extraer texto legible/,
  );
  assert.equal(deletedObjects.length, 2);
  assert.equal(uploadedFiles.length, 2);

  console.log("Ingesta documental: PDF OCR, Markdown y limpieza verificados.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
