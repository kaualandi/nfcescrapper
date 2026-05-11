import { t } from "elysia";
import type { Page } from "playwright";

export const NFeItemSchema = t.Object(
  {
    nome: t.String(),
    quantidade: t.Number(),
    unidade: t.String(),
    valorUnitario: t.Number(),
    valorTotal: t.Number(),
  },
  { $id: "NFeItem" },
);

export const NFeEmitenteSchema = t.Object(
  {
    nome: t.String(),
    cnpj: t.String(),
    endereco: t.Optional(t.String()),
  },
  { $id: "NFeEmitente" },
);

export const NFeDataSchema = t.Object(
  {
    emitente: NFeEmitenteSchema,
    itens: t.Array(NFeItemSchema),
    total: t.Number(),
    desconto: t.Number(),
    dataEmissao: t.String(),
    chaveAcesso: t.Optional(t.String()),
  },
  { $id: "NFeData" },
);

export const ScanRequestSchema = t.Object(
  {
    qrCodeUrl: t.String({
      format: "uri",
      description: "URL HTTPS extraída do QR Code da NFC-e",
      examples: [
        "https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode?p=...",
      ],
    }),
  },
  { $id: "ScanRequest" },
);

export const ScanResponseSchema = t.Object(
  {
    success: t.Literal(true),
    data: NFeDataSchema,
    _html: t.Optional(t.String()),
  },
  { $id: "ScanResponse" },
);

export const ErrorResponseSchema = t.Object(
  {
    success: t.Literal(false),
    error: t.String(),
    detail: t.Optional(t.String()),
  },
  { $id: "ErrorResponse" },
);

export const HealthResponseSchema = t.Object(
  {
    status: t.Literal("ok"),
    states: t.Array(
      t.Object({
        uf: t.String(),
        domain: t.String(),
      }),
    ),
  },
  { $id: "HealthResponse" },
);

export interface NFeItem {
  nome: string;
  quantidade: number;
  unidade: string;
  valorUnitario: number;
  valorTotal: number;
}

export interface NFeEmitente {
  nome: string;
  cnpj: string;
  endereco?: string;
}

export interface NFeData {
  emitente: NFeEmitente;
  itens: NFeItem[];
  total: number;
  desconto: number;
  dataEmissao: string;
  chaveAcesso?: string;
}

export interface ScanResponse {
  success: true;
  data: NFeData;
  _html?: string;
}

export interface ErrorResponse {
  success: false;
  error: string;
  detail?: string;
}

export interface StateScraper {
  readonly domain: string;
  readonly uf: string;
  extract(page: Page): Promise<NFeData>;
}

export class ScraperError extends Error {
  public readonly status: number;
  public readonly detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "ScraperError";
    this.status = status;
    this.detail = detail;
  }
}
