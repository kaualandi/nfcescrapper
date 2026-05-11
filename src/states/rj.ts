import type { ElementHandle, Page } from "playwright";
import type { NFeData, NFeEmitente, NFeItem, StateScraper } from "../types.ts";
import { ScraperError } from "../types.ts";

const SELECTORS = {
  emitenteNome: "#u20",
  emitenteTexts: "#conteudo > .txtCenter > .text",
  itemRow: "#tabResult > tbody > tr",
  itemNome: ".txtTit",
  itemQuantidade: ".Rqtd",
  itemUnidade: ".RUN",
  itemValorUnitario: ".RvlUnit",
  itemValorTotal: "td span.valor",
  totalGeral: "#totalNota .totalNumb.txtMax",
  totalRows: "#totalNota > div",
  totalRowLabel: "label",
  totalRowValue: "span.totalNumb",
  infosBlock: "#infos",
  chaveAcesso: ".chave",
};

const RESULT_PATH_FRAGMENT = "resultadoQRCode";
const QR_PATH_FRAGMENT = "/consultaNFCe/QRCode";

function clean(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim();
}

function toNumber(raw: string): number {
  if (!raw) return 0;
  const onlyNumeric = raw.replace(/[^\d.,-]/g, "");
  if (!onlyNumeric) return 0;
  const lastComma = onlyNumeric.lastIndexOf(",");
  const lastDot = onlyNumeric.lastIndexOf(".");
  let normalized: string;
  if (lastComma > lastDot) {
    normalized = onlyNumeric.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    normalized = onlyNumeric.replace(/,/g, "");
  } else {
    normalized = onlyNumeric;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

async function waitForResultPage(page: Page): Promise<void> {
  if (page.url().includes(RESULT_PATH_FRAGMENT)) {
    await page
      .waitForLoadState("networkidle", { timeout: 15_000 })
      .catch(() => undefined);
    return;
  }

  const navigated = await page
    .waitForURL((u) => u.toString().includes(RESULT_PATH_FRAGMENT), {
      timeout: 25_000,
    })
    .then(() => true)
    .catch(() => false);

  if (!navigated && page.url().includes(QR_PATH_FRAGMENT)) {
    await page
      .evaluate(
        "document.getElementById('btSubmitQRCode')?.click()",
      )
      .catch(() => undefined);
    await page
      .waitForURL((u) => u.toString().includes(RESULT_PATH_FRAGMENT), {
        timeout: 15_000,
      })
      .catch(() => undefined);
  }

  await page
    .waitForLoadState("networkidle", { timeout: 15_000 })
    .catch(() => undefined);
}

async function textOrEmpty(
  page: Page,
  selector: string,
): Promise<string> {
  try {
    const el = await page.$(selector);
    if (!el) return "";
    const txt = await el.textContent();
    return clean(txt);
  } catch {
    return "";
  }
}

async function extractEmitente(page: Page): Promise<NFeEmitente> {
  const nome = await textOrEmpty(page, SELECTORS.emitenteNome);

  const textBlocks = await page.$$(SELECTORS.emitenteTexts);
  let cnpj = "";
  let endereco = "";
  for (const block of textBlocks) {
    const raw = clean(await block.textContent());
    if (!raw) continue;
    if (/CNPJ/i.test(raw) && !cnpj) {
      const match = raw.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
      cnpj = match ? match[0] : raw.replace(/[^\d./-]/g, "");
    } else if (!endereco) {
      endereco = raw.replace(/\s*,\s*,\s*/g, ", ").replace(/\s*,\s*/g, ", ");
    }
  }

  const emitente: NFeEmitente = { nome, cnpj };
  if (endereco) emitente.endereco = endereco;
  return emitente;
}

function stripLabel(raw: string): string {
  const idx = raw.indexOf(":");
  return idx >= 0 ? raw.slice(idx + 1).trim() : raw.trim();
}

async function readField(
  row: ElementHandle,
  selector: string,
): Promise<string> {
  const el = await row.$(selector);
  if (!el) return "";
  return clean(await el.textContent());
}

async function extractItens(page: Page): Promise<NFeItem[]> {
  const rows = await page.$$(SELECTORS.itemRow);
  const itens: NFeItem[] = [];

  for (const row of rows) {
    const nomeEl = await row.$(SELECTORS.itemNome);
    if (!nomeEl) continue;

    const nome = clean(await nomeEl.textContent());
    if (!nome) continue;

    const qtdRaw = await readField(row, SELECTORS.itemQuantidade);
    const unRaw = await readField(row, SELECTORS.itemUnidade);
    const vlUnitRaw = await readField(row, SELECTORS.itemValorUnitario);
    const vlTotalRaw = await readField(row, SELECTORS.itemValorTotal);

    itens.push({
      nome,
      quantidade: toNumber(stripLabel(qtdRaw)),
      unidade: stripLabel(unRaw),
      valorUnitario: toNumber(stripLabel(vlUnitRaw)),
      valorTotal: toNumber(vlTotalRaw),
    });
  }

  return itens;
}

interface Totais {
  total: number;
  desconto: number;
}

async function extractTotais(page: Page): Promise<Totais> {
  let total: number | undefined;
  let desconto = 0;

  const rows = await page.$$(SELECTORS.totalRows);
  for (const row of rows) {
    const labelEl = await row.$(SELECTORS.totalRowLabel);
    const valueEl = await row.$(SELECTORS.totalRowValue);
    if (!labelEl || !valueEl) continue;

    const label = clean(await labelEl.textContent()).toLowerCase();
    const valueRaw = clean(await valueEl.textContent());
    if (!valueRaw) continue;

    if (label.includes("valor a pagar")) {
      total = toNumber(valueRaw);
    } else if (label.includes("desconto")) {
      desconto = toNumber(valueRaw);
    }
  }

  if (total === undefined) {
    const fallback = await textOrEmpty(page, SELECTORS.totalGeral);
    total = toNumber(fallback);
  }

  return { total, desconto };
}

async function extractDataEmissao(page: Page): Promise<string> {
  const raw = await textOrEmpty(page, SELECTORS.infosBlock);
  const match = raw.match(
    /Emiss[ãa]o:\s*(\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2})?)?)/i,
  );
  if (match && match[1]) return match[1];
  const fallback = raw.match(
    /\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2})?)?/,
  );
  return fallback ? fallback[0] : "";
}

async function extractChaveAcesso(page: Page): Promise<string | undefined> {
  const chave = await textOrEmpty(page, SELECTORS.chaveAcesso);
  const digits = chave.replace(/\D/g, "");
  return digits.length === 44 ? digits : undefined;
}

export const rjScraper: StateScraper = {
  domain: "consultadfe.fazenda.rj.gov.br",
  uf: "RJ",

  async extract(page: Page): Promise<NFeData> {
    await waitForResultPage(page);

    const emitente = await extractEmitente(page);
    const itens = await extractItens(page);
    const { total, desconto } = await extractTotais(page);
    const dataEmissao = await extractDataEmissao(page);
    const chaveAcesso = await extractChaveAcesso(page);

    if (!emitente.nome && itens.length === 0 && total === 0) {
      throw new ScraperError(
        502,
        "Falha ao extrair dados da NFC-e",
        "Nenhum seletor casou com a página retornada — provavelmente o portal mudou ou bloqueou a requisição",
      );
    }

    const data: NFeData = {
      emitente,
      itens,
      total,
      desconto,
      dataEmissao,
    };
    if (chaveAcesso) {
      data.chaveAcesso = chaveAcesso;
    }
    return data;
  },
};
