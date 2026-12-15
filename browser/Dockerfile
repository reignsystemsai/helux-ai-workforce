FROM mcr.microsoft.com/playwright:v1.66.0-noble
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.mjs browser.mjs agent.mjs checkpoint.mjs ./
USER pwuser
ENV NODE_ENV=production
CMD ["node", "server.mjs"]
