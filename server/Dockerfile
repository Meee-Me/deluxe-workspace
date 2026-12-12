# PocketBase + the hosting server in one container. Build from this folder: docker build -t workspace-server server
# Keep /pb/pb_data on a persistent volume. Set PB_EMAIL, PB_PASSWORD (the PocketBase admin login you choose), ROOT_DOMAIN, MAIN_SITE.
FROM node:22-slim
ARG PB_VERSION=0.28.4
ARG TARGETARCH=amd64
RUN apt-get update && apt-get install -y --no-install-recommends curl unzip ca-certificates && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/pb.zip "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip" \
 && mkdir /pb && unzip /tmp/pb.zip -d /pb && rm /tmp/pb.zip
WORKDIR /app
COPY . .
ENV PB_URL=http://127.0.0.1:8090 PORT=8080
EXPOSE 8080
# PocketBase stays private (127.0.0.1); only the hosting server is public.
CMD /pb/pocketbase superuser upsert "$PB_EMAIL" "$PB_PASSWORD" --dir /pb/pb_data --migrationsDir /app/pb_migrations \
 && (/pb/pocketbase serve --http=127.0.0.1:8090 --dir /pb/pb_data --migrationsDir /app/pb_migrations &) \
 && sleep 3 && exec node index.js
