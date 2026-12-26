# GameVault - Cyberpunk Edition

**Sua coleção de jogos, gerenciada com estilo — 100% gratuito e comunitário.**

## Funcionalidades

- Dashboard com analytics e gráficos (Plataforma, Status, DNA e Gastos)
- Estatísticas de tempo estimado (HowLongToBeat) via Smart Proxy resiliente
- Game TV integrada (trailers, gameplays, análises, OST e galeria)
- Recomendador multiplataforma por DNA Gamer via Smart Proxy (`/proxy/rawg/discover`)
- Rede social para seguir colecionadores, curtir atividades e comparar coleções
- Filtros avançados (plataforma, status, gênero, subgênero, preço, Metacritic e duração)
- Backup/exportação local em JSON e Excel (SheetJS)
- Totalmente responsivo (mobile-first, com pull-to-refresh) e blindado contra XSS

## Arquitetura

- **Backend (`server.py`):** Python 3.11+ (stdlib pura, zero dependências externas em produção) com whitelist estrita de arquivos estáticos, carregamento de `.env` e Smart Proxy (`/proxy/rawg/search`, `/proxy/rawg/details`, `/proxy/rawg/discover`, `/proxy/hltb`, `/proxy/youtube`).
- **Frontend:** Vanilla ES Modules + HTML5/CSS3 (`index.html`, `js/`, `css/`), sem segredos hardcoded no bundle do navegador.
- **Banco de Dados & Auth:** Supabase (Google OAuth + Postgres).

## Configuração Local & Deploy

### 1. Desenvolvimento Local (Windows / PowerShell)

1. Clone o repositório e entre na pasta `MyCollection`.
2. Crie o ambiente virtual Python local e instale as ferramentas de desenvolvimento/qualidade:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
   ```
3. Copie `.env.example` para `.env` e configure sua `RAWG_API_KEY`:
   ```powershell
   Copy-Item .env.example .env
   ```
4. Instale as dependências de qualidade JS (se ainda não presentes) e rode a esteira completa:
   ```powershell
   yarn install --frozen-lockfile
   .\check.ps1
   ```
5. Inicie o servidor local (`http://localhost:5500`):
   ```powershell
   .\start.bat
   # ou:
   npm start
   ```

### 2. Build & Deploy com Docker

A imagem usa `python:3.11-slim`, usuário não-privilegiado (`appuser`), cópia explícita apenas de runtime e `HEALTHCHECK` automático em `/health` respeitando `PORT`:

```bash
docker build -t gamevault:latest .
docker run -p 5500:5500 -e PORT=5500 -e RAWG_API_KEY=sua_chave_rawg gamevault:latest
```

## Esteira de Qualidade & CI

```powershell
# Ruff -> Pytest -> ESLint -> Jest (fail-fast)
.\check.ps1

# Inclui smoke E2E no Playwright
.\check.ps1 -E2E
```

O pipeline de CI em `.github/workflows/ci.yml` executa automaticamente **Ruff + Pytest** (Python 3.11) e **ESLint + Jest** (Node 20) em todo `push` e `pull_request` na branch `main`.

## API Keys Necessárias

| Serviço | Onde Configurar | Propósito | Link |
|---------|-----------------|-----------|------|
| RAWG | `.env` (`RAWG_API_KEY`, server-side) | Busca, detalhes e descoberta de jogos | https://rawg.io/apidocs |
| Supabase | `js/services/supabase.js` (anon key pública) | Banco de dados e autenticação | https://supabase.com |

## Licença

Este projeto é protegido pela licença **CC BY-NC-SA 4.0**. Veja [LICENSE](LICENSE) para detalhes.

## Autor

**[rauliveira]**
