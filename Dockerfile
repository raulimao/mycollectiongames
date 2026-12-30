# Dockerfile para Produção Multi-Cloud (Railway, Render, Fly.io, Cloud Run)
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=5500

WORKDIR /app

# Instala dependências mínimas de produção (stdlib pura; mantém camada compatível)
COPY requirements-prod.txt ./
RUN pip install --no-cache-dir -r requirements-prod.txt

# Copia explicitamente apenas os artefatos de runtime (defense in depth)
COPY server.py index.html tv-pip-host.html manifest.json ./
COPY css ./css
COPY js ./js
COPY icons ./icons

# Usuário não-privilegiado
RUN addgroup --system appgroup && adduser --system --ingroup appgroup appuser \
    && chown -R appuser:appgroup /app

USER appuser

EXPOSE 5500

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.environ.get('PORT', '5500'); urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=3)"

CMD ["python", "server.py"]
