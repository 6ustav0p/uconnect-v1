const assert = require("node:assert/strict");

process.env.MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1/uconnect-test";
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "test-key";
process.env.OPENAI_VECTOR_STORE_ID =
  process.env.OPENAI_VECTOR_STORE_ID || "test-vector-store";

const {
  GptVectorStoreService,
} = require("../dist/services/gpt-vector-store.service");

async function main() {
  const service = new GptVectorStoreService();
  const requests = [];
  const deleteCalls = [];
  const pages = {
    first: {
      data: [
        {
          id: "file-new",
          status: "completed",
          created_at: 20,
          usage_bytes: 200,
        },
        {
          id: "file-old",
          status: "completed",
          created_at: 10,
          usage_bytes: 100,
        },
      ],
      has_more: true,
    },
    older: { data: [], has_more: false },
  };

  service.client = {
    vectorStores: {
      files: {
        list: async (_vectorStoreId, params) => {
          requests.push(params);
          return params.after ? pages.older : pages.first;
        },
        del: async (_vectorStoreId, fileId) => {
          deleteCalls.push(`vector-store:${fileId}`);
          throw { status: 404 };
        },
      },
    },
    files: {
      retrieve: async (id) => {
        if (id === "file-old") throw new Error("File metadata not found");
        return {
          id,
          filename: "nuevo.pdf.ocr.md",
          created_at: 20,
          bytes: 200,
        };
      },
      del: async (id) => {
        deleteCalls.push(`openai:${id}`);
        throw { status: 404 };
      },
    },
  };

  const firstPage = await service.listFiles({ limit: 2 });
  assert.equal(firstPage.data.length, 2);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.nextCursor, "file-old");
  assert.equal(firstPage.data[1].id, "file-old");
  assert.match(firstPage.data[1].filename, /sin metadatos/);

  const secondPage = await service.listFiles({
    limit: 2,
    after: firstPage.nextCursor,
  });
  assert.deepEqual(requests[0], {
    after: undefined,
    limit: 2,
    order: "desc",
  });
  assert.equal(requests[1].after, "file-old");
  assert.equal(secondPage.hasMore, false);
  assert.equal(secondPage.nextCursor, null);

  await service.deleteFile("file-missing");
  assert.deepEqual(deleteCalls, [
    "vector-store:file-missing",
    "openai:file-missing",
  ]);

  console.log("Vector Store: paginación por cursor y archivos sin metadatos verificados.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
