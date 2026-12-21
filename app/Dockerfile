FROM alpine:3.21

ARG PB_VERSION=0.43.3
ARG TARGETARCH

RUN apk add --no-cache ca-certificates unzip wget \
    && case "$TARGETARCH" in \
         arm64) PB_ARCH=arm64 ;; \
         *)     PB_ARCH=amd64 ;; \
       esac \
    && wget -q -O /tmp/pb.zip \
       "https://ganigeorgiev.com/meta/pocketbase/pocketbase/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${PB_ARCH}.zip" \
    && unzip -q /tmp/pb.zip -d /pb \
    && rm /tmp/pb.zip \
    && chmod +x /pb/pocketbase

WORKDIR /pb
EXPOSE 8090

# Data, migrations, hooks and the static page are mounted at run time (see docker-compose.yml),
# so a code change needs a restart, not a rebuild.
CMD ["/pb/pocketbase", "serve", "--http=0.0.0.0:8090"]
