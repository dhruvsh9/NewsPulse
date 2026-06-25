FROM python:3.12-slim

WORKDIR /app

COPY pipeline/requirements.txt ./pipeline/requirements.txt
RUN pip install --no-cache-dir -r ./pipeline/requirements.txt

COPY pipeline ./pipeline

CMD ["python", "pipeline/main.py"]
