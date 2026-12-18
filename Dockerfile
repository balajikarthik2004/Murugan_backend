# Build stage: install all dependencies and compile TypeScript
FROM node:22-slim AS build

WORKDIR /usr/src/app/azhagar-murugan-admin-service

COPY package*.json ./
# --ignore-scripts: the build only runs tsc, and no install script is needed for
# that. Without it, sqlite3 (a test-only devDependency) runs its install script,
# which downloads a prebuilt binary and unpacks it with node-tar 7, which has
# open symlink-escape advisories and no fixed sqlite3 release yet. It also keeps
# husky's "prepare" hook, which needs a .git directory, out of the image.
RUN npm ci --ignore-scripts

COPY . .
RUN npm run build

# Runtime stage: production dependencies and compiled code only
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /usr/src/app/azhagar-murugan-admin-service

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /usr/src/app/azhagar-murugan-admin-service/dist ./dist

# Do not run the service as root
USER node

EXPOSE 8080

CMD ["node", "-r", "./dist/env/config.js", "./dist/index.js"]
