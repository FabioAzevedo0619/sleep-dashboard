FROM python:3.12-slim

WORKDIR /app
COPY app.py ./
COPY static ./static
RUN mkdir -p /data && useradd --system --uid 10001 --home-dir /data app && chown app /data
USER app
ENV DATA_DIR=/data PORT=8080
EXPOSE 8080
CMD ["python", "app.py"]
