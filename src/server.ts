import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { listSupportedStates, scanQrCode } from "./scraper.ts";
import { shutdownBrowser } from "./browser.ts";
import {
  ErrorResponseSchema,
  HealthResponseSchema,
  ScanRequestSchema,
  ScanResponseSchema,
} from "./types.ts";
import type { ErrorResponse } from "./types.ts";
import { ScraperError } from "./types.ts";

const PORT = Number(Bun.env.PORT ?? "3000");
const HOST = Bun.env.HOST ?? "0.0.0.0";

function errorBody(error: string, detail?: string): ErrorResponse {
  const body: ErrorResponse = { success: false, error };
  if (detail !== undefined) body.detail = detail;
  return body;
}

const app = new Elysia()
  .use(
    cors({
      origin: /(^|\.)kaualf\.com$/,
    }),
  )
  .use(
    openapi({
      path: "/docs",
      documentation: {
        info: {
          title: "nfce-scraper",
          version: "0.1.0",
          description:
            "API que recebe a URL extraída do QR Code de uma NFC-e e devolve os dados parseados (emitente, itens, total, desconto). Atualmente suporta o portal da SEFAZ-RJ.",
        },
        tags: [
          { name: "Scan", description: "Operações de scraping de NFC-e" },
          { name: "Meta", description: "Health e metadados do serviço" },
        ],
      },
    }),
  )
  .onAfterHandle(({ set }) => {
    set.headers["cache-control"] = "no-store";
  })
  .onError(({ code, error, set }) => {
    if (code === "VALIDATION") {
      set.status = 400;
      const first = error.all[0];
      const detail =
        first && "summary" in first && typeof first.summary === "string"
          ? first.summary
          : "Body não casa com o schema esperado";
      return errorBody("Body inválido", detail);
    }
    if (code === "PARSE") {
      set.status = 400;
      return errorBody("Body inválido", "JSON malformado");
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return errorBody("Rota não encontrada");
    }
    console.error("[server] erro:", error);
    set.status = 500;
    return errorBody(
      "Erro interno",
      Bun.env.DEBUG === "true"
        ? error instanceof Error
          ? error.message
          : String(error)
        : undefined,
    );
  })
  .get(
    "/health",
    () => ({
      status: "ok" as const,
      states: listSupportedStates().map((s) => ({ uf: s.uf, domain: s.domain })),
    }),
    {
      detail: {
        tags: ["Meta"],
        summary: "Status do serviço e estados suportados",
      },
      response: {
        200: HealthResponseSchema,
      },
    },
  )
  .post(
    "/nfe/scan",
    async ({ body, set }) => {
      let url: URL;
      try {
        url = new URL(body.qrCodeUrl);
      } catch {
        set.status = 400;
        return errorBody(
          "URL inválida",
          "Não foi possível parsear a URL fornecida",
        );
      }

      if (url.protocol !== "https:") {
        set.status = 400;
        return errorBody("URL inválida", "Apenas URLs HTTPS são aceitas");
      }

      try {
        return await scanQrCode(body.qrCodeUrl);
      } catch (err: unknown) {
        if (err instanceof ScraperError) {
          set.status = err.status;
          return errorBody(err.message, err.detail);
        }
        const message = err instanceof Error ? err.message : String(err);
        console.error("[scan] erro inesperado:", err);
        set.status = 500;
        return errorBody(
          "Erro interno",
          Bun.env.DEBUG === "true" ? message : undefined,
        );
      }
    },
    {
      body: ScanRequestSchema,
      detail: {
        tags: ["Scan"],
        summary: "Lê uma NFC-e a partir da URL do QR Code",
        description:
          "Abre a página da SEFAZ correspondente, espera o reCAPTCHA v3 executar e a página de resultado carregar, e devolve os dados parseados.",
      },
      response: {
        200: ScanResponseSchema,
        400: ErrorResponseSchema,
        422: ErrorResponseSchema,
        500: ErrorResponseSchema,
        502: ErrorResponseSchema,
        504: ErrorResponseSchema,
      },
    },
  );

const server = app.listen({ port: PORT, hostname: HOST });

console.log(
  `[server] nfce-scraper ouvindo em http://${HOST}:${PORT} (docs em /docs)`,
);
console.log(
  `[server] estados suportados: ${listSupportedStates()
    .map((s) => s.uf)
    .join(", ")}`,
);

const shutdown = async (signal: string): Promise<void> => {
  console.log(`[server] ${signal} recebido, encerrando...`);
  await shutdownBrowser();
  await server.stop();
  process.exit(0);
};

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
