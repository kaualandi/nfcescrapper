# nfce-scraper

API HTTP que recebe a URL extraída do QR Code de uma NFC-e e retorna os dados
da nota (emitente, itens, total) em JSON. Arquitetura modular por estado — o
projeto começa com Rio de Janeiro e foi desenhado para incorporar novos estados
sem alterar o núcleo.

Stack: **Bun** (runtime), **ElysiaJS** + **@elysiajs/openapi** (servidor HTTP e
documentação interativa em `/docs`), **TypeScript strict**, **Playwright**
(Chromium headless), **PM2** para supervisão em produção.

---

## Instalação no Ubuntu (EC2)

### 1. Dependências de sistema do Chromium

O Chromium headless precisa de várias bibliotecas nativas:

```bash
sudo apt-get update
sudo apt-get install -y \
  ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 \
  libatk1.0-0 libc6 libcairo2 libcups2 libdbus-1-3 libexpat1 \
  libfontconfig1 libgbm1 libgcc1 libglib2.0-0 libgtk-3-0 libnspr4 \
  libnss3 libpango-1.0-0 libpangocairo-1.0-0 libstdc++6 libx11-6 \
  libx11-xcb1 libxcb1 libxcomposite1 libxcursor1 libxdamage1 libxext6 \
  libxfixes3 libxi6 libxrandr2 libxrender1 libxss1 libxtst6 lsb-release \
  wget xdg-utils libdrm2 libxkbcommon0
```

### 2. Bun

```bash
curl -fsSL https://bun.sh/install | bash
exec $SHELL
```

### 3. Dependências do projeto e Chromium

```bash
bun install
bunx playwright install chromium
```

### 4. PM2 (opcional para dev, recomendado em produção)

```bash
npm install -g pm2
```

---

## Rodando localmente

```bash
# modo desenvolvimento (com DEBUG ligado e watch)
bun run dev

# modo produção
bun run start
```

A API escuta por padrão em `0.0.0.0:3000`. Configure `PORT` e `HOST` se precisar
de outros valores.

---

## Rodando com PM2 no EC2

PM2 precisa ser instruído a usar o Bun como interpretador:

```bash
pm2 start --interpreter ~/.bun/bin/bun --name nfce-scraper src/server.ts
pm2 save
pm2 startup    # siga a instrução impressa para iniciar com o sistema
```

Logs:

```bash
pm2 logs nfce-scraper
pm2 monit
```

---

## Endpoints

A documentação interativa (Scalar) fica em **`/docs`**, e o documento OpenAPI
3.0 cru em **`/docs/json`** — útil para gerar clients ou importar em ferramentas
como Postman/Insomnia.

### `POST /nfe/scan`

Recebe a URL do QR Code e devolve os dados parseados.

```bash
curl -X POST http://localhost:3000/nfe/scan \
  -H 'Content-Type: application/json' \
  -d '{"qrCodeUrl":"https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode?p=...|2|1|2|..."}'
```

Resposta de sucesso (campos monetários e quantidades vêm como `number`):

```json
{
  "success": true,
  "data": {
    "emitente": { "nome": "...", "cnpj": "..." },
    "itens": [
      {
        "nome": "...",
        "quantidade": 1,
        "unidade": "UN",
        "valorUnitario": 9.99,
        "valorTotal": 9.99
      }
    ],
    "total": 9.99,
    "desconto": 0,
    "dataEmissao": "01/05/2026 12:34:56",
    "chaveAcesso": "33260512345678901234550010000000011000000017"
  }
}
```

Erros possíveis:

| Status | Significado                                       |
| -----: | ------------------------------------------------- |
|    400 | Body ausente, JSON malformado, URL não-HTTPS      |
|    422 | Domínio não corresponde a nenhum estado registrado |
|    502 | Página carregou mas seletores não casaram         |
|    504 | Timeout na SEFAZ                                  |
|    500 | Erro inesperado                                   |

### `GET /health`

Status do processo e lista de estados suportados.

---

## Variáveis de ambiente

| Nome                 | Default     | Descrição                                              |
| -------------------- | ----------- | ------------------------------------------------------ |
| `PORT`               | `3000`      | Porta HTTP                                             |
| `HOST`               | `0.0.0.0`   | Interface de bind                                      |
| `SCRAPER_TIMEOUT_MS` | `30000`     | Timeout da navegação Playwright                        |
| `DEBUG`              | (não setar) | Quando `true`, inclui `_html` na resposta e screenshot |

Em modo `DEBUG`, cada requisição salva em `/tmp`:

- `nfce-<uf>-<timestamp>.png` — screenshot da página renderizada
- `nfce-<uf>-<timestamp>.html` — HTML completo do body

Útil enquanto os seletores de um novo estado ainda não foram validados.
**Nunca rode com `DEBUG=true` em produção.**

---

## Adicionando um novo estado

1. Crie `src/states/<uf>.ts` exportando um objeto que implementa `StateScraper`:

   ```ts
   import type { Page } from "playwright";
   import type { NFeData, StateScraper } from "../types.ts";

   export const spScraper: StateScraper = {
     domain: "nfce.fazenda.sp.gov.br",
     uf: "SP",
     async extract(page: Page): Promise<NFeData> {
       // ... seletores e parsing específicos do SP
     },
   };
   ```

2. Registre o módulo em `src/scraper.ts`:

   ```ts
   import { spScraper } from "./states/sp.ts";

   const REGISTRY: ReadonlyArray<StateScraper> = [rjScraper, spScraper];
   ```

3. Para descobrir os seletores do portal novo, rode com `DEBUG=true`, faça uma
   chamada com um QR Code real, e use o HTML/screenshot salvos em `/tmp` para
   identificar os elementos.

O orquestrador escolhe o módulo automaticamente pelo `hostname` da URL recebida
(match exato ou subdomínio do `domain` declarado).

---

## Segurança

- **Nunca exponha a porta do scraper publicamente sem autenticação.** Coloque
  atrás de um nginx com Basic Auth, um API Gateway, ou restrinja via Security
  Group do EC2 ao IP do painel que vai consumir a API.
- A API não aplica rate limiting nem autenticação por padrão — isso é
  intencional para manter o serviço focado, mas significa que qualquer um com
  acesso de rede pode disparar scrapes.
- O reCAPTCHA v3 da SEFAZ avalia comportamento; abuso pode resultar em bloqueio
  do IP do EC2. Use com responsabilidade e considere cachear resultados pela
  chave de acesso.
