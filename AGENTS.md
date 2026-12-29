# AGENTS.md — Spec Viva & Guia Operacional (`MyCollection` / `GameVault`)

Este documento é a **fonte de verdade técnica e de governança** para agentes e desenvolvedores operando no repositório `MyCollection` (`C:\Users\rauli\Downloads\Programas\MyCollection`).

---

## 1. Arquitetura Atual

O **MyCollection (GameVault — Cyberpunk Edition)** é uma aplicação Web Full-Stack híbrida sem frameworks pesados (**No-Bloatware**):

- **Backend (`server.py` — Python 3.11+ stdlib pura):**
  - Servidor HTTP multithread (`ThreadedTCPServer` + `GameVaultHandler`) na porta `PORT` (padrão `5500`).
  - Carrega variáveis de `.env` local via `load_dotenv_file()` (stdlib pura, zero dependências externas em produção; `requirements-prod.txt` mantido limpo).
  - Resolve `RAWG_API_KEY` priorizando `os.environ["RAWG_API_KEY"]` (com aviso em console quando ausente).
  - Expõe rotas de **Smart Proxy** com cache em memória (`MAX_CACHE_SIZE = 500`, TTL 1h–24h):
    - `GET /health`
    - `POST /proxy/rawg/search` (RAWG 2.5s → fallback híbrido Steam Store + HLTB Direct)
    - `POST /proxy/rawg/details` (RAWG 2.5s consultando também `/games/{id}/screenshots` e mesclando `short_screenshots`/`screenshots` deduplicados em cache 24h → fallback Steam `appdetails`)
    - `POST /proxy/rawg/discover` (descoberta multiplataforma para Recommender e Game TV com whitelist estrita de parâmetros `platforms`, `genres`, `ordering`, `metacritic`, `dates` (`YYYY-MM-DD,YYYY-MM-DD` validado por `datetime.strptime`), `tags` (`[a-z0-9,-]{1,120}`), `exclude_additions` (`"true" | "false"` anti-DLC), `page`, `page_size <= 40`, chave RAWG exclusivamente server-side e cache em memória de 6h)
    - `POST /proxy/hltb` (API oficial HLTB via `x-auth-token` → fallback estimativa RAWG)
    - `POST /proxy/youtube` (extração de até 15 `videoId`s para trailers e Game TV com filtro anti-YouTube Shorts via `extract_youtube_video_ids`, descartando `reelWatchEndpoint`/`reelItemRenderer`/`shortsLockupViewModel`/`/shorts/` e mantendo fallback seguro)
- **Frontend (Vanilla ES Modules + HTML5/CSS3):**
  - `index.html`, `css/` (`tokens.css` declarando `@layer reset, tokens, base, layout, components, mobile, utilities` + paleta semântica `oklch()` Dark Gaming Premium, `style.css`, `components.css`, `tv.css` da Game TV Streaming Hub 2026, `mobile.css` — `animations.css` órfão removido na Fase 11.1).
  - Estado reativo em Observer Pattern (`js/modules/store.js`), UI em Facade modular (`js/modules/ui.js` re-exportando `js/modules/ui/charts.js`, `modals.js`, `recommendations.js`, `commandPalette.js`), controle principal (`js/main.js`), **Game TV** em Facade enxuta (`js/modules/tv.js` `<= 300` linhas orquestrando `js/modules/tv/state.js`, `audio.js`, `playerEngine.js`, `discovery.js`, `uiShell.js`), **Recommender DNA Multiplataforma** (`js/modules/recommender.js`), mobile (`js/modules/mobile.js`), diagnóstico (`js/modules/diagnostics.js`), utilitários puros (`js/utils/priceTarget.js`, `js/utils/sanitize.js`, `js/utils/chartHelpers.js`, `js/utils/feedback.js`, `js/utils/hltbStats.js`, `js/utils/tvHelpers.js`, `js/utils/uiHelpers.js`, `js/utils/lazyLoader.js`, `js/utils/commandPalette.js`, `js/utils/paginationHelpers.js`, `js/utils/dnaEngine.js`) e serviços consolidados (`js/services/proxy.js`, `api.js`, `hltbService.js`, `supabase.js`).
  - Bibliotecas de terceiros pinadas via CDN em `index.html`: `@supabase/supabase-js@2.49.4`, `chart.js@4.4.9`, `FontAwesome@6.4.0`; **`SheetJS@0.20.3`** (exportação Excel) e **YouTube IFrame API** são carregados sob demanda via `loadScriptOnce` (`js/utils/lazyLoader.js`). **`WinBox@0.2.82`** aposentado definitivamente na Fase 12.2.
- **Banco de Dados & Auth (Supabase):**
  - Autenticação via Google OAuth e persistência nas tabelas/views: `games`, `profiles`, `social_feed`, `social_likes`, `social_follows`, `notifications`, `profile_stats`, `community_feedback`.
  - **RLS Social obrigatório:** `social_follows`, `social_feed` e `social_likes` operam com RLS ativo e exigem policies `SELECT` (`true`) + `INSERT`/`DELETE` restritas ao dono (`auth.uid()`), pois a view `profile_stats` executa com `security_invoker=true` (sem policy `SELECT`, o PostgREST retorna silenciosamente `HTTP 200 []` e zera `followers_count` / `following_count`).
  - **Feedback Comunitário (`public.community_feedback` — Fase 8):** colunas `user_id`, `user_nickname` (`<= 80`), `category` (`'bug' | 'sugestao' | 'outro'`), `message` (`5..1000`), `page_context` (`<= 200`), `user_agent` (`<= 300`), `status` (`'novo'`); RLS **write-only** (apenas `INSERT` para `authenticated` com `auth.uid() = user_id` e `status = 'novo'`, sem `SELECT` — `FeedbackService.submitFeedback` nunca encadeia `.select()`).
