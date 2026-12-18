FROM node:24-alpine AS build
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install --no-frozen-lockfile --no-audit --no-fund
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-frozen-lockfile --no-audit --no-fund --ignore-scripts
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data
EXPOSE 8788
CMD ["node", "dist/index.js"]
