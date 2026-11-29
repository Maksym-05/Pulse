# Pulse — no third-party packages; the built UI is already inside backend/pulse/static.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PULSE_DB=/data/pulse.db
RUN useradd --create-home --uid 10001 pulse && mkdir /data && chown pulse /data
WORKDIR /app
COPY --chown=pulse backend/ /app/
USER pulse
EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/status')" || exit 1
# Listening on the network requires PULSE_ADMIN_PASSWORD (or PULSE_ADMIN_HASH): Pulse refuses to start without it.
CMD ["python", "run.py", "--host", "0.0.0.0", "--port", "8000", "--no-browser"]
