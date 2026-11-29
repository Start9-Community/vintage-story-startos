# Vintage Story ships no Docker image, so the package builds its own on
# Microsoft's .NET runtime image. It carries no game files: the
# `install-vintagestory` oneshot downloads the official server from Anego
# Studios' CDN into the data volume on start (see assets/install-vintagestory.sh).
#
# The server targets .NET 10 (see `tfm` in VintagestoryServer.runtimeconfig.json
# inside the archive) and needs only the base runtime, not ASP.NET.
FROM mcr.microsoft.com/dotnet/runtime:10.0.11-noble

# curl and jq query the release API and download the server; ca-certificates
# lets curl verify Anego's HTTPS certificates.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl jq \
 && rm -rf /var/lib/apt/lists/*

# install-vintagestory: the download/update oneshot. start-vintagestory: the
# daemon's command (console pipe + clean shutdown). See startos/main.ts.
COPY assets/install-vintagestory.sh /usr/local/bin/install-vintagestory
COPY assets/start-vintagestory.sh /usr/local/bin/start-vintagestory
RUN chmod 755 /usr/local/bin/install-vintagestory /usr/local/bin/start-vintagestory

# `app` (uid 1654) ships with Microsoft's .NET images. The game runs as this
# unprivileged user; the package's oneshots switch to root only where needed.
USER app
WORKDIR /data
