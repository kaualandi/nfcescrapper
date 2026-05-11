import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getPage } from "./browser.ts";
import { rjScraper } from "./states/rj.ts";
import type { NFeData, ScanResponse, StateScraper } from "./types.ts";
import { ScraperError } from "./types.ts";

const SCRAPER_TIMEOUT_MS = Number(
  Bun.env.SCRAPER_TIMEOUT_MS ?? "30000",
);

const DEBUG = Bun.env.DEBUG === "true";

const REGISTRY: ReadonlyArray<StateScraper> = [rjScraper];

const REGISTRY_BY_DOMAIN: ReadonlyMap<string, StateScraper> = new Map(
  REGISTRY.map((s) => [s.domain, s]),
);

function pickScraper(url: URL): StateScraper {
  const direct = REGISTRY_BY_DOMAIN.get(url.hostname);
  if (direct) return direct;

  for (const [domain, scraper] of REGISTRY_BY_DOMAIN) {
    if (url.hostname.endsWith(`.${domain}`) || url.hostname === domain) {
      return scraper;
    }
  }

  throw new ScraperError(
    422,
    `Estado não suportado para o domínio "${url.hostname}"`,
    `Estados disponíveis: ${REGISTRY.map((s) => `${s.uf} (${s.domain})`).join(", ")}`,
  );
}

async function captureDebug(
  page: import("playwright").Page,
  uf: string,
): Promise<string> {
  const html = await page
    .evaluate<string>("document.body.innerHTML")
    .catch(() => "");
  const snippet = html.slice(0, 3000);

  const ts = Date.now();
  const dir = "/tmp";
  await mkdir(dir, { recursive: true }).catch(() => undefined);
  const screenshotPath = join(dir, `nfce-${uf.toLowerCase()}-${ts}.png`);
  await page
    .screenshot({ path: screenshotPath, fullPage: true })
    .catch(() => undefined);

  const htmlPath = join(dir, `nfce-${uf.toLowerCase()}-${ts}.html`);
  await writeFile(htmlPath, html, "utf8").catch(() => undefined);

  return snippet;
}

export async function scanQrCode(qrCodeUrl: string): Promise<ScanResponse> {
  const url = new URL(qrCodeUrl);
  const scraper = pickScraper(url);

  const session = await getPage();
  try {
    session.page.setDefaultTimeout(SCRAPER_TIMEOUT_MS);
    session.page.setDefaultNavigationTimeout(SCRAPER_TIMEOUT_MS);

    try {
      await session.page.goto(qrCodeUrl, {
        waitUntil: "domcontentloaded",
        timeout: SCRAPER_TIMEOUT_MS,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ScraperError(
        504,
        "Tempo esgotado ao carregar a página da SEFAZ",
        message,
      );
    }

    let data: NFeData;
    try {
      data = await scraper.extract(session.page);
    } catch (err: unknown) {
      if (DEBUG) {
        await captureDebug(session.page, scraper.uf).catch(() => undefined);
      }
      if (err instanceof ScraperError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      throw new ScraperError(
        502,
        "Falha ao processar a página da SEFAZ",
        message,
      );
    }

    const response: ScanResponse = { success: true, data };
    if (DEBUG) {
      response._html = await captureDebug(session.page, scraper.uf);
    }
    return response;
  } finally {
    await session.close();
  }
}

export function listSupportedStates(): ReadonlyArray<{
  uf: string;
  domain: string;
}> {
  return REGISTRY.map((s) => ({ uf: s.uf, domain: s.domain }));
}
