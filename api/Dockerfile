FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHON_COMMAND=python

COPY pipeline/requirements.txt ./pipeline/requirements.txt
RUN pip install --no-cache-dir -r ./pipeline/requirements.txt

COPY api/package*.json ./api/
RUN npm --prefix ./api ci --omit=dev

COPY api ./api
COPY pipeline ./pipeline

WORKDIR /app/api

EXPOSE 4000

CMD ["npm", "start"]
