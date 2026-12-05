# ML service image (T30). Build: docker compose --profile ml build ml
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY models ./models
USER nobody
EXPOSE 8001
CMD ["uvicorn", "app.server:app", "--host", "0.0.0.0", "--port", "8001"]
