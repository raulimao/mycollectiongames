# Dockerfile para Produção Multi-Cloud (Railway, Render, Fly.io, Cloud Run)
FROM python:3.11-slim

WORKDIR /app

# Instala dependências mínimas de produção
COPY requirements-prod.txt .
RUN pip install --no-cache-dir -r requirements-prod.txt

# Copia arquivos do projeto
COPY . .

# Porta configurável via variável de ambiente (padrão: 5500)
ENV PORT=5500
EXPOSE 5500

# Executa o servidor otimizado
CMD ["python", "server.py"]
