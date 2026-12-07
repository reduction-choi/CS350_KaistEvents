# KAIST Events backend: Node API + Python/Playwright crawler (KAIST portal / email feed).
# The base image already contains Python 3, Playwright 1.48 and its Chromium build;
# its version must match requirements.txt.
FROM mcr.microsoft.com/playwright/python:v1.48.0-jammy

# Node.js 22
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV NODE_ENV=production \
    KAIST_PYTHON=python3 \
    PYTHONUNBUFFERED=1

CMD ["node", "src/server.js"]
