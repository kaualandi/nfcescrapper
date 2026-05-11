import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

const CHROMIUM_ARGS: string[] = [
  "--disable-blink-features=AutomationControlled",
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-infobars",
  "--disable-extensions",
  "--no-first-run",
  "--no-default-browser-check",
];

let browserInstance: Browser | null = null;
let launchPromise: Promise<Browser> | null = null;

async function launchBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    args: CHROMIUM_ARGS,
  });
}

export async function getBrowser(): Promise<Browser> {
  if (browserInstance && browserInstance.isConnected()) {
    return browserInstance;
  }
  if (!launchPromise) {
    launchPromise = launchBrowser().then((b) => {
      browserInstance = b;
      b.on("disconnected", () => {
        if (browserInstance === b) {
          browserInstance = null;
        }
        launchPromise = null;
      });
      return b;
    });
  }
  return launchPromise;
}

export interface PageSession {
  context: BrowserContext;
  page: Page;
  close(): Promise<void>;
}

export async function getPage(): Promise<PageSession> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1280, height: 800 },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    extraHTTPHeaders: {
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    },
  });

  const initScript = `
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    Object.defineProperty(navigator, 'languages', {
      get: () => ['pt-BR', 'pt', 'en-US', 'en'],
    });
  `;
  await context.addInitScript({ content: initScript });

  const page = await context.newPage();

  return {
    context,
    page,
    async close() {
      await context.close().catch(() => undefined);
    },
  };
}

export async function shutdownBrowser(): Promise<void> {
  if (browserInstance) {
    await browserInstance.close().catch(() => undefined);
    browserInstance = null;
    launchPromise = null;
  }
}
