# GameVault - Cyberpunk Edition

**Sua coleção de jogos, gerenciada com estilo — 100% gratuito e comunitário.**

## Funcionalidades

- Dashboard com analytics e gráficos (Plataforma, Status, DNA e Gastos)
- Estatísticas de tempo estimado (HowLongToBeat) via Smart Proxy resiliente
- Game TV integrada (trailers, gameplays, análises, OST e galeria)
- Recomendador por DNA Gamer
- Rede social para seguir colecionadores, curtir atividades e comparar coleções
- Filtros avançados (plataforma, status, gênero, subgênero, preço, Metacritic e duração)
- Backup/exportação local em JSON e Excel (SheetJS)
- Totalmente responsivo (mobile-first) com design Cyberpunk

## Arquitetura

- **Backend (`server.py`):** Python 3.11+ (stdlib pura, zero dependências externas em produção) com whitelist estrita de arquivos estáticos, carregamento de `.env` e Smart Proxy (`/proxy/rawg/search`, `/proxy/rawg/details`, `/proxy/hltb`, `/proxy/youtube`).
- **Frontend:** Vanilla ES Modules + HTML5/CSS3 (`index.html`, `js/`, `css/`).
- **Banco de Dados & Auth:** Supabase (Google OAuth + Postgres).

## Configuração Local (Windows / PowerShell)

1. Clone o repositório e entre na pasta `MyCollection`.
2. Crie o ambiente virtual Python local e instale as ferramentas de desenvolvimento/qualidade:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
   ```
3. Copie `.env.example` para `.env` e preencha sua `RAWG_API_KEY`:
   ```powershell
   Copy-Item .env.example .env
   ```
4. Configure o frontend (caso use uma instância própria do Supabase):
   - Edite `js/services/supabase.js` com sua `SUPABASE_URL` e `SUPABASE_KEY` (use `js/services/supabase.template.js` como referência).
   - Opcionalmente, ajuste `js/config.js` (use `js/config.template.js` como referência).
5. Inicie o servidor local (`http://localhost:5500`):
   ```powershell
   .\start.bat
   # ou:
   npm start
   ```

## Esteira de Qualidade

```powershell
# Ruff -> Pytest -> ESLint -> Jest (fail-fast)
.\check.ps1

# Inclui smoke E2E no Playwright
.\check.ps1 -E2E
```

## API Keys Necessárias

| Serviço | Propósito | Link |
|---------|-----------|------|
| RAWG | Busca e metadados de jogos | https://rawg.io/apidocs |
| Supabase | Banco de dados e autenticação | https://supabase.com |

## Licença

Este projeto é protegido pela licença **CC BY-NC-SA 4.0**. Veja [LICENSE](LICENSE) para detalhes.

## Autor

**[rauliveira]**
