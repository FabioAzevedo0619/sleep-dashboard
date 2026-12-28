FROM python:3.12-slim AS base

WORKDIR /app
COPY --chown=10001:10001 app.py ./
COPY --chown=10001:10001 static ./static
RUN mkdir -p /data && useradd --system --uid 10001 --home-dir /data app \
    && chown app /app /data
USER app
ENV DATA_DIR=/data PORT=8080
EXPOSE 8080
CMD ["python", "app.py"]

FROM base AS development
USER root
COPY requirements-dev.txt /tmp/requirements-dev.txt
RUN pip install --no-cache-dir -r /tmp/requirements-dev.txt
USER app

FROM base AS runtime