- **Plataformas suportadas (sincronizadas entre `index.html`, `js/main.js` e `js/modules/ui.js`):**
  - `PC`, `PlayStation 5`, `PlayStation 4`, `PlayStation 3`, `Xbox Series X/S`, `Xbox Series X`, `Xbox One`, `Xbox 360`, `Nintendo Switch`, `Nintendo Switch 2`, `Steam Deck`, `Mobile`, `Outros`.

---

## 2. Decisões de Produto Aprovadas (Fase 2 Concluída)

1. **Uso comunitário 100% gratuito:**
   - Módulo de Plano PRO / Stripe (`subscriptionService.js`, modal `upgradeModal`, badges PRO e o limite artificial de 50 jogos no tier "Free") **definitivamente removido** na Fase 2. Jogos ilimitados liberados para todos os usuários.
2. **Sem importadores de lojas externas:**
   - Resquícios de importadores de Steam, GOG Galaxy e Epic Games (`steam-import-helpers.js`, `scripts/README.md`, `batchAddGames`, `deleteByPlatform` e menções no `README.md`) **definitivamente removidos** na Fase 2.
   - Mantém-se exclusivamente o **backup/exportação local** (JSON / Excel via SheetJS).
3. **Preço-alvo, Segurança XSS, Higiene de Segredos & Produção (Fases 2, 3 e 4 Concluídas):**
   - Em `games`, itens com status `'Desejado'` usam `price_paid` como preço-alvo (validado via `js/utils/priceTarget.js` e editado por modal nativo em `js/modules/ui.js`, sem dependências externas como `Swal`).
   - `GameService.updateGame` lança exceção explícita em caso de erro do Supabase.
   - **Padrão obrigatório anti-XSS (`js/utils/sanitize.js`):** toda interpolação de dados de usuário ou APIs externas em markup deve passar por `escapeHtml()` e URLs por `sanitizeUrl()`; **é proibido** interpolar strings dinâmicas (`nickname`, `game.id`, títulos) dentro de atributos inline `onclick="..."` (usar `data-*` + `addEventListener`).
   - **Zero segredos hardcoded no frontend:** `RAWG_API_KEY` não existe no bundle JS (`js/config.js` lê opcionalmente `localStorage.rawg_api_key`); o caminho primário é o Smart Proxy (`server.py` + `.env`).
   - **Cliente proxy consolidado (`js/services/proxy.js`):** chamadas a `/proxy/*` (`api.js`, `hltbService.js`, `tv.js`, `ui.js`, `recommender.js`) centralizadas em `postProxy` / `postProxyJson` com timeout e fallback automático.
   - **Prontidão de Deploy & CI:** URL oficial única em produção **`https://mycollectiongames.onrender.com`** (deploy full-stack containerizado via `Dockerfile`; GitHub Pages desativado). `Dockerfile` endurecido (usuário não-root `appuser`, cópia explícita apenas de runtime incluindo `manifest.json` e `icons/`, `HEALTHCHECK` dinâmico em `/health`, `.dockerignore` estrito), `.github/dependabot.yml` (verificação semanal `pip`, `npm`, `github-actions`) e pipeline GitHub Actions em `.github/workflows/ci.yml` (`backend`: Python `3.11`, Ruff + Bandit SAST `-ll` + `python -m pytest` com `pythonpath = .` em `pytest.ini`; `frontend`: Node `24` exigido por `@babel/core@8` / `eslint@10` / `jsdom@30`, ESLint + Jest).
   - **Hardening de Produção (`server.py` — Fase 7 Concluída):**
     - **Rate-limit por IP (`429 Too Many Requests` + `Retry-After`):** janela deslizante thread-safe em `/proxy/*` (padrão `60` req / `60s`, configurável via `RATE_LIMIT_MAX_REQUESTS` e `RATE_LIMIT_WINDOW_SECONDS`; `/health` isento).
     - **CORS Anti-Open-Proxy (`403 Forbidden`):** bloqueia origens terceiras não autorizadas sem `Access-Control-Allow-Origin: *`; aceita automaticamente same-origin (`Host`/`X-Forwarded-Host`), `localhost`/`127.0.0.1` e origens explícitas em `ALLOWED_ORIGINS` (com `Vary: Origin`).
     - **Teto de payload (`413 Payload Too Large`):** reduzido para `64 KB` (`65536` bytes) em `POST`.
     - **Headers de Segurança & CSP:** todas as respostas enviam `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` e `Content-Security-Policy` (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`), além de `_safe_https_urlopen` validando esquema `https://` em todas as chamadas upstream.
   - **Proteção de Host Estático (`Config.isProxyAvailable()` / `DEFAULT_PROXY_BASE`):** em hospedagem 100% estática (`*.github.io`) sem `PROXY_BASE` ou `DEFAULT_PROXY_BASE` configurado, `Config.isProxyAvailable()` retorna `false` e `Config.proxyEndpoints()` retorna `[]`, bloqueando rajadas de `POST 405` e exibindo aviso claro na Game TV sem loop de retry; em `localhost` ou deploy containerizado (`Dockerfile`), o Smart Proxy opera normalmente no mesmo domínio.
4. **Restauração Social, Gráfico `STATUS`, Badge de Console & Suíte E2E Real (Fase 5 Concluída):**
   - **Consultas Sociais (`.select('*')` obrigatório):** leituras nas views/tabelas sociais (`profile_stats`, `profiles`, `social_feed` com `'*, social_likes (count)'` e `notifications` com `'*, actor:profiles!actor_id(nickname)'`) devem usar `.select('*')` para evitar HTTP 400 PostgREST por divergência de colunas e sempre registrar erros com `console.error` (nunca silenciar falhas).
   - **Notificações seguras (Desktop & Mobile):** itens renderizados com `data-notif-id` / `data-action-type` / `data-actor-nickname` + `addEventListener` (suporte seguro a IDs UUID e proteção anti-XSS) e `data-notif-trigger` + `stopPropagation()` para evitar fechamento instantâneo em viewports mobile.
   - **Gráficos Analytics (`js/utils/chartHelpers.js`):** paleta completa para todos os status reais (`Coleção`, `Jogando`, `Zerado`, `Jogo Zerado`, `Platinado`, `Backlog`, `Desejado`, `À venda`, `Vendido`, `Abandonado`, `Emprestado`) com fallback seguro em `DISTINCT_COLORS`, filtro por fatia separado entre `activePlatform` e `activeStatus`, e remoção definitiva da global fantasma de cores e do badge PRO residual.
   - **Recommender com Badge de Plataforma/Console (`formatPlatformBadge`):** cards (`.rec-platform-badge`) exibem o console alvo com sufixo `+{N}` e tooltip sanitizado; modal `#recRadarModal` exibe chips de todas as plataformas compatíveis destacando o alvo.
   - **Horas HLTB Públicas no Modo Visitante (`js/utils/hltbStats.js` — Fase 9):** `computeHLTBTimeStats(games)` calcula de forma case-insensitive as 4 métricas públicas (**História Principal**, **História + Extras**, **Completista 100%**, **Horas Jogadas**) exibidas em `#timeStatsContainer` tanto para o dono quanto para visitantes (`?u=...`), mantendo KPIs financeiros (`price_paid`/`price_sold`) 100% ocultos no modo visitante e ocultando `#timeStatsContainer` na aba `feed`.
   - **Experiência Mobile App-Like & PWA Instalável (`css/mobile.css`, `js/modules/mobile.js`, `js/modules/tv.js`, `js/utils/tvHelpers.js`, `manifest.json`, `icons/` — Fases 10, 10.1, 10.1b e 10.2):**
     - `css/mobile.css` 100% escopado em `@media (max-width: 767px)` (com bloco dedicado apenas a `#mobileGameTVModal.is-player-maximized` para rotação paisagem — zero regras vazando para desktop, zero seletores mortos e zero `!important` de layout).
     - Header mobile compacto de 1 linha (`<= 58px`), **Bottom Navigation Bar fixa** (`#mobileBottomNav` com `env(safe-area-inset-bottom)` exibindo `Coleção` · `Desejados` · `+ Novo` · **`Game TV`** · `Mais`, e no modo visitante `Coleção` · `Desejados` · `Game TV` · `Mais`), **Sheet `Mais`** em 3 seções (`Listas`, `Ferramentas & Social` com **`Feed Social`** sem duplicar `Game TV`, `Conta`), `#filterDrawer` / `#filterOverlay` e `#floatingPanelsRoot` (`#mobileMenu` e `#notifPanel`) montados na raiz de `document.body` (acima da Bottom Nav e fora do stacking context de `.glass-header`).
     - **Dashboard colapsável no mobile** via `#mobileSummaryBar` (`#btnToggleMobileDashboard` — `Gráficos`), elevando o 1º card de jogo acima da dobra (`Y <= 220px`) em grade **Poster Clean** de 2 colunas (sem mini-tags sobrepondo Metacritic, parser unificado case-insensitive `parseCardHLTBAndVisibleTags` em `js/utils/hltbStats.js` sem vazamento de `HLTB:EXTRA`/`HLTB:COMP`); KPIs sem quebra de valor + 3º KPI full-width; 4 abas `.chart-tab` 100% visíveis; barra HLTB `#timeStatsContainer` em grid `2x2` (zero corte horizontal); `.controls-panel` oculto na aba `Feed` mobile; **Game TV mobile & PC com identidade 100% autoral (`TV_CHANNELS` em `js/utils/tvHelpers.js`: `VAULT MIX`, `CINE VAULT`, `ARENA PLAY`, `VAULT REVIEWS`, `MUSEU HD`, `VAULT OST` — zero marcas de terceiros), ticker `VAULT NEWS` em velocidade legível (`computeTickerDurationSeconds` ~45 px/s, piso `35s`, pausa em hover/active) e modo Tela Cheia resiliente (`togglePlayerFullscreen` com camada universal CSS `.is-player-maximized` + Fullscreen API/landscape opcional + botão `Sair` `44x44px`)**, além de paridade 100% PC (`#mobileGameTVModal` sem emoji `📺` duplicado, barra de progresso clicável, metadados, chips `Tela Cheia`/`Ficha`/`+Vídeos`/`Outro Vídeo`/`Histórico`/`Jogar Agora`, filtro de acervo 4 escopos, grade EPG 6 canais inline e sheets fullscreen estilizados `#tvGuideMenu`, `#tvGameVideosMenu` e `#tvHistoryOverlay`); modais longos em fullscreen sheet (`NO COFRE` priorizado no topo em `#gameDetailModal`, `#recRadarModal` sem setas flutuantes) e modais curtos em bottom-sheet com `.close-btn` `44x44px`.
     - **PWA Instalável:** `manifest.json` (`display: "standalone"`), ícones `icons/icon-192.png`, `icons/icon-512.png`, `icons/icon.svg`, meta tags `viewport-fit=cover` + iOS/Android em `index.html` e `COPY` explícito em `Dockerfile`.
   - **Suíte Playwright E2E com Isolamento Total (`tests/e2e/fixtures/mockSupabase.js` + `tests/e2e/app.spec.js`):** 8 fluxos reais ponta a ponta (Boot/Health, Coleção & Preço-Alvo, 4 modos de Analytics Chart, Rede Social & Notificações Desktop/Mobile, Recommender + Wishlist, Canal Nativo de Feedback `community_feedback` write-only, Modo Visitante `?u=alice_gamer` com métricas HLTB públicas, e Experiência Mobile App-Like em `390x844` e `360x800` com `hasTouch: true` validando rodapé do `#filterDrawer`, 4 abas do gráfico, `Game TV` na Bottom Nav e `Feed Social` no Sheet `Mais`, Game TV fullscreen mobile com rebranding autoral, ticker `>= 30s`, modo Tela Cheia `.is-player-maximized` + saída limpa, Guia `Canais` estilizado e troca para `CH 106 • VAULT OST`, Feed sem barra de busca e zero vazamento de tags HLTB) com interceptação 100% em memória de `https://hyeeclvizibfzeemiqle.supabase.co/**` e `wss://hyeeclvizibfzeemiqle.supabase.co/**` (zero leitura/escrita no Supabase de produção) + trava HTTP 400 contra regressão de `profile_stats.games_count`.
   - **Estabilização, A11y WCAG AA, Saneamento & Lazy-Load (Fase 11.1):**
     - `js/utils/uiHelpers.js` (`DEFAULT_GAME_COVER_DATA_URI` substituindo 100% `via.placeholder.com` com `onerror = null`, `getDefaultStatusForFilter` pré-selecionando status coerente em `+ NOVO JOGO`, `createLatestRequestGuard` + `AbortController` eliminando race conditions em `openGameDetails` e `setupRawgSearch`, `createModalFocusManager` e `activateButtonOnKey`) e `js/utils/lazyLoader.js` (`loadScriptOnce` para `WinBox@0.2.82` e `SheetJS@0.20.3`).
     - Foco visível global (`:focus-visible` em `css/style.css` substituindo os 5 `outline: none` de `css/components.css`), `role="dialog"` + `aria-modal="true"` nos 6 modais estáticos e 5 modais dinâmicos, `#filterDrawer` com `inert` + `aria-hidden="true"` + `visibility: hidden` quando fechado (`0` elementos tab-focusable offscreen) e fechamento hierárquico unificado via `Escape` (sem listener duplicado).
     - Remoção definitiva de ~500 linhas de código morto (`css/animations.css`, bloco NFT Social Card, `#btnRoulette`, `.xp-*`, `.btn-success`, `#editGameId`, `#feedContent`) e tokens `--font-display` / `--font-primary` definidos no `:root`.
   - **Redesign Dark Gaming Premium, Sidebar Desktop & Design System Moderno (Fase 11.2):**
     - `css/tokens.css` declara `@layer reset, tokens, base, layout, components, mobile, utilities` e tokens semânticos em `oklch()` (superfícies `--surface-0..3`, bordas `--border-subtle..strong`, acentos calibrados e piso tipográfico `--text-xs: 0.6875rem` = `11px`), zerando `!important` de layout em `style.css` e `components.css` e adotando `@container`, `content-visibility: auto` e `@starting-style`.
     - **App Shell Desktop (`>= 768px`):** `#desktopSidebar` fixa e recolhível (`248px <-> 72px` com persistência em `localStorage`, 3 grupos Biblioteca / Mídia & Social / Ferramentas com contadores ao vivo e adaptação automática ao Modo Visitante `?u=...`), Topbar contínua `position: sticky; top: 0` (`height: 64px`, zero fresta de `20px`) com busca/filtros ocultos na aba `Feed` e layout fluido (`max-width: 1840px`) para Full HD e Ultrawide (`4` colunas em `1440px`, `5–6` em `1920px` e `6–7` em `2560x1080`).
     - **Above the Fold Desktop Resolvido:** faixa compacta `#summaryStrip` mantém `#timeStatsContainer` (4 métricas HLTB) visível enquanto `#dashboardGrid` (KPIs + Chart.js `340px`) inicia recolhido por padrão (acionável por `#btnToggleDesktopAnalytics` ou `#btnSidebarAnalytics`), trazendo a 1ª fileira completa de cards para **`Y <= 260px`** sem rolar. Mobile (`<= 767px`) oculta `#desktopSidebar` e preserva integralmente `#mobileBottomNav`, `#mobileMoreSheet` e `#mobileGameTVModal`.
   - **Modularização Facade `js/modules/ui/`, Command Palette (`Ctrl+K`), Skeleton Loaders & View Transitions (Fase 11.3):**
     - `js/modules/ui.js` reduzido de `3.352` para `~1.517` linhas atuando como **Facade** retrocompatível sobre `js/modules/ui/charts.js`, `modals.js`, `recommendations.js` e `commandPalette.js` (zero dependências circulares; submódulos cobertos pelo Pytest de integração via whitelist de `server.py`).
     - **Command Palette (`Ctrl+K` / `Cmd+K` e botão `Ctrl K`):** lógica pura em `js/utils/commandPalette.js` (busca normalizada `NFD`, priorização exata/prefixo e ocultação estrita de ações de dono no Modo Visitante) + modal `#commandPaletteModal` (`role="dialog"`, `aria-modal="true"`, navegação `ArrowDown`/`ArrowUp`/`Enter`/`Escape`, retorno de foco).
     - **Micro-interações Web Platform & UX Mobile:** helper seguro `runViewTransition(updateFn)` em `js/utils/uiHelpers.js` (respeitando `prefers-reduced-motion: reduce`) aplicado em trocas de aba e alternância de Analytics/gráficos; Skeleton Loaders reais (`renderGridSkeleton` no boot de dono/visitante e shimmer estruturado no `#gameDetailModal`); e slot responsivo de `.controls-panel` mantendo `.glass-header` mobile estritamente em **1 linha (`54px <= 58px`)**.
   - **Fundação Modular da Game TV, Correção dos 10 Bugs/Leaks & Contratos de Descoberta (Fase 12.1):**
     - `server.py` (`_sanitize_discover_params` e `_serve_static_file`): whitelist expandida com `dates` (`YYYY-MM-DD,YYYY-MM-DD` com validação real `datetime.strptime`) e `tags` (`[a-z0-9,-]{1,120}`), além de revalidação HTTP determinística para arquivos estáticos (`ETag` SHA-256 curto + `Cache-Control: no-cache` em `.html`/`.js`/`.mjs`/`.css`/`.json`/`.webmanifest` + `304 Not Modified` via `If-None-Match` e `public, max-age=86400` em binários/ícones), eliminando falhas de cache stale de módulos ESM pós-deploy.
     - `js/utils/tvHelpers.js`: catálogo de canais de descoberta `DISCOVERY_CHANNELS` (`CH 201–204`, `isDiscovery: true`, `0` marcas de terceiros) + `ALL_TV_CHANNELS`, deduplicação canônica (`normalizeGameTitleKey`, `filterUndiscoveredGames`) e motor puro de histórico com cursor (`pushHistoryEntry`, `stepHistoryBack`, `stepHistoryForward`).
     - `js/modules/tv.js` reduzido de `2.420` para `1.741` linhas (Fase 12.1 — preserva templates Desktop/Mobile até extração de `uiShell.js` na Fase 12.2) atuando como **Facade** sobre `js/modules/tv/{state,audio,playerEngine,discovery}.js`, corrigindo todos os 10 bugs/leaks do Discovery 12.0 (`forcedFormat` em `playNext`, guarda `Ctrl+K` no `keydown`, ocultação total de `price_paid` e cotação do ticker no Modo Visitante, parser HLTB case-insensitive via `parseCardHLTBAndVisibleTags`, lazy-load da YouTube IFrame API somente ao abrir a TV, registro centralizado de timers sem leaks, cursor real de histórico em `prev()`, sincronia de `.tv-playpause-icon`, `suspendAudio()` + ciclo de vida dos listeners globais e retries/fallback Web Audio no canal `MUSEU HD`).
   - **Game TV Streaming Hub 2026 — Theater, Mini-Player PiP & Mobile Unificado (Fase 12.2):**
     - Aposentadoria definitiva de `WinBox@0.2.82`, dos `51` handlers inline `onclick=`, do `<style>` injetado via JS e de ~997 linhas legadas de `#mobileGameTVModal` em `css/mobile.css`.
     - Novo shell unificado `#gameTVModal` (`role="dialog"`, `aria-modal="true"`) em `js/modules/tv/uiShell.js` + `css/tv.css` (`@layer components` + `@layer mobile` usando tokens `oklch()`), reduzindo `js/modules/tv.js` para uma Facade enxuta (`<= 325` linhas).
     - **Desktop Theater + Mini-Player PiP:** palco 16:9 com Ambient Glow da capa, 1 único pill de canal com Auto-Hide HUD (`3.5s`), transporte sem colisão, barra de contexto (sem `price_paid` no Modo Visitante `?u=...`), Rail lateral recolhível de 4 abas únicas (`Canais` com EPG diverso via `buildDiverseEPGSchedule`, `A Seguir` via `buildUpNextQueue`, `+Vídeos` e `Histórico`) e modo **Mini-Player PiP** (`380x214` no canto inferior direito, `pointer-events: none` no overlay e `aria-modal="false"`) que mantém `#tvMediaMount` / `YT.Player` intactos sem recarregar enquanto o usuário navega na coleção atrás. Atalhos completos (`Espaço`/`K`, `←`/`→`, `↑`/`↓` canais, `M`, `F`, `G`, `P`, `V`, `H`, `W`, `Esc` com guarda anti-`Ctrl+K`).
     - **Mobile App-Like Unificado (`<= 767px`):** mesmo `#gameTVModal` com header 1 linha (`52px`), 1 botão `Tela Cheia` (`44x44px`) no palco, 4 abas unificadas (`<= 18` controles visíveis fora da lista de canais), barra inferior fixa de 5 ações (`>= 44px`), auto-scroll para o palco ao trocar de canal e modo `.is-player-maximized` 100% fullscreen com `Sair` clicável.
   - **Game TV — Fix Loop em YouTube Shorts, Canais de Descoberta `CH 201–204` & Ações Wishlist (Fase 12.3):**
     - **Defesa em 2 camadas contra loop de YouTube Shorts:** (1) `extract_youtube_video_ids` em `server.py` descarta IDs de Shorts (`reelWatchEndpoint`, `reelItemRenderer`, `shortsLockupViewModel`, `/shorts/`, badge `SHORTS`); (2) `js/utils/tvHelpers.js` (`detectPlaybackLoopWrap`) + `js/modules/tv/playerEngine.js` (`loop: 0`, `lastManualSeekAt` no `seekActivePlayer`, guarda idempotente `triggerEndedOnce` e detecção de wraparound no monitor de progresso) quebram qualquer loop silencioso avançando automaticamente para o próximo vídeo.
     - **10 Canais Oficiais no Guia EPG (`MEU COFRE` `CH 101–106` + `DESCOBRIR NOVOS JOGOS` `CH 201–204`):** `CH 201 · RADAR DNA`, `CH 202 · ESTREIAS`, `CH 203 · ACLAMADOS 85+` e `CH 204 · PÉROLAS INDIE` (0 marcas terceiras), 100% deduplicados contra todas as listas do usuário e `localStorage['recommender_ignored']` via `filterUndiscoveredGames`, populando a aba `A Seguir` e reproduzindo gameplays/análises/trailers com fallback gracioso.
     - **Ações Contextuais `#tvDiscoverySlot`:** exibe seletor de plataforma (`resolveTargetPlatformForRec`), botão `+ Desejados` (atalho `W`, `POST games` com `status: 'Desejado'`, atualização reativa do `appStore` + estado `✓ Nos Desejados`) e `Não Tenho Interesse` (sincronizado com `recommender_ignored` + avanço automático) **estritamente** para o dono autenticado — **100% oculto** no Modo Visitante (`?u=...`) e para deslogados.
     - **Micro-Patch 12.3b — Busca em Cascata no `CH 202 · ESTREIAS`, Zero Stale State & `Galeria HD` Cinematográfica:**
       - `CH 202 · ESTREIAS` usa relaxamento progressivo em 3 níveis (`buildRecentReleasesCascadeParams` + `filterQualityRecentCandidates` em `js/utils/tvHelpers.js` e `js/modules/tv/discovery.js`: 12m + `metacritic=75,100` → 18m sem trava de Metacritic com filtro client-side de qualidade → 24m por rating) sem nunca cachear pool vazio.
       - Estados vazios/erro (`renderDiscoveryEmpty`, `renderNoSignal`, `renderStaticProxyNotice`) executam `resetContextForEmptyState`, limpando `#tvMediaMount`, `#tvDiscoverySlot`, rodapé e progresso (`0:00 / 0:00`), e `Tentar Novamente` limpa o cache do canal antes de recarregar.
       - **`Galeria HD` (`CH 105 · MUSEU HD` / `+Vídeos → Galeria HD`):** `/proxy/rawg/details` busca `/games/{id}/screenshots` + `short_screenshots` deduplicados; `buildGallerySlides` + `resolveGallerySlideAtTime` geram até 8 slides (ou 3 enquadramentos Ken Burns quando houver só 1 imagem) com piso mínimo de **`48s`**, pré-carregamento com fallback seguro, crossfade duplo Layer A/B, HUD `Foto X / N` + setas `‹`/`›` + dots clicáveis + `seekProgress` sincronizado + pause/resume real (`.is-paused`), e trilha sonora OST-first totalmente isolada de `playNext()` (`onError`/`ENDED` nunca pulam o jogo).
     - **Micro-Patch 12.4 — Modo Playlist Sequencial em `+Vídeos` (`tvHelpers.js` + `state.js` + `playerEngine.js` + `uiShell.js` + `tv.js`):**
       - Helpers puros `createVideoPlaylistSession`, `stepVideoPlaylist` e `markPlaylistVideoFailed` gerenciam playlists imutáveis deduplicadas com wrap suave (`N-1 → 0` / `0 → N-1`), salto automático de IDs com erro de embed (`onError`) e exaustão segura.
       - Selecionar um formato de vídeo (`Trilha OST`, `Gameplay`, `Trailer`, `Análise`) ou clicar em qualquer opção na aba `+Vídeos` ativa `tvState.videoPlaylist`, fazendo `ENDED` / `detectPlaybackLoopWrap`, `Próximo` (`ArrowRight`) e `Anterior` (`ArrowLeft`) navegarem na sequência do mesmo jogo sem bumper nem troca de jogo; exibe banner `#tvPlaylistBanner` (`Tocando Playlist · Formato (X / N)` + `Voltar ao Canal`), pílula `#tvPlaylistPill` (`PLAYLIST X/N`) na faixa de contexto e destaque `.is-active` / `aria-current="true"` na faixa atual.
       - Destravamento automático ao clicar em `Voltar ao Canal` (`exit-playlist`), trocar de canal (`setChannel` / `↑`/`↓`), alterar escopo (`setScope`), escolher jogo em `A Seguir` ou fechar a Game TV.
     - **Micro-Patch 12.5 — Chips Persistentes de Formato na Seção `DESCOBRIR NOVOS JOGOS` (`tvHelpers.js` + `state.js` + `playerEngine.js` + `uiShell.js` + `tv.js`):**
       - `DISCOVERY_FORMAT_FILTERS` (`Mix`, `Análises PT-BR`, `Gameplay`, `Trailers`), `normalizeDiscoveryFormatFilter` e `resolveDiscoveryForcedFormat` (`null | 'ANÁLISE' | 'GAMEPLAY' | 'TRAILER'`), persistidos em `localStorage['gv_tv_discovery_format']`.
       - Aplicados exclusivamente aos canais de descoberta `CH 201–204` (em `playNext`, `triggerPrefetch`, `playUpNextGame` e avanço automático; nunca afetam `CH 101–106`), com faixa simétrica `#tvDiscoveryFormatChips` na seção `DESCOBRIR` e comportamento 1-clique (sintoniza `lastDiscoveryChannel` / `CH 201` se clicado a partir de `MEU COFRE`).
   - **Paginação Moderna Unificada — Infinite Scroll, Lotes Múltiplos de Colunas, Append Incremental, Feed Paginado & `↑ Voltar ao topo` (Fase 13.1):**
     - `js/utils/paginationHelpers.js` (`computeGridBatchSize`, `computeNextAlignedLimit`, `computeResizeAlignedLimit`, `getEndOfCatalogLabel`, `computePaginationProgress`, `FEED_PAGE_SIZE = 20`): elimina cards órfãos alinhando o lote inicial e avanços às colunas computadas da grade (`2` cols → `12`, `4` cols → `16`, `5` cols → `20`, `6` cols → `24`, `7` cols → `28`) + `ResizeObserver` debounced (`150ms`) ao redimensionar ou recolher/expandir a Sidebar.
     - **Append Incremental Real (`js/modules/ui.js` + `js/main.js`):** extraído `createGameCardElement`, eliminados o botão neon legado `#btnLoadMore`, `onclick="window.loadMoreGames()"`, `setTimeout(300)` e re-render destrutivo (`DOM.grid.innerHTML = ''` / `renderKPIs` / `renderChart`) ao carregar mais itens; reset automático em troca de aba, busca, ordenação, filtros avançados e cliques em fatias do gráfico (`charts.js`); `IntersectionObserver` (`rootMargin: '400px 0px'`) em `#gridLoadSentinel` + rodapé Dark Gaming Premium `#gridPaginationFooter` (`Exibindo X de Y jogos`, barra de progresso `3px`, fallback `.btn-load-more-subtle` e rótulo contextual de fim de catálogo).
     - **Feed Social Paginado Real (`SocialService.getGlobalFeed({ offset, limit })`):** leitura paginada via `.range(offset, offset + limit - 1)` em lotes de `20` com append incremental em `.feed-container`, `loading="lazy"` nos avatares, skeleton `.feed-card-skeleton`, retry em erro e divisor `Fim do Feed Social · X atividades` (zero alteração no schema/RLS Supabase).
     - **Polimento & `↑ Voltar ao topo`:** `.rec-load-more` na Descoberta DNA migrado para `.rec-card-skeleton` sem inline styles; `#compareModal` com expansão incremental em lotes de `50` (`Mostrar mais (+N)`); e `.back-to-top` reativado em Desktop & Mobile com ícone SVG inline, `prefers-reduced-motion` e afastamento automático acima do Mini-Player PiP (`body:has(#gameTVModal.is-pip-mode)`) e da `#mobileBottomNav`.
   - **Motor `DESCOBERTA DNA 2.0` — `dnaEngine.js`, Rocchio, Cosseno Calibrado, MMR, `exclude_additions` & Cache IndexedDB (Fase 14.1):**
     - `server.py` (`_sanitize_discover_params`): whitelist estrita ampliada com `exclude_additions` (`"true" | "false"`) bloqueando DLCs/expansões como jogos completos nas descobertas do Recommender e da Game TV.
     - `js/utils/dnaEngine.js`: motor 100% puro com pesos de engajamento real (`Platinado 4.5`, `Jogo Zerado`/`Zerado 3.5`, `Jogando 2.5`, `Desejado 1.5`, `Coleção 1.0`, `Backlog 0.5`, `À venda`/`Vendido 0`, `Abandonado -1.5`), fallback para `game.genre` sem diluir o denominador, slug oficial RAWG `role-playing-games-rpg`, aprendizado negativo **Rocchio** (`recommender_ignored_meta` retrocompatível com `recommender_ignored`), **Similaridade de Cosseno $L_2$ calibrada** + média bayesiana (eliminando anéis vermelhos `47%–49%` no Top Match), re-ranking determinístico **MMR** com teto por franquia (`extractFranchiseKey`), deduplicação canônica unificada (`normalizeGameTitleKey`), resolução honesta de plataforma (`resolveHonestPlatform`/`formatHonestPlatformBadge` sem fabricar plataforma inexistente) e explicações rastreáveis citando jogos-âncora reais do usuário.
     - `js/modules/recommender.js` (Facade retrocompatível herdada por `js/modules/tv/discovery.js` / `CH 201 · RADAR DNA`): cache migrado para **IndexedDB (`CacheService`, TTL 6h)** com assinatura sensível a status/tags/ignorados, **Lazy Tracks** (`cold start = 1 request` na trilha ativa em vez de 3, com cascata defensiva anti-trilha-vazia), deduplicação de requests concorrentes (`inFlightRequests`) e proteção contra re-render destrutivo em `js/modules/ui/recommendations.js`.
   - **Estado de cruzeiro de qualidade:** **65 testes Python (Pytest)** + **116 testes JS (Jest)** + **9 fluxos E2E reais (Playwright)**, **Ruff `0` erros**, **Bandit `0` achados Medium/High** e **ESLint `0` erros / `0` warnings** em `.\check.ps1 -E2E`.

---

## 3. Alerta Crítico — Contrato Compartilhado com o `cacador-switch`

> **PROIBIÇÃO ESTRITA:** O banco Supabase (`hyeeclvizibfzeemiqle.supabase.co`, tabela `games` e demais tabelas de coleção/wishlist) é **compartilhado em produção com o projeto `cacador-switch`**.
>
> - **NUNCA** altere schema, nomes de colunas (`title`, `platform`, `status`, `price_paid`, `price_sold`, `tags`, `metacritic`, `image_url`, `user_id`), políticas RLS ou dados existentes no Supabase sem validação cruzada explícita com o `cacador-switch` e aprovação do Gerente do Projeto.
> - No schema atual de `games`, tanto o preço pago quanto o preço-alvo de itens `Desejado` são persistidos na coluna `price_paid`, e o valor de venda/anúncio em `price_sold`.

---

## 4. Segurança — Whitelist de Arquivos Estáticos (`server.py`)

O `GameVaultHandler` **bloqueia por padrão (`403 Forbidden`)** qualquer arquivo fora da whitelist explícita (tanto em `GET` quanto em `HEAD`) e desabilita listagem de diretórios (`list_directory -> 403`).

- **Arquivos permitidos na raiz:** `index.html` (e `/`), `favicon.ico`, `robots.txt`, `manifest.json`, `site.webmanifest`.
- **Diretórios públicos permitidos:** `css/`, `js/`, `assets/`, `img/`, `images/`, `icons/`.
- **Extensões permitidas dentro dos diretórios públicos:** `.html`, `.css`, `.js`, `.mjs`, `.json`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.woff`, `.woff2`, `.ttf`, `.eot`, `.txt`, `.webmanifest`, `.map`.
- **Bloqueio rígido (`403`):**
  - Qualquer arquivo/segmento oculto (`.*`, incluindo `/.env`, `/.env.example`, `/.git/*`, `/.gitignore`, `/.husky/*`, `/js/.secret`).
  - Código backend, configs e testes (`/server.py`, `/package.json`, `/Dockerfile`, `/check.ps1`, `/requirements*.txt`, `/tests/*`, `/node_modules/*`).
  - Qualquer tentativa de path traversal (`../`, `..\\`, `%2e%2e%2f`, `%2e%2e%5c`, double-encoding ou bytes nulos).

---

## 5. Comandos Oficiais de Execução & Qualidade

Execute sempre no PowerShell dentro de `C:\Users\rauli\Downloads\Programas\MyCollection`:

```powershell
# Preparar ambiente Python local (.venv) com dependências de qualidade/teste
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt

# Subir o servidor local (porta padrão 5500; usa .venv\Scripts\python.exe automaticamente)
.\start.bat
# ou:
npm start
# ou diretamente:
.\.venv\Scripts\python.exe server.py

# Esteira única de qualidade (fail-fast: Ruff -> Pytest -> ESLint -> Jest)
.\check.ps1

# Esteira completa incluindo smoke E2E no Playwright
.\check.ps1 -E2E

# Comandos individuais
.\.venv\Scripts\ruff.exe check server.py tests
.\.venv\Scripts\python.exe -m pytest tests/ -v
npm run lint
npx jest --no-coverage
```

---

## 6. Regras de Governança

1. **TDD obrigatório:** toda correção de bug ou nova regra de negócio/segurança deve iniciar por testes automatizados falhando (**Red**) antes da implementação (**Green**).
2. **Esteira verde obrigatória:** nenhuma entrega é considerada concluída sem `.\check.ps1` finalizando com **`exit code 0`**.
3. **Sem `git commit` / `git push` autônomo:** manter o working tree limpo e aguardar auditoria e autorização explícita do Gerente do Projeto antes de qualquer commit ou push.
4. **Sem frameworks pesados:** evoluir Python stdlib e Vanilla JS/HTML/CSS de forma cirúrgica, mantendo legibilidade e baixa complexidade.
